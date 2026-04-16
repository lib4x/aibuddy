/**
 * Team Wiring — registers Agent Team services in the backend team-registry and
 * marks the Lead context as team-enabled.
 *
 * Called from task-orchestrator's execute() phase. The first call per process
 * builds and registers the services; subsequent calls are no-ops on the registry
 * side. If team tools are not in the agent's toolKeys, the entire call short-circuits.
 */

import { TOOL_NAME_TEAM } from "@zapvol/common/ai/constants";
import {
  createTeamCoordinator,
  createTeamExecutionService,
  teamServicesRegistry,
  type ZapvolContext,
} from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { createTeamRepository } from "@/repositories/team-repository-pg";

const log = createLogger("team-wiring");

/**
 * Lazily build and register team services (singleton per server process).
 * Coordinator and execution service are stateless wrappers around the DB repo,
 * so a single instance is safe for concurrent use. The registry is the single
 * source of truth for "has this been built" — no local cache.
 */
function ensureRegistered(db: Database): void {
  if (teamServicesRegistry.has()) return;
  const repo = createTeamRepository(db);
  const coordinator = createTeamCoordinator(repo, log);
  const execution = createTeamExecutionService(coordinator, log);
  teamServicesRegistry.register({ coordinator, execution });
  log.info("team.services.initialized");
}

/**
 * Enable team feature for this agent run: register process-wide services
 * (idempotent) and mark the Lead context with `team = {}`.
 *
 * Called from task-orchestrator's execute() phase, after subagentDefs and
 * agentConfig are resolved. Does nothing if "team" is not in toolKeys.
 *
 * Member contexts (spawned from team-execution.ts) set their own
 * `ctx.team = { memberId, teamId }` directly — they don't need to call this.
 *
 * @param context - The Lead ZapvolContext to mark
 * @param toolKeys - The resolved tool config keys for this agent
 * @param db - Database instance for building team repository on first call
 */
export function setupTeamForLead(context: ZapvolContext, toolKeys: readonly string[], db: Database): void {
  if (!toolKeys.includes(TOOL_NAME_TEAM)) return;

  ensureRegistered(db);
  context.team = {};

  log.info("team.enabled", { taskId: context.taskId });
}
