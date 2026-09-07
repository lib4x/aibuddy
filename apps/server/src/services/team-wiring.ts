/**
 * Team Wiring — registers Agent Team services in the backend team-registry,
 * marks the Coordinator context as team-enabled, and wires the server-side
 * MemberWakeRuntimeFactory that lets team-execution re-spawn a member
 * stream when the parent (Coordinator) stream is gone.
 *
 * Why so much here:
 *   The wake runtime factory needs everything chat-execution uses for
 *   resolving an agent — sandbox + subagent-def resolution — but
 *   we don't want core/ to depend on PG repos / chat conversation
 *   tables directly. The server is the right home: it has the db handle
 *   and knows how to assemble all the per-call services.
 */

import { and, eq, inArray, isNotNull, ne, notInArray } from "drizzle-orm";

import { TEAM_ROLE_COORDINATOR, type TeamMember } from "@aibuddy/common";
import { TOOL_NAME_COMPLETE, TOOL_NAME_TEAM } from "@aibuddy/common/ai/constants";
import {
  buildMemberContext,
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createCreditService,
  createInMemoryTeamEventBus,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createTeamCoordinator,
  createTeamExecutionService,
  teamServicesRegistry,
  type AgentConfigService,
  type CreditService,
  type MemberChatSink,
  type MemberWakeRuntime,
  type RuntimeContext,
  type TeamCoordinator,
} from "@aibuddy/core";
import { createSandbox } from "@aibuddy/sandbox";

import { BILLING_MODE, CREDIT_VALUE } from "@/lib/billing-config";
import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { getRedisClients } from "@/lib/redis";
import { getWakeLocker } from "@/lib/wake-lock";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { db as dbInstance } from "@/db";
import {
  chatConversation,
  teamMember as teamMemberTable,
  team as teamTable,
  teamTask as teamTaskTable,
} from "@/db/schemas";
import { createRedisTeamEventBus } from "@/infra/redis-team-event-bus";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createChatRepository } from "@/repositories/chat-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createTeamRepository } from "@/repositories/team-repository";
import { createBillingService } from "@/services/billing-service";

const log = createLogger("team-wiring");

/**
 * Build a MemberWakeRuntime — everything team-execution needs to re-spawn a
 * member stream without a parent RuntimeContext. Called when team-wake-bridge
 * routes a wake-worthy event to a member.
 *
 * Returns null when the team is no longer wake-able:
 *   - host conversation deleted / owner gone
 *   - subagent def for the member's agentType is no longer resolvable (agent
 *     removed from tier, etc.)
 */
function buildWakeRuntimeFactory(deps: {
  db: Database;
  coordinator: TeamCoordinator;
  creditService: CreditService;
  agentConfigService: AgentConfigService;
}) {
  return async function buildWakeRuntime(teamId: string, member: TeamMember): Promise<MemberWakeRuntime | null> {
    const team = await deps.coordinator.getTeam(teamId);
    if (!team) {
      log.warn("wake_runtime.team_not_found", { teamId });
      return null;
    }

    // Host conversation lookup — team.taskId === chat_conversation.id for
    // chat-spawned teams. Inner-join filters out task-origin teams.
    const [convRow] = await deps.db
      .select({ createdBy: chatConversation.createdBy })
      .from(chatConversation)
      .where(eq(chatConversation.id, team.taskId))
      .limit(1);
    if (!convRow || !convRow.createdBy) {
      log.warn("wake_runtime.no_chat_or_owner", { teamId, taskId: team.taskId });
      return null;
    }
    const userId = convRow.createdBy;
    const taskId = team.taskId;

    // Re-resolve the subagent def for this member's agentType. Picks up tier
    // / agent edits made since spawn — by design: the team adapts to current
    // config. If the agentType no longer resolves, the wake is skipped.
    const tier = await deps.creditService.getUserTier(userId);
    const subagentDefs = await deps.agentConfigService.buildSubagentDefs(userId, tier);
    const def = subagentDefs.find((d) => d.type === member.agentType);
    if (!def) {
      log.warn("wake_runtime.subagent_def_unavailable", {
        teamId,
        memberId: member.id,
        agentType: member.agentType,
      });
      return null;
    }

    // Re-create the per-conversation sandbox; member-context assembly is
    // shared with the spawn path via buildMemberContext.
    const rootSandbox = createSandbox({ id: taskId });
    await rootSandbox.ensureReady();
    const memberContext = buildMemberContext({
      rootSandbox,
      teamId,
      member,
      taskId,
      userId,
    });

    return { memberContext, def };
  };
}

