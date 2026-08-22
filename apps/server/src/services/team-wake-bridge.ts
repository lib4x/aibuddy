/**
 * Team Wake Bridge — the SERVER host binding for core's team wake router.
 *
 * All routing (computeWakePlan → coordinator / member wakes, reminder + state-payload
 * construction) lives in core's `installTeamWakeRouter`. This file only injects the
 * three server-specific pieces: PG lookup of a team's chat host, the coordinator wake
 * (`chatExecution.wake`), and the WS state broadcast (`wsHub`).
 *
 * Installed once at server startup.
 */

import { eq } from "drizzle-orm";

import { installTeamWakeRouter, type TeamHostContext } from "@aibuddy/core";

import { createLogger } from "@/lib/logger";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { chatConversation, team } from "@/db/schemas";
import type { ChatOrchestrator } from "@/services/chat-orchestrator";
import { ensureTeamServicesRegistered } from "@/services/team-wiring";

const log = createLogger("team-wake-bridge");

export interface TeamWakeBridgeDeps {
  db: Database;
  chatExecution: ChatOrchestrator;
}

export function installTeamWakeBridge(deps: TeamWakeBridgeDeps): () => void {
  ensureTeamServicesRegistered(deps.db);
  return installTeamWakeRouter({
    loadHostContext: (teamId) => loadTeamChatContext(deps.db, teamId),
    wakeCoordinator: (userId, convId, coordinatorAgentId, reminder) =>
      deps.chatExecution.wake(userId, convId, coordinatorAgentId, reminder),
    broadcastState: (convId, payload) => wsHub.broadcast(convId, payload),
  });
}

/**
 * Resolve a team's chat host (PG). `null` ⇒ the team is task-origin (its `task_id` points
 * at a task row, not a chat conversation — the wake router can't drive these) or deleted.
 * The core router caches this result (incl. the null), so the warn fires once per team.
 */
async function loadTeamChatContext(db: Database, teamId: string): Promise<TeamHostContext | null> {
  const [teamRow] = await db
    .select({ taskId: team.taskId, coordinatorAgentId: team.coordinatorAgentId, teamName: team.name })
    .from(team)
    .where(eq(team.id, teamId))
    .limit(1);
  if (!teamRow) return null;

  const [convRow] = await db
    .select({ id: chatConversation.id, createdBy: chatConversation.createdBy })
    .from(chatConversation)
    .where(eq(chatConversation.id, teamRow.taskId))
    .limit(1);
  if (!convRow) {
    log.warn("wake_bridge.no_chat_for_team", { teamId, hostId: teamRow.taskId });
    return null;
  }

  return {
    convId: convRow.id,
    createdBy: convRow.createdBy,
    coordinatorAgentId: teamRow.coordinatorAgentId,
    teamName: teamRow.teamName,
  };
}
