/**
 * Team Execution Service — manages concurrent member agent streams.
 *
 * Completely independent of TaskOrchestrator. Reuses only the low-level
 * primitives: agentLoop, RuntimeContext. Member sandbox is the SAME
 * sandbox as Coordinator's — see buildMemberContext for the path-coordinate
 * unification rationale.
 *
 * Lifecycle:
 * 1. Coordinator agent calls team_create → team.tool calls execution.launchMember()
 * 2. Each member gets its own scoped sandbox, RuntimeContext, and agent stream
 * 3. Members run concurrently, consuming messages via prepareStep
 * 4. On completion or dissolution, streams are stopped and cleaned up
 *
 * This service is stateless — all state lives in TeamCoordinator (DB-backed).
 * It only tracks active AbortControllers for running member streams.
 */

import { randomUUID } from "crypto";
import { readUIMessageStream, toUIMessageStream } from "ai";

import { INTERRUPTED_TOOL_ERROR_TEXT, TEAM_ROLE_COORDINATOR, terminatePendingToolParts } from "@aibuddy/common";
import type { TeamMember, TeamMemberActivationMode, TeamMemberMessageTrigger, TeamTask } from "@aibuddy/common";
import { createModel } from "@aibuddy/ai";
import { describeError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { SubagentDefinition, ToolContext } from "@aibuddy/tool";

import { runAgentLoop } from "../../agent/agent-loop";
import { buildKickoffMessage } from "../../agent/agent-setup";
import { runtimeContextSchema, type RuntimeContext } from "../../agent/context";
import { buildDelegatedAgentSetup } from "../../agent/delegated-agent-setup";
import { createInMemoryLocker, type Locker } from "../../infra/locker";
import type { ModelUsageSlice } from "../agent/billing-usage";
import type { CreditService } from "../credit-service";
import type { TeamCoordinator } from "./team-coordinator";

const log = getLogger("team-execution");

/**
 * Everything a single member stream run needs to execute — abstracted away
 * from "where it came from" (parent stream during spawn vs. server-rebuilt
 * during wake). Both code paths produce this and feed it to runMemberStream.
 *
 * Note: userId / taskId live on `memberContext` (set by buildMemberContext);
 * we don't duplicate them at this layer.
 */
export interface MemberRuntimeDeps {
  /** Member's per-call RuntimeContext (sandbox-scoped, team identity set). */
  memberContext: RuntimeContext;
  /** Resolved subagent definition for this member. */
  def: SubagentDefinition;
  /** Stable toolCallId — the kickoff message id / assistantId for this member's turn. */
  spawnToolCallId: string;
}

export interface MemberActivation {
  mode: TeamMemberActivationMode;
  task?: TeamTask;
}

export interface WakeMemberOptions {
  /** Recovery explicitly resumes the in-progress logical task after a lost process/run. */
  mode?: "resume" | "revise";
}

/** Pure activation selection; IO stays in `buildMemberActivation`. */
export function pickMemberActivation(params: {
  inProgress?: TeamTask;
  claimable?: TeamTask;
  requestedMode?: WakeMemberOptions["mode"];
}): MemberActivation {
  if (params.inProgress) {
    const mode =
      params.requestedMode === "resume"
        ? "resume"
        : params.requestedMode === "revise" || params.inProgress.revision > 1
          ? "revise"
          : "start";
    return { mode, task: params.inProgress };
  }
  if (params.claimable) return { mode: "start", task: params.claimable };
  return { mode: "message" };
}

/** A reply arriving during run cleanup must still wake a waiting member, without self-polling. */
export function shouldWakeMemberAfterRun(params: {
  hasInProgressTask: boolean;
  hasClaimableTask: boolean;
  pendingMessages: number;
  waitingForReply: boolean;
}): boolean {
  return params.pendingMessages > 0 || params.hasClaimableTask || (params.hasInProgressTask && !params.waitingForReply);
}

/**
 * Wake runtime — minimum the server must produce to re-spawn a member stream
 * when the parent stream is gone. The team-execution module doesn't know how
 * to build sandbox / resolve subagent def from DB on its own; the server-side
 * factory bridges that gap.
 */
export interface MemberWakeRuntime {
  memberContext: RuntimeContext;
  def: SubagentDefinition;
}

/**
 * Build a member's RuntimeContext.
 *
 * Sandbox model — all members of a team SHARE the Coordinator's sandbox and
 * workspace path 1:1. There is no per-member sub-directory wrapping.
 * From any member's view there's just one workspace (the same path Coordinator
 * sees in its system prompt), so file references coordinate by FILENAME,
 * not by path-prefix-per-member.
 *
 * Why not isolate each member into its own sub-dir:
 *   - Common DAG shape: C dependsOn [A, B]. If A/B/C each had their own
 *     sub-dir, C would have to juggle 2+ different UUID-bearing absolute
 *     paths to read upstream artifacts. LLMs lose on this — paths get
 *     mistyped, prompt-bloat grows with N members.
 *   - Write conflicts are a prompt-engineering concern, not a sandbox
 *     concern: when Coordinator writes the task brief it should specify the
 *     output filename per member (e.g. "Researcher: write to
 *     research.md", "Writer: write to draft.md"). LLMs respect this.
 *
 * The only per-call additions are team identity (memberId / teamId /
 * memberName) so team tools can resolve them without LLM-visible UUIDs.
 *
 * Shared by spawn (parent stream provides root sandbox) and wake (server
 * factory creates a fresh root sandbox).
 */
export function buildMemberContext(params: {
  rootSandbox: RuntimeContext["sandbox"];
  teamId: string;
  member: TeamMember;
  taskId: string;
  userId: string;
  timezone?: string;
}): RuntimeContext {
  return runtimeContextSchema.parse({
    taskId: params.taskId,
    userId: params.userId,
    sandbox: params.rootSandbox,
    workspace: params.rootSandbox.workspace,
    timezone: params.timezone,
    usageSource: "team",
    team: {
      memberId: params.member.id,
      teamId: params.teamId,
      memberName: params.member.name,
    },
  });
}

export type MemberWakeRuntimeFactory = (teamId: string, member: TeamMember) => Promise<MemberWakeRuntime | null>;

export interface TeamExecutionDeps {
  coordinator: TeamCoordinator;
  /**
   * Credit service for billing member execution tokens. Each completed
   * stream is charged to the user that owns the host conversation, with
   * the team_member_message id as the messageId reference (mirroring how
   * chat charges per assistant message).
   */
  creditService: CreditService;
  /**
   * Cost-based metering (per-model). Preferred over `creditService.consume` when
   * present (the host wires it only in `BILLING_MODE=cost`).
   */
  chargeUsage?(userId: string, taskId: string, messageId: string, usage: ModelUsageSlice[]): Promise<void>;
  /**
   * Optional server-side factory that produces a MemberWakeRuntime for a
   * given (teamId, member). Required for real wake — when absent,
   * wakeMember is a no-op log. Injected from team-wiring on the server
   * because it needs chat-conversation lookup + agent-config resolution +
   * sandbox factory — none of which core/ should depend on directly.
   */
  buildWakeRuntime?: MemberWakeRuntimeFactory;
  /**
   * Per-snapshot broadcaster. Receives the latest assembled UIMessagePart[]
   * each throttled tick from readUIMessageStream. The host (apps/server)
   * routes to wsHub so the frontend can render a live per-member feed
   * decoupled from Coordinator's SSE lifecycle. Absent on platforms without WS
   * (desktop) or when streaming visibility isn't wired.
   */
  broadcastMemberPart?: (event: BroadcastMemberPartEvent) => void;
  /**
   * Optional factory that mirrors a member's turn into the HOST CONVERSATION
   * TIMELINE as a first-class chat message — so members read as participants in
   * the channel (the group-chat view), not only inside the team panel. Given the
   * member's agent slug, the host (apps/server) resolves the channel agent and
   * brackets the turn as a chat_message (message:new → message:updated → done).
   * Distinct from `broadcastMemberPart` (which feeds the panel's per-member
   * detail). Absent on platforms without chat WS (desktop).
   */
  memberChatSink?: (convId: string, member: { id: string; name: string; agentType: string }) => MemberChatSink;
  /**
   * wakeMember 的分布式锁。没有它的话，wake 事件经 Redis pub/sub fan-out
   * 到每个节点，每个节点看到自己进程内 `activeStreams` 是空的，就都会起一份
   * member 流 —— 同一 (teamId, memberId) 被 N 个节点并发执行。
   * `acquire("member:<memberId>")` 把这次唤醒收敛到唯一一个节点，其他节点 silent skip。
   *
   * 不注入时默认 in-memory Locker —— desktop / 单节点部署本来就没有跨进程问题，
   * 进程内 `activeStreams` 已经够用。server 侧 wiring 会注入 Redis-backed Locker。
   */
  wakeLocker?: Locker;
}

export interface BroadcastMemberPartEvent {
  /** chat_conversation.id for chat-spawned teams (= team.taskId). */
  convId: string;
  teamId: string;
  memberId: string;
  /** Fully-assembled UIMessagePart[] so far — frontend replaces its state. */
  parts: unknown[];
}

/**
 * Per-member-turn sink that projects the member's stream into the host
 * conversation timeline as one chat message. Created once per member turn.
 * Implementations lazily materialize the chat message on the first non-empty
 * snapshot (members are woken often and exit empty — no empty rows).
 */
export interface MemberChatSink {
  /** Latest assembled parts snapshot for this turn (creates the message lazily). */
  snapshot(parts: unknown[]): void;
  /** Finalize the member's chat message. No-op if none was materialized. */
  end(parts: unknown[], status: "completed" | "error" | "cancelled"): Promise<void>;
}

/**
 * Callback interface injected into context.team.execution so the team tool
 * can launch/stop member streams without depending on this module directly.
 */
export interface TeamExecutionCallback {
  launchMember(
    teamId: string,
    member: TeamMember,
    def: SubagentDefinition,
    initialPrompt: string,
    parentContext: ToolContext,
  ): Promise<void>;
  /**
   * Wake an idle member by spawning a new stream. Called by team-wake-bridge
   * when a team event targets this specific member (mail addressed to them,
   * broadcast, task_completed for everyone except the closer).
   *
   * Real spawning requires `deps.buildWakeRuntime` to be wired at construction
   * time. Without it (e.g. desktop), wakeMember is a no-op log.
   */
  wakeMember(teamId: string, memberId: string, wakeReason: string, options?: WakeMemberOptions): Promise<void>;
  /**
   * Abort a single member's stream by memberId. Used by team_replan's cancel
   * path so that cascade-cancelled members stop emitting work / billing
   * tokens immediately — without it, the stream keeps running until the next
   * prepareStep observes the cancelled task and exits naturally (or hits
   * maxSteps). No-op when the member has no active stream in this process.
   */
  stopMember(teamId: string, memberId: string): Promise<void>;
  stopAllMembers(teamId: string): Promise<void>;
  /**
   * Full team halt: abort every running member stream, then dissolve the team
   * record. The one choreography shared by the Coordinator's `team_dissolve`,
   * `team_create`'s compensating cleanup, and the user's Stop (chat abort) —
   * kept here so the stop-streams-then-dissolve ordering can't drift between
   * call sites.
   */
  teardownTeam(teamId: string): Promise<void>;
}

/**
 * Public surface of the team execution service — the member-stream callback
 * contract plus live active-stream counters. Authored first; the factory must
 * satisfy it (the `: TeamExecutionService` return annotation enforces it).
 */
export interface TeamExecutionService extends TeamExecutionCallback {
  /** Number of teams with at least one active member stream in this process. */
  getActiveTeamCount(): number;
  /** Number of active member streams for a team in this process. */
  getActiveMemberCount(teamId: string): number;
}

export function createTeamExecutionService(deps: TeamExecutionDeps): TeamExecutionService {
  const { coordinator, creditService, chargeUsage, buildWakeRuntime, broadcastMemberPart } = deps;
  // 默认 in-memory —— 单节点 / desktop 场景下行为跟引入 Locker 之前一致
  // （进程内 `activeStreams` Map 已经做了序列化）。server 侧 wiring 会覆盖为 Redis 版。
  const wakeLocker: Locker = deps.wakeLocker ?? createInMemoryLocker({ defaultTtlSec: 90, defaultHeartbeatMs: 30_000 });

  /**
   * Charge the user for a member message's token usage. Idempotent via the
   * credit_consumed flag on team_member_message. Errors are logged but do
   * NOT throw — member execution is downstream of the stream end and we
   * don't want billing failures to mask the real outcome.
   */
  async function chargeMemberMessage(
    messageId: string,
    usage: ModelUsageSlice,
    totalTokens: number,
    userId: string,
    taskId: string,
  ): Promise<void> {
    if (totalTokens <= 0) return;
    try {
      // Cost-based (per-model) when wired, else the legacy flat rate. A member runs
      // one model, so its cost is a single slice built from the run's aggregate usage.
      if (chargeUsage) {
        await chargeUsage(userId, taskId, messageId, [usage]);
      } else {
        await creditService.consume(userId, taskId, messageId, totalTokens, undefined, "team");
      }
      await coordinator.markMemberMessageCreditConsumed(messageId);
    } catch (err) {
      log.error("team.member.credit.failed", {
        messageId,
        userId,
        taskId,
        totalTokens,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  /**
   * Active member streams: teamId → memberId → AbortController.
   * Used for stopping members on dissolution.
   */
  const activeStreams = new Map<string, Map<string, AbortController>>();

  function getTeamStreams(teamId: string): Map<string, AbortController> {
    let streams = activeStreams.get(teamId);
    if (!streams) {
      streams = new Map();
      activeStreams.set(teamId, streams);
    }
    return streams;
  }

  /**
   * Build a beforeStep hook that:
   *  - injects member identity (teamId / memberId / yourName / Coordinator's id) every step.
   *    Without this, the LLM cannot call team tools (they all require teamId) and
   *    falls back to inventing UUIDs that fail with "Team not found".
   *  - injects incoming messages as system reminders (mailbox delivery)
   *  - lists open + newly-claimable tasks
   *  - guards turn-end: if holding open tasks, MUST close; if nothing left, exit cleanly
   *
   * The identity block runs every step so the model can't forget — tests showed
   * static-system-prompt-only members lose teamId by ~5 steps in.
   *
   * 通过 `memberContext.setReminder("member", …)` 写入 reminder,agentLoop 的 prepareStep 自动
   * 在 cache control 之后追加。keyed upsert —— 每步覆写同一槽位,不累积(旧的无键 push 会每步攒一份)。
   * 不直接改 messages —— 那是 compaction 的 owner。
   */
  function buildMemberBeforeStep(
    teamId: string,
    memberId: string,
    memberName: string,
    coordinatorId: string | undefined,
    memberContext: RuntimeContext,
  ): () => Promise<void> {
    return async () => {
      // Heartbeat lives on a wall-clock timer started in runMemberStream —
      // not here. Per-step heartbeat was the original design but a slow
      // tool call (large write_file, slow API) would hold a step for
      // minutes and the reaper would falsely declare the stream a zombie.
      // The timer fires every 30s regardless of LLM pacing and aborts
      // this controller if the CAS-by-runId check ever fails.

      // 1. Identity (injected every step so the LLM can call team tools
      //    that all require teamId — static system prompts lose it within
      //    ~5 steps without this re-injection).
      //    Note: coordinatorId is hoisted to runMemberStream — Coordinator doesn't swap
      //    mid-stream in practice. If team composition changes, the next
      //    wake spawns a fresh stream with refreshed coordinatorId.

      // 2. Consume pending messages (member's inbox)
      const messages = await coordinator.consumeMessages(teamId, memberId);

      // 3. Open + claimable tasks
      // Atomic transition: a pre-assigned claimable task is automatically promoted
      // to in_progress when the member sees it — there's no separate "claim" action
      // for the LLM to invoke. (All tasks are pre-assigned in the new model.)
      const [openMine, claimable] = await Promise.all([
        coordinator.listOpenTasksByAssignee(teamId, memberId),
        coordinator.getClaimableTasks(teamId),
      ]);
      const myClaimable = claimable.filter((t) => t.assignedTo === memberId);

      // Auto-promote any claimable tasks assigned to me → in_progress.
      // This removes the need for the LLM to make a claim call; from its view it
      // simply sees an in_progress task in the next reminder and executes.
      const promoted: typeof openMine = [];
      for (const t of myClaimable) {
        try {
          const updated = await coordinator.claimTask(teamId, t.id, memberId);
          promoted.push(updated);
        } catch {
          // Race with another path — ignore; next prepareStep will see the truth.
        }
      }
      const allOpen = [...openMine, ...promoted];

      // 4. Build reminder text — uses member NAME as the only identifier.
      // No UUIDs are surfaced to the LLM.
      const parts: string[] = [
        "## Your Identity",
        `- Your name: \`${memberName}\``,
        ...(coordinatorId
          ? [`- Coordinator: \`Coordinator\` (use this name when sending team_send_message to the Coordinator)`]
          : []),
        "",
        "You reference yourself by name only. The framework handles team / task IDs internally — " +
          "never invent UUIDs or pass them to any tool.",
      ];

      const roster = await coordinator.listMembers(teamId);
      for (const message of messages) {
        const sender = roster.find((m) => m.id === message.from)?.name ?? "Team member";
        memberContext.setReminder(
          `team-message:${message.id}`,
          `## Incoming Team Messages\nFrom ${sender}:\n${message.content}`,
        );
      }

      if (allOpen.length > 0) {
        parts.push("\n## Your Current Work");
        const tasks = await coordinator.listTasks(teamId);
        for (const t of allOpen) {
          for (const dependencyId of t.dependencies) {
            const upstream = tasks.find((candidate) => candidate.id === dependencyId);
            if (upstream?.result) {
              parts.push(
                `Upstream: ${upstream.title} (revision ${upstream.revision})`,
                upstream.result.summary,
                ...upstream.result.artifactPaths.map((path) => `- ${path}`),
              );
            }
          }
          parts.push(`**${t.title}**\n${t.prompt}`);
          if (t.revision > 1) {
            if (t.result) {
              parts.push(
                `\n### Previous Delivery (revision ${t.revision - 1})`,
                t.result.summary,
                ...(t.result.artifactPaths.length > 0
                  ? ["Artifacts to inspect and revise:", ...t.result.artifactPaths.map((path) => `- ${path}`)]
                  : []),
              );
            }
            if (t.revisionInstruction) {
              parts.push(`\n### Revision ${t.revision} Instruction`, t.revisionInstruction);
            }
          }
        }
        parts.push(
          "\nWhen you're done, call `complete({ summary, paths })` with a brief summary and the " +
            "absolute paths of any files you produced. Ending without `complete` or an explicit wait_for_reply fails the task; " +
            "downstream work then blocks. A successful `complete` ends this run immediately, so do not add a trailing " +
            "status message. If blocked, use `team_send_message` with wait_for_reply: true to pause without completing the task.",
        );
      } else {
        const noWorkGuidance =
          messages.length > 0
            ? "Handle the incoming messages relevant to your assigned work. Reply with `team_send_message` when " +
              "needed, then call `complete({ summary, paths: [] })` to end this message run. This does not change " +
              "an already delivered task."
            : "You have no in_progress or claimable task. Your initial task may still be gated on upstream members, " +
              "or all assigned work may be delivered. Call `complete({ summary, paths: [] })` to end this run. " +
              "The framework keeps your member identity and wakes it when work or a message arrives.";
        parts.push("\n## No Work Right Now", noWorkGuidance);
      }

      memberContext.setReminder("member", parts.join("\n"));
    };
  }

  /**
   * Build a MemberRuntimeDeps from a parent stream's RuntimeContext (the
   * spawn path — Coordinator is calling team_create, parentContext is alive).
   */
  function buildLaunchRuntime(
    teamId: string,
    member: TeamMember,
    def: SubagentDefinition,
    parentContext: ToolContext,
  ): MemberRuntimeDeps {
    const memberContext = buildMemberContext({
      rootSandbox: parentContext.sandbox,
      teamId,
      member,
      taskId: parentContext.taskId,
      userId: parentContext.userId,
      timezone: parentContext.timezone,
    });
    const spawnToolCallId = parentContext.team?.spawnToolCallId ?? `team-${teamId}`;
    return {
      memberContext,
      def,
      spawnToolCallId,
    };
  }

  /** Team state, not free-form wake prose, decides which context shape this run receives. */
  async function buildMemberActivation(
    teamId: string,
    memberId: string,
    options?: WakeMemberOptions,
  ): Promise<MemberActivation> {
    const inProgress = await coordinator.getInProgressTaskForMember(teamId, memberId);
    const claimable = (await coordinator.getClaimableTasks(teamId)).find((task) => task.assignedTo === memberId);
    return pickMemberActivation({
      ...(inProgress && { inProgress }),
      ...(claimable && { claimable }),
      requestedMode: options?.mode,
    });
  }

  /**
   * Run a single member agent stream. Async — fire-and-forget from the caller's
   * perspective. Updates member status in coordinator on completion/error.
   *
   * `trigger` distinguishes spawn (first run from team_create) vs wake (re-spawn from team-wake-bridge);
   * recorded onto team_member_message for audit.
   * `wakeReason` is the prompt nudge for wake runs — null for spawn.
   */
  async function runMemberStream(
    teamId: string,
    member: TeamMember,
    initialPrompt: string,
    trigger: TeamMemberMessageTrigger,
    wakeReason: string | undefined,
    rt: MemberRuntimeDeps,
    wakeOptions?: WakeMemberOptions,
  ): Promise<void> {
    // Bail if the team was torn down between spawn/wake and this stream starting —
    // otherwise the member runs orphaned against a dissolved team.
    const team = await coordinator.getTeam(teamId);
    if (!team || team.status !== "active") {
      log.info("team.member.launch_skipped_dissolved", { teamId, memberId: member.id, trigger });
      await coordinator.reconcileMemberExit(teamId, member.id, "dissolved").catch(() => {});
      return;
    }

    // A concurrent team_replan may have marked THIS member terminal (cancelled /
    // failed) while this wake was in flight — stopMember aborts the placeholder
    // controller, but this fresh stream created its own and never observed it.
    // Bail before the unconditional "idle" write below would resurrect a
    // cancelled member in the roster and burn a wasted run + billing row.
    const currentMember = await coordinator.getMember(member.id);
    if (
      currentMember &&
      (currentMember.status === "done" || currentMember.status === "failed" || currentMember.status === "cancelled")
    ) {
      log.info("team.member.launch_skipped_terminal", {
        teamId,
        memberId: member.id,
        status: currentMember.status,
        trigger,
      });
      return;
    }

    const abortController = new AbortController();
    getTeamStreams(teamId).set(member.id, abortController);

    // Per-stream id for the heartbeat / reaper interlock. Generated before any
    // await so a concurrent recover / reaper can't pre-empt us between claim and
    // first heartbeat.
    const runId = randomUUID();
    const claimedRun = await coordinator.claimMemberStream(member.id, runId);
    if (!claimedRun) {
      getTeamStreams(teamId).delete(member.id);
      log.info("team.member.launch_skipped_already_running", { teamId, memberId: member.id, trigger });
      return;
    }

    // Wall-clock heartbeat, decoupled from LLM step pacing: a single slow tool
    // call can hold a step for minutes, and per-step heartbeats would go stale
    // and let the reaper falsely kill the stream mid-tool. 30s interval vs the
    // reaper's 120s stale threshold gives 4× margin against a missed tick.
    // Heartbeat returns false → the reaper already disowned us → abort.
    const heartbeatTimer = setInterval(() => {
      void coordinator
        .heartbeatMember(member.id, runId)
        .then((owned) => {
          if (!owned) {
            // Disowned by the reaper (or a replacement stream) — stop.
            log.warn("team.member.heartbeat.disowned", {
              teamId,
              memberId: member.id,
              runId,
            });
            abortController.abort();
          }
        })
        .catch((err) => {
          // DB blip on one tick — don't abort; the next tick still has margin.
          log.warn("team.member.heartbeat.timer_failed", {
            teamId,
            memberId: member.id,
            runId,
            error: err instanceof Error ? err.message : String(err),
          });
        });
    }, 30_000);
    if (typeof heartbeatTimer.unref === "function") heartbeatTimer.unref();

    // Everything between acquiring the durable claim and opening the run row
    // is guarded: setup failures must not strand stream_run_id until reaping.
    const { activation, memberMessage } = await (async () => {
      try {
        const nextActivation = await buildMemberActivation(teamId, member.id, wakeOptions);
        const nextMemberMessage = await coordinator.startMemberMessage({
          runId,
          teamId,
          memberId: member.id,
          trigger,
          activationMode: nextActivation.mode,
          taskId: nextActivation.task?.id,
          wakeReason,
          startedAt: Date.now(),
        });
        return { activation: nextActivation, memberMessage: nextMemberMessage };
      } catch (error) {
        clearInterval(heartbeatTimer);
        await coordinator.releaseMemberStream(member.id, runId).catch(() => undefined);
        getTeamStreams(teamId).delete(member.id);
        throw error;
      }
    })();

    // UI parts for the audit / replay record. `collectedParts` is the SDK's final
    // snapshot (set in onEnd), which does NOT fire on a hard abort; `latestStreamedParts`
    // mirrors the last streamed frame so the finally block can still terminalize on abort.
    const collectedParts: unknown[] = [];
    let latestStreamedParts: readonly unknown[] = [];

    // Hoisted for the finally block; defaults to the errored worst case so a
    // thrown setup failure still produces a sensible audit row.
    let finishReason: "completed" | "idle" | "waiting" | "maxSteps" | "error" | "cancelled" = "error";
    let memberStatus: TeamMember["status"] = "failed";
    let stepCount = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    let totalTokens = 0;
    let cacheReadTokens = 0;
    let cacheWriteTokens = 0;
    let errorMessage: string | undefined;

    // Project this member's turn into the group-chat timeline. Created up-front so
    // the `finally` block can finalize it even if setup throws; undefined when no sink is wired.
    const convId = rt.memberContext.taskId;
    const memberChatSink = deps.memberChatSink?.(convId, {
      id: member.id,
      name: member.name,
      agentType: member.agentType,
    });

    try {
      // Baseline alive-idle state is "idle" ("working" is derived at read time from an
      // in_progress task). listMembers also resolves coordinatorId once for the whole stream.
      const [, allMembers] = await Promise.all([
        coordinator.updateMemberStatus(teamId, member.id, "idle"),
        coordinator.listMembers(teamId),
      ]);
      const coordinatorId = allMembers.find((m) => m.role === TEAM_ROLE_COORDINATOR)?.id;

      const setup = buildDelegatedAgentSetup({ definition: rt.def, mode: "member", context: rt.memberContext });
      const { agentStream } = await runAgentLoop({
        context: rt.memberContext,
        config: setup.config,
        models: {
          execution: createModel(rt.def.model.id),
          compaction: createModel(rt.def.compactionModel.id),
        },
        input: {
          kind: "member",
          messages: [
            buildKickoffMessage({
              id: rt.spawnToolCallId,
              text:
                `${initialPrompt}\n\n[Run Activation] ${activation.mode}. ` +
                (activation.task
                  ? `Work on the assigned logical task "${activation.task.title}" using the authoritative reminder.`
                  : "Handle only the incoming team messages, then complete this run."),
            }),
          ],
          instructions: setup.instructions,
        },
        // 稳定 turn id = spawnToolCallId(同 kickoff 消息 id);隔离路径无 snapshotRepo,位置戳丢弃无害。
        assistantId: rt.spawnToolCallId,
        control: {
          abortSignal: abortController.signal,
          beforeStep: buildMemberBeforeStep(teamId, member.id, member.name, coordinatorId, rt.memberContext),
        },
        // Member tool-build services injected at construction, not via runtime context.
        toolServices: {},
      });

      const uiStream = toUIMessageStream({
        stream: agentStream.stream,
        onError: (err) => {
          log.error("team.member.stream.error", {
            teamId,
            memberId: member.id,
            err: describeError(err),
          });
          return err instanceof Error ? err.message : "Member stream failed";
        },
        onEnd: ({ messages }) => {
          // The last assistant message's `parts` is the assembled snapshot we persist.
          const last = messages.findLast((m) => m.role === "assistant");
          collectedParts.length = 0;
          if (last?.parts) {
            collectedParts.push(...(last.parts as unknown[]));
          } else {
            log.warn("team.member.no_assistant_message", {
              teamId,
              memberId: member.id,
              messageCount: messages.length,
            });
          }
        },
      });

      // Each yield is the full assembled snapshot — broadcasting every one is O(N²).
      // Throttle to one broadcast per ~100ms, then flush the final snapshot on exit
      // so the terminal state always lands.
      // GC: clone parts only when actually broadcasting; reference-track in between.
      let lastBroadcastAt = 0;
      let pendingMessage: { parts: unknown[] } | null = null;
      const THROTTLE_MS = 100;
      for await (const message of readUIMessageStream({ stream: uiStream })) {
        pendingMessage = message;
        latestStreamedParts = message.parts;
        const now = Date.now();
        if (now - lastBroadcastAt >= THROTTLE_MS) {
          broadcastMemberPart?.({ convId, teamId, memberId: member.id, parts: [...message.parts] });
          memberChatSink?.snapshot([...message.parts]);
          lastBroadcastAt = now;
          pendingMessage = null;
        }
      }
      if (pendingMessage) {
        broadcastMemberPart?.({ convId, teamId, memberId: member.id, parts: [...pendingMessage.parts] });
        memberChatSink?.snapshot([...pendingMessage.parts]);
      }

      const totalUsage = await agentStream.usage;
      const steps = await agentStream.steps;
      const streamFinish = await agentStream.finishReason;
      stepCount = steps.length;
      inputTokens = totalUsage.inputTokens ?? 0;
      outputTokens = totalUsage.outputTokens ?? 0;
      totalTokens = totalUsage.totalTokens ?? 0;
      cacheReadTokens = totalUsage.inputTokenDetails?.cacheReadTokens ?? 0;
      cacheWriteTokens = totalUsage.inputTokenDetails?.cacheWriteTokens ?? 0;

      // Decide finishReason + member status:
      //   open task left without an explicit reply wait → fail it
      //   no open tasks   → idle (alive-idle, ready for wake)
      const openTasks = await coordinator.listOpenTasksByAssignee(teamId, member.id);
      if (openTasks.length > 0 && !rt.memberContext.team?.waitingForReply) {
        const cause = streamFinish === "length" ? "maxSteps" : "natural";
        await coordinator.reconcileMemberExit(teamId, member.id, cause, extractLastAssistantText(steps));
        finishReason = streamFinish === "length" ? "maxSteps" : "error";
        memberStatus = "failed";
      } else {
        // Already "idle" from the stream-start write; natural exit keeps the baseline.
        finishReason = rt.memberContext.team?.waitingForReply
          ? "waiting"
          : streamFinish === "length"
            ? "maxSteps"
            : "idle";
        memberStatus = "idle";
      }
    } catch (error) {
      const cause = abortController.signal.aborted ? "aborted" : "errored";
      errorMessage = error instanceof Error ? error.message : String(error);
      await coordinator.reconcileMemberExit(teamId, member.id, cause, errorMessage).catch((reconcileErr) => {
        log.error("team.member.reconcile.failed", {
          teamId,
          memberId: member.id,
          err: reconcileErr instanceof Error ? reconcileErr.message : String(reconcileErr),
        });
      });
      const reconciled = await coordinator.getMember(member.id);
      memberStatus = reconciled?.status ?? "failed";
      finishReason = cause === "aborted" ? "cancelled" : "error";
      if (cause === "errored") {
        log.error("team.member.error", { teamId, memberId: member.id, name: member.name, error: errorMessage });
      }
    } finally {
      // Stop the heartbeat first so a late tick doesn't race the release below.
      clearInterval(heartbeatTimer);

      // 两条 abort 路径都以 signal.aborted 为准收尾在途工具,否则成员卡片永久 shimmer。
      // collectedParts(onEnd)在硬 abort 时可能为空 —— 回退到最后一帧,让 terminalize 有真实 parts。
      const baseParts = collectedParts.length > 0 ? collectedParts : [...latestStreamedParts];
      const partsToSave = abortController.signal.aborted
        ? terminatePendingToolParts(baseParts, INTERRUPTED_TOOL_ERROR_TEXT)
        : baseParts;
      if (abortController.signal.aborted) {
        // 再广播一次终态,让实时视图与持久化一致(流内最后一帧仍是 pending)。
        broadcastMemberPart?.({
          convId: rt.memberContext.taskId,
          teamId,
          memberId: member.id,
          parts: [...partsToSave],
        });
        memberChatSink?.snapshot([...partsToSave]);
      }

      // Single finalize for success + error. chargeMemberMessage no-ops when totalTokens <= 0.
      await coordinator
        .finalizeMemberMessage({
          messageId: memberMessage.id,
          finishReason,
          parts: partsToSave,
          stepCount,
          inputTokens,
          outputTokens,
          totalTokens,
          endedAt: Date.now(),
          errorMessage,
        })
        .catch((finalizeErr) => {
          log.error("team.member.finalize.failed", {
            teamId,
            memberId: member.id,
            err: finalizeErr instanceof Error ? finalizeErr.message : String(finalizeErr),
          });
        });
      // Emit again after finalization even when member status stays idle, so
      // realtime clients receive the terminal physical run state.
      await coordinator.updateMemberStatus(teamId, member.id, memberStatus).catch((statusErr) => {
        log.error("team.member.final_status_failed", {
          teamId,
          memberId: member.id,
          error: statusErr instanceof Error ? statusErr.message : String(statusErr),
        });
      });
      const memberUsage: ModelUsageSlice = {
        modelId: rt.def.model.id,
        inputTokens,
        outputTokens,
        cacheReadTokens,
        cacheWriteTokens,
      };
      await chargeMemberMessage(
        memberMessage.id,
        memberUsage,
        totalTokens,
        rt.memberContext.userId,
        rt.memberContext.taskId,
      );

      // Finalize the timeline chat message (no-op if the sink never materialized one).
      const chatStatus = finishReason === "cancelled" ? "cancelled" : finishReason === "error" ? "error" : "completed";
      await memberChatSink?.end([...partsToSave], chatStatus).catch((sinkErr) => {
        log.error("team.member.chat_sink.end_failed", {
          teamId,
          memberId: member.id,
          err: sinkErr instanceof Error ? sinkErr.message : String(sinkErr),
        });
      });

      log.info("team.member.finished", {
        teamId,
        memberId: member.id,
        name: member.name,
        trigger,
        stepCount,
        finishReason,
        memberStatus,
        totalTokens,
      });

      // Commit deferred outbound message wakes now that this member's turn is over
      // (see TeamContext.deferredActions). The message rows were written during the
      // run; only the wake was held, so a peer / the Coordinator this member
      // messaged starts AFTER this member finishes its turn, not mid-turn. Symmetric
      // with the Coordinator flush in chat-orchestrator. Skipped on abort — a
      // stopped member shouldn't wake the peers it was about to nudge.
      if (!abortController.signal.aborted && rt.memberContext.team?.deferredActions?.length) {
        const actions = rt.memberContext.team.deferredActions;
        rt.memberContext.team.deferredActions = [];
        for (const action of actions) {
          try {
            action();
          } catch (err) {
            log.error("team.member.deferred_flush_failed", {
              teamId,
              memberId: member.id,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }
      }

      const streams = activeStreams.get(teamId);
      if (streams) {
        streams.delete(member.id);
        if (streams.size === 0) activeStreams.delete(teamId);
      }

      // Release the DB claim — CAS by runId so we don't wipe a replacement's claim.
      // Best-effort: failure just leaves a stale row for the reaper to clean up.
      await coordinator.releaseMemberStream(member.id, runId).catch((err) => {
        log.warn("team.member.release_failed", {
          teamId,
          memberId: member.id,
          runId,
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }
  }

  /**
   * Pull the final assistant message text from the steps array for failure-reason
   * snippets. Best-effort — returns undefined if no text part is found.
   * AI SDK StepResult.text is a plain string per step (may be empty for tool-only steps).
   */
  function extractLastAssistantText(steps: Array<{ text?: string }>): string | undefined {
    for (let i = steps.length - 1; i >= 0; i--) {
      const text = steps[i]?.text;
      if (typeof text === "string" && text.trim().length > 0) return text;
    }
    return undefined;
  }

  /**
   * Close the event-vs-stream race: a task/message event emitted while this
   * member was still active intentionally skipped `wakeMember`. After the run
   * and its distributed lock are fully released, re-read durable state and
   * schedule a fresh run when work is still pending.
   */
  async function reconcileMemberWake(teamId: string, memberId: string, waitingForReply = false): Promise<void> {
    try {
      const member = await coordinator.getMember(memberId);
      if (!member || member.status === "done" || member.status === "failed" || member.status === "cancelled") return;

      const [inProgress, claimable, pendingMessages] = await Promise.all([
        coordinator.getInProgressTaskForMember(teamId, memberId),
        coordinator.getClaimableTasks(teamId),
        coordinator.countPendingMessages(teamId, memberId),
      ]);
      const hasAssignedTask = claimable.some((task) => task.assignedTo === memberId);
      if (
        !shouldWakeMemberAfterRun({
          hasInProgressTask: Boolean(inProgress),
          hasClaimableTask: hasAssignedTask,
          pendingMessages,
          waitingForReply,
        })
      )
        return;

      const reasons = [
        ...(hasAssignedTask ? ["an assigned task is ready"] : []),
        ...(inProgress ? ["the logical task is active"] : []),
        ...(pendingMessages > 0 ? [`${pendingMessages} unread team message${pendingMessages === 1 ? "" : "s"}`] : []),
      ];
      await service.wakeMember(teamId, memberId, `Post-run reconciliation: ${reasons.join(" and ")}.`);
    } catch (error) {
      log.error("team.member.post_run_reconcile_failed", {
        teamId,
        memberId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // ── Public API (implements TeamExecutionCallback) ──

  const service: TeamExecutionCallback & {
    getActiveTeamCount(): number;
    getActiveMemberCount(teamId: string): number;
  } = {
    async launchMember(
      teamId: string,
      member: TeamMember,
      def: SubagentDefinition,
      initialPrompt: string,
      parentContext: ToolContext,
    ): Promise<void> {
      const rt = buildLaunchRuntime(teamId, member, def, parentContext);
      // Fire-and-forget — stream runs concurrently
      void runMemberStream(teamId, member, initialPrompt, "spawn", undefined, rt).finally(() =>
        reconcileMemberWake(teamId, member.id, rt.memberContext.team?.waitingForReply),
      );
    },

    async wakeMember(teamId: string, memberId: string, wakeReason: string, options?: WakeMemberOptions): Promise<void> {
      const member = await coordinator.getMember(memberId);
      if (!member) {
        log.warn("team.member.wake.member_not_found", { teamId, memberId });
        return;
      }
      if (member.status === "done" || member.status === "failed" || member.status === "cancelled") {
        log.debug("team.member.wake.skip_terminal", { teamId, memberId, status: member.status });
        return;
      }
      if (activeStreams.get(teamId)?.has(memberId)) {
        // Either a real stream is running OR a concurrent wake has already
        // claimed the slot (placeholder set just below). Either way, the
        // mailbox / event will be observed on the next prepareStep — no new
        // stream needed.
        log.debug("team.member.wake.already_running", { teamId, memberId });
        return;
      }
      if (!buildWakeRuntime) {
        // Wake support not wired (e.g. desktop). The event still updated DB;
        // member just won't auto-respawn until the next manual trigger.
        log.warn("team.member.wake.no_factory", { teamId, memberId });
        return;
      }

      // 跨节点 acquire —— 把进程内 activeStreams 的"只起一份"保证扩展到所有
      // 共享 bus 的节点。否则一个 Redis pub/sub wake 事件会被每个节点收到，
      // 每个节点看到自己的 activeStreams 是空的就都起一份流 —— 同一 member 多
      // 节点并发跑。锁 key 走全局唯一的 memberId (UUID)。acquire 失败说明别的
      // 节点已经拿到，silent skip；那边节点会在自己的 prepareStep 里看到 mailbox。
      const lockHandle = await wakeLocker.acquire(`member:${memberId}`);
      if (!lockHandle) {
        log.debug("team.member.wake.lock_held_elsewhere", { teamId, memberId });
        return;
      }

      // Reserve the activeStreams slot SYNCHRONOUSLY before any await so a
      // concurrent wake (same member, near-simultaneous events) short-circuits
      // at the `already_running` check above. Without this, both wakes would
      // pass the check, both would await buildWakeRuntime (~hundreds of ms
      // for sandbox.ensureReady), and both would call runMemberStream — two
      // parallel team_member_message rows, double billing, racing complete().
      //
      // The placeholder is a real AbortController so stopMember can still
      // abort us during the buildWakeRuntime window. runMemberStream
      // overwrites the map entry with its own controller on entry; the
      // placeholder's abort signal is dropped — acceptable because the
      // window is short and a mid-buildWakeRuntime abort just causes that
      // build to finish and then the stream to immediately observe terminal
      // state on first prepareStep.
      const placeholderController = new AbortController();
      getTeamStreams(teamId).set(memberId, placeholderController);

      let wakeRt: MemberWakeRuntime | null;
      try {
        // A completed wait is durable in the existing run history. Do not turn
        // server recovery (or an unrelated event) into an unsolicited new run.
        if (options?.mode !== "revise") {
          const [runs, pendingMessages] = await Promise.all([
            coordinator.listMemberMessages(memberId, 1),
            coordinator.countPendingMessages(teamId, memberId),
          ]);
          if (runs[0]?.runStatus === "completed" && runs[0].finishReason === "waiting" && pendingMessages === 0) {
            const streams = activeStreams.get(teamId);
            streams?.delete(memberId);
            if (streams?.size === 0) activeStreams.delete(teamId);
            await lockHandle.release();
            // Mail arriving while the lock was held may have lost its wake.
            // Recheck after release; later arrivals can acquire the lock normally.
            if ((await coordinator.countPendingMessages(teamId, memberId)) > 0) {
              await service.wakeMember(teamId, memberId, "A reply arrived during wait recovery");
            }
            return;
          }
        }
        wakeRt = await buildWakeRuntime(teamId, member);
      } catch (err) {
        // Roll back the reservation so a future wake can try again.
        activeStreams.get(teamId)?.delete(memberId);
        await lockHandle.release();
        log.error("team.member.wake.runtime_build_failed", {
          teamId,
          memberId,
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }

      if (!wakeRt) {
        activeStreams.get(teamId)?.delete(memberId);
        await lockHandle.release();
        // Factory returned null — typically because the team's host
        // conversation has been deleted or its owner is gone. Treat as a
        // non-fatal skip; the team will fail open on dissolve eventually.
        log.warn("team.member.wake.runtime_unavailable", { teamId, memberId });
        return;
      }

      const spawnToolCallId = `team-${teamId}`;
      const rt: MemberRuntimeDeps = {
        memberContext: wakeRt.memberContext,
        def: wakeRt.def,
        spawnToolCallId,
      };

      // The placeholder prompt satisfies AI SDK's non-empty messages
      // requirement. The actual context for this turn flows through
      // prepareStep — mailbox + claimable tasks + open tasks injected as
      // a reminder on the first step.
      const initialPrompt = `You have been woken by a team event: ${wakeReason}\n\nCheck your reminders for context and decide your next action.`;

      // heartbeat 在 stream 运行期间持续续约 TTL。runMemberStream 的 promise
      // 落定（成功或失败）时释放 —— 让后续 wake（无论同节点还是别的节点）能立刻
      // 接手，不必等 TTL 自然过期。
      const stopHeartbeat = lockHandle.startHeartbeat();

      log.info("team.member.wake.spawning", { teamId, memberId, name: member.name });
      void runMemberStream(teamId, member, initialPrompt, "wake", wakeReason, rt, options).finally(async () => {
        stopHeartbeat();
        await lockHandle.release();
        await reconcileMemberWake(teamId, memberId, rt.memberContext.team?.waitingForReply);
      });
    },

    async stopMember(teamId: string, memberId: string): Promise<void> {
      const controller = activeStreams.get(teamId)?.get(memberId);
      if (!controller) return;
      log.info("team.member.stopping", { teamId, memberId });
      controller.abort();
      // Brief grace so the runMemberStream finally block (reconcile + finalize)
      // can land before the caller moves on.
      await new Promise((resolve) => setTimeout(resolve, 50));
    },

    async stopAllMembers(teamId: string): Promise<void> {
      const streams = activeStreams.get(teamId);
      if (!streams) return;

      for (const [memberId, controller] of streams) {
        log.info("team.member.stopping", { teamId, memberId });
        controller.abort();
      }

      // Wait briefly for cleanup
      await new Promise((resolve) => setTimeout(resolve, 100));
    },

    async teardownTeam(teamId: string): Promise<void> {
      // Stop streams first so their reconcile can't race the dissolve's own
      // per-member reconciliation (both are idempotent, but ordering keeps the
      // logs / status transitions clean). Matches the sequence the team_dissolve
      // tool and team_create cleanup used inline before this was extracted.
      await service.stopAllMembers(teamId);
      await coordinator.dissolveTeam(teamId);
    },

    getActiveTeamCount(): number {
      return activeStreams.size;
    },

    getActiveMemberCount(teamId: string): number {
      return activeStreams.get(teamId)?.size ?? 0;
    },
  };

  return service;
}