/**
 * Member → chat-timeline sink factory. Projects each team member turn into the
 * host conversation as a first-class chat message so members read as channel
 * participants (the group-chat view), streamed as parts snapshots:
 *   first non-empty snapshot → createAgentMessage + WS message:new (snapshot mode)
 *   subsequent snapshots      → WS message:updated
 *   turn end                  → finalizeAgentMessage + WS message:done
 *
 * Identity resolves the member's agent by slug WITHIN the conversation (a member's
 * agentType IS an agent slug). If that agent isn't a channel member the sink stays
 * dormant (never materializes a message) — the member is then panel-only.
 *
 * Snapshot handling is serialized through `chain` so the throttled 100ms ticks
 * can't race two createAgentMessage calls into existence for one turn.
 */
// A member's chat_message stores ONLY its DELIVERY — the `complete` tool part.
// The full execution trace (tools / reasoning / narration) is NOT duplicated here;
// it lives in team_member_message (audit + panel) and streams live via
// `team:member-part`. Rationale: a member is a worker whose deliverable is
// projected into the channel, not a chat author — the timeline shows the delivery,
// the process is one drill-in away. See TeamContext / message-row for the read side.
const DELIVERY_PART_TYPE = `tool-${TOOL_NAME_COMPLETE}`;
function pickDelivery(parts: unknown[]): unknown[] {
  return parts.filter(
    (p) => typeof p === "object" && p !== null && (p as { type?: unknown }).type === DELIVERY_PART_TYPE,
  );
}

function createMemberChatSinkFactory(
  db: Database,
): (convId: string, member: { id: string; name: string; agentType: string }) => MemberChatSink {
  const chatRepo = createChatRepository(db);
  return (convId, member) => {
    // senderId = the team member id (distinct per member → distinct timeline
    // groups + distinct persona). The member's display NAME is resolved
    // client-side from the team-store (members share the underlying agentType,
    // so we must NOT key identity on the agent). No channel-membership needed.
    const senderId = member.id;
    let messageId: string | null = null;
    let chain: Promise<void> = Promise.resolve();

    // Only chat-hosted teams project into a timeline. A team spawned by a task
    // has taskId = task.id (not a chat_conversation) — creating a chat_message
    // there would violate the conversation FK. Checked lazily, once.
    let isChatConv: Promise<boolean> | undefined;
    const ensureChatConv = (): Promise<boolean> => {
      isChatConv ??= db
        .select({ id: chatConversation.id })
        .from(chatConversation)
        .where(eq(chatConversation.id, convId))
        .limit(1)
        .then((rows) => rows.length > 0);
      return isChatConv;
    };

    return {
      snapshot(parts) {
        // Materialize on first real content (full parts) so the member appears in
        // the timeline "working" early — but the row's PARTS carry only the delivery
        // (empty until `complete`; the live "working / latest step" is driven by the
        // team store, not this message). Keeps the chat_message a slim projection.
        if (parts.length === 0) return;
        const delivery = pickDelivery(parts);
        chain = chain
          .then(async () => {
            if (!(await ensureChatConv())) return; // team hosted by a task, not a chat channel
            if (!messageId) {
              const created = await chatRepo.createAgentMessage(convId, senderId);
              messageId = created.id;
              wsHub.broadcast(convId, {
                type: "message:new",
                conversationId: convId,
                streamMode: "snapshot",
                message: {
                  id: messageId,
                  senderType: "agent",
                  senderId,
                  parts: delivery,
                  status: "streaming",
                  // DB-assigned createdAt (not `new Date()`) so members sort on the
                  // same clock as the user + coordinator messages in the timeline.
                  createdAt: created.createdAt,
                },
              });
            }
            wsHub.broadcast(convId, { type: "message:updated", conversationId: convId, messageId, parts: delivery });
          })
          .catch((err) => {
            log.error("member_chat_sink.snapshot_failed", {
              convId,
              member: member.name,
              err: err instanceof Error ? err.message : String(err),
            });
          });
      },
      async end(parts, status) {
        await chain; // ensure any in-flight create settled before finalizing
        if (!messageId) return; // never materialized — nothing to finalize
        const delivery = pickDelivery(parts);
        await chatRepo.finalizeAgentMessage(messageId, convId, senderId, delivery, status);
        wsHub.broadcast(convId, { type: "message:done", conversationId: convId, messageId, parts: delivery, status });
      },
    };
  };
}

