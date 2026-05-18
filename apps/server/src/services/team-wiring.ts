/**
 * Team Wiring — registers Agent Team services in the backend team-registry,
 * marks the Lead context as team-enabled, and wires the server-side
 * MemberWakeRuntimeFactory that lets team-execution re-spawn a member
 * stream when the parent (Lead) stream is gone.
 *
 * Why so much here:
 *   The wake runtime factory needs everything chat-execution uses for
 *   resolving an agent — sandbox + subagent-def resolution + kanban — but
 *   we don't want backend/ to depend on PG repos / chat conversation
 *   tables directly. The server is the right home: it has the db handle
 *   and knows how to assemble all the per-call services.
 */

import { eq } from "drizzle-orm";

import type { TeamMember } from "@zapvol/common";
import { TOOL_NAME_TEAM } from "@zapvol/common/ai/constants";
import {
  buildMemberContext,
  createAgentConfigService,
  createAgentService,
  createApiKeyService,
  createCreditService,
  createInMemoryTeamEventBus,
  createKanbanService,
  createMcpService,
  createModelService,
  createPlaintextKeyEncryption,
  createTeamCoordinator,
  createTeamExecutionService,
  NodeSandbox,
  teamServicesRegistry,
  type AgentConfigService,
  type CreditService,
  type KanbanService,
  type MemberWakeRuntime,
  type TeamCoordinator,
  type ZapvolContext,
} from "@zapvol/backend";

import { injectCredentials } from "@/lib/inject-credentials";
import { createLogger } from "@/lib/logger";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { db as dbInstance } from "@/db";
import { chatConversation } from "@/db/schemas";
import { createServerMcpToolProvider } from "@/infra/server-mcp-tool-provider";
import { createServerOAuthTokenRefresher } from "@/infra/server-oauth-refresher";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createApiKeyRepository } from "@/repositories/api-key-repository";
import { createCreditRepository } from "@/repositories/credit-repository";
import { createKanbanRepository } from "@/repositories/kanban-repository";
import { createMcpRepository } from "@/repositories/mcp-repository";
import { createModelRepository } from "@/repositories/model-repository";
import { createTeamRepository } from "@/repositories/team-repository";

const log = createLogger("team-wiring");

/**
 * Build a MemberWakeRuntime — everything team-execution needs to re-spawn a
 * member stream without a parent ZapvolContext. Called when team-wake-bridge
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
  kanbanService: KanbanService;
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
    const rootSandbox = new NodeSandbox(taskId);
    await rootSandbox.ensureReady();
    const memberContext = buildMemberContext({
      rootSandbox,
      teamId,
      member,
      taskId,
      userId,
      kanbanService: deps.kanbanService,
    });

    return { memberContext, def };
  };
}

function ensureRegistered(db: Database): void {
  if (teamServicesRegistry.has()) return;

  const repo = createTeamRepository(db);
  const bus = createInMemoryTeamEventBus();
  const coordinator = createTeamCoordinator(repo, bus, log);
  const creditService = createCreditService(createCreditRepository(db), log);

  // Shared services for wake runtime — built once per process. Each is
  // stateless w.r.t. the per-call user/conversation; per-call params are
  // passed to methods directly.
  const apiKeyService = createApiKeyService(createApiKeyRepository(db), createPlaintextKeyEncryption());
  const modelService = createModelService(createModelRepository(db), apiKeyService, log);
  const mcpService = createMcpService(
    createMcpRepository(db),
    createServerOAuthTokenRefresher(),
    injectCredentials,
    log,
  );
  const agentService = createAgentService(createAgentRepository(db), log);
  const agentConfigService = createAgentConfigService(
    modelService,
    agentService,
    createServerMcpToolProvider(mcpService),
    log,
  );
  const kanbanService = createKanbanService(createKanbanRepository(db), log);

  const buildWakeRuntime = buildWakeRuntimeFactory({
    db,
    coordinator,
    creditService,
    agentConfigService,
    kanbanService,
  });

  const execution = createTeamExecutionService({
    coordinator,
    creditService,
    log,
    buildWakeRuntime,
    broadcastMemberPart: ({ convId, teamId, memberId, parts }) => {
      wsHub.broadcast(convId, { type: "team:member-part", teamId, memberId, parts });
    },
  });
  teamServicesRegistry.register({ coordinator, execution, bus, log });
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
 * (idempotent) and mark the Lead context with team identity.
 *
 * Called from chat-execution-service after subagentDefs and agentConfig
 * are resolved. Does nothing if "team" is not in toolKeys.
 *
 * The optional `leadAgentId` is recorded on the Lead context so team_create
 * can persist it into the team row — enabling the team-wake-bridge to know
 * which agent in the conversation to wake when a team event fires.
 *
 * Member contexts (spawned from team/team-execution.ts) set their own
 * `ctx.team = { memberId, teamId }` directly — they don't call this.
 *
 * @param context - The Lead ZapvolContext to mark
 * @param toolKeys - The resolved tool config keys for this agent
 * @param db - Database instance for building team repository on first call
 * @param leadAgentId - The agent ID of the Lead in its host conversation
 */
export function setupTeamForLead(
  context: ZapvolContext,
  toolKeys: readonly string[],
  db: Database,
  leadAgentId?: string,
): void {
  if (!toolKeys.includes(TOOL_NAME_TEAM)) return;

  ensureRegistered(db);
  context.team = { leadAgentId };

  log.info("team.enabled", { taskId: context.taskId, leadAgentId });
}