function ensureRegistered(db: Database): void {
  if (teamServicesRegistry.has()) return;

  const repo = createTeamRepository(db);

  // REDIS_URL 有就用 Redis pub/sub，事件跨节点 fan-out；dev / desktop 没 Redis
  // 时回落到 in-memory。两种模式都是 fire-and-forget + at-most-once —— 跨节点
  // 的 wake 正确性靠下面的 wakeLocker 把守，不归 bus 管。
  const redisClients = getRedisClients();
  const bus = redisClients
    ? createRedisTeamEventBus({ publisher: redisClients.publisher, subscriber: redisClients.subscriber })
    : createInMemoryTeamEventBus();
  log.info("bus.selected", { kind: redisClients ? "redis" : "in-memory" });

  const coordinator = createTeamCoordinator(repo, bus);
  const creditService = createCreditService(createCreditRepository(db));

  // Shared services for wake runtime — built once per process. Each is
  // stateless w.r.t. the per-call user/conversation; per-call params are
  // passed to methods directly.
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const modelService = createModelService(createModelRepository(db), apiKeyService);
  const billingService = createBillingService({ credit: creditService, modelService, creditValue: CREDIT_VALUE });
  const mcpService = createMcpService(createMcpRepository(db), createServerOAuthTokenRefresher(), injectCredentials);
  const agentService = createAgentService(createAgentRepository(db));
  const agentConfigService = createAgentConfigService(
    modelService,
    agentService,
    createServerMcpToolProvider(mcpService),
  );

  const buildWakeRuntime = buildWakeRuntimeFactory({
    db,
    coordinator,
    creditService,
    agentConfigService,
  });

  const execution = createTeamExecutionService({
    coordinator,
    creditService,
    // Cost-based metering when BILLING_MODE=cost; else the flat creditService path.
    ...(BILLING_MODE === "cost"
      ? {
          chargeUsage: async (userId, taskId, messageId, usage) => {
            await billingService.chargeUsage(userId, taskId, messageId, usage, "team");
          },
        }
      : {}),
    buildWakeRuntime,
    broadcastMemberPart: ({ convId, teamId, memberId, parts }) => {
      wsHub.broadcast(convId, { type: "team:member-part", teamId, memberId, parts });
    },
    // Members also stream into the conversation timeline as first-class chat
    // messages (group-chat view) — see createMemberChatSinkFactory.
    memberChatSink: createMemberChatSinkFactory(db),
    // 跟 chatExecution.wake 共用同一个 wakeLocker 单例，两条 wake 路径落在同一个
    // 互斥命名空间里。key 走前缀区分：chat 用 `conv:<convId>`，team 用
    // `member:<memberId>`，不会撞。
    wakeLocker: getWakeLocker(),
  });
  teamServicesRegistry.register({ coordinator, execution, bus });
  log.info("team.services.initialized");
}

/**
 * Eagerly initialize team services at server startup. Lets the wake bridge
 * (and any other startup-time subscribers) attach before the first request
 * arrives, instead of waiting for the first agent run to lazily build them.
 */
export function ensureTeamServicesRegistered(db: Database = dbInstance): void {
  ensureRegistered(db);
}

/**
 * Enable team feature for this agent run: register process-wide services
 * (idempotent) and mark the Coordinator context with team identity.
 *
 * Called from chat-execution-service after subagentDefs and agentConfig
 * are resolved. Does nothing if "team" is not in toolKeys.
 *
 * The optional `coordinatorAgentId` is recorded on the Coordinator context so team_create
 * can persist it into the team row — enabling the team-wake-bridge to know
 * which agent in the conversation to wake when a team event fires.
 *
 * Member contexts (spawned from team/team-execution.ts) set their own
 * `ctx.team = { memberId, teamId }` directly — they don't call this.
 *
 * @param context - The Coordinator RuntimeContext to mark
 * @param toolKeys - The resolved tool config keys for this agent
 * @param db - Database instance for building team repository on first call
 * @param coordinatorAgentId - The agent ID of the Coordinator in its host conversation
 */
export function setupTeamForLead(
  context: RuntimeContext,
  toolKeys: readonly string[],
  db: Database,
  coordinatorAgentId?: string,
): void {
  if (!toolKeys.includes(TOOL_NAME_TEAM)) return;

  ensureRegistered(db);
  context.team = { coordinatorAgentId };

  log.info("team.enabled", { taskId: context.taskId, coordinatorAgentId });
}

/**
 * Server-restart recovery — re-spawn streams for members that held real
 * unfinished work when the previous process died. Called once at boot,
 * after team services are registered.
 *
 * Why this is needed: `team-execution.activeStreams` is an in-process Map of
 * AbortControllers. It does NOT survive restart. Meanwhile `team_member.status`
 * cannot tell apart "alive between turns" from "process died mid-stream" —
 * both look like `idle` in DB. Without this scan, any member that was running
 * at shutdown becomes a DB zombie: its task is `in_progress`, the member is
 * `idle`, but no stream is driving it. A follow-up team event doesn't help
 * either — wake-bridge only wakes members the event routes to, not the
 * silent in-progress holders.
 *
 * What we filter on: a member is "had real work to resume" iff at least one
 * task is assigned to it AND that task is in a non-terminal state
 * (pending / blocked / claimable / in_progress). We deliberately skip
 * members with NO open task — they were alive-idle waiting for an external
 * event (incoming message, upstream completion, user action). The next
 * legitimate event will wake them via the bus the same way it would have
 * pre-restart; spawning a fresh stream just to immediately idle-exit wastes
 * one step + one audit row per such member.
 *
 * Cases this still wakes (intended):
 *  - status=idle + has in_progress task   → was actively working, must resume
 *  - status=spawning + has in_progress    → launch died after createTask
 *                                           promoted the task; wake unsticks
 *  - status=idle + has claimable/blocked  → upstream may have completed
 *                                           between shutdown and now and the
 *                                           original event was lost
 *
 * Cases skipped (intended):
 *  - terminal status (done/failed/cancelled) — work already resolved
 *  - Coordinator row — has no team-execution stream
 *  - member with no open task — alive-idle, harmless to skip
 *  - team.status != "active" — team itself already dissolved/aborted
 *
 * Edge cases that self-heal:
 *  - host conversation deleted → buildWakeRuntime returns null → warn, no stream
 *  - agentType removed from tier → buildWakeRuntime returns null → warn, no stream
 *  - referenced model deleted → stream starts, agentLoop throws,
 *    reconcile marks member.failed (problem becomes explicit instead of latent)
 *
 * Idempotent + sequential by design — each wakeMember triggers
 * buildWakeRuntime which does sandbox.ensureReady() (real disk IO), so
 * serializing keeps boot-time IO predictable. Errors are per-member and
 * do NOT abort the loop.
 */
export async function recoverActiveMemberStreams(db: Database = dbInstance): Promise<void> {
  ensureRegistered(db);
  const { coordinator, execution } = teamServicesRegistry.get();

  // Step 0 — wipe every stale stream_run_id from active teams. By definition
  // any non-null run_id at boot belongs to a process that's gone, so the
  // CAS guard on heartbeat / release would otherwise block the new process
  // until the reaper's 90s tick fires. Force-clearing here lets the new
  // wake immediately claim a fresh runId.
  const releasedRuns = await coordinator.forceReleaseAllStreams();
  await Promise.all(
    releasedRuns.map(({ memberId, runId }) =>
      coordinator.interruptMemberRun(memberId, runId, "Server restarted during member run"),
    ),
  );
  if (releasedRuns.length > 0) {
    log.info("recover.cleared_stale_run_ids", { count: releasedRuns.length });
  }

  // Step 1 — find every member that currently owns at least one open task
  // within an active team. Two-step (open-task set → member rows) instead of
  // a single join + DISTINCT so the intent reads top-down.
  const openTaskRows = await db
    .select({ assignedTo: teamTaskTable.assignedTo })
    .from(teamTaskTable)
    .innerJoin(teamTable, eq(teamTable.id, teamTaskTable.teamId))
    .where(
      and(
        eq(teamTable.status, "active"),
        isNotNull(teamTaskTable.assignedTo),
        notInArray(teamTaskTable.status, ["completed", "failed", "cancelled"]),
      ),
    );

  const memberIdsWithOpenWork = [...new Set(openTaskRows.map((r) => r.assignedTo).filter((id): id is string => !!id))];
  if (memberIdsWithOpenWork.length === 0) {
    log.info("recover.no_streams_to_rebuild");
    return;
  }

  // Step 2 — filter to non-terminal, non-Coordinator members. The invariant
  // "member.status terminal ⇒ no open task" holds when reconcile ran
  // cleanly; the defensive notInArray guards against a partial reconcile
  // (process died after failing a task but before flipping member.status).
  const memberRows = await db
    .select({
      teamId: teamMemberTable.teamId,
      memberId: teamMemberTable.id,
      memberName: teamMemberTable.name,
    })
    .from(teamMemberTable)
    .where(
      and(
        inArray(teamMemberTable.id, memberIdsWithOpenWork),
        ne(teamMemberTable.role, TEAM_ROLE_COORDINATOR),
        notInArray(teamMemberTable.status, ["done", "failed", "cancelled"]),
      ),
    );

  if (memberRows.length === 0) {
    log.info("recover.no_streams_to_rebuild");
    return;
  }

  log.info("recover.scan_found", { count: memberRows.length });

  let recovered = 0;
  for (const row of memberRows) {
    try {
      await execution.wakeMember(row.teamId, row.memberId, "Server restarted — resuming member stream", {
        mode: "resume",
      });
      recovered++;
    } catch (err) {
      log.error(
        "recover.wake_failed",
        {
          teamId: row.teamId,
          memberId: row.memberId,
          memberName: row.memberName,
          error: err instanceof Error ? err.message : String(err),
        },
        "Failed to re-spawn member stream during recovery",
      );
    }
  }

  log.info("recover.complete", { recovered, total: memberRows.length });
}
