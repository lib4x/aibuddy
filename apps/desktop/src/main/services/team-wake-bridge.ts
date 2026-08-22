/**
 * Desktop team wake bridge — the single-process host binding for core's team
 * wake router. All routing (event → coordinator/member wakes + state payloads)
 * lives in core's `installTeamWakeRouter`; this only injects the desktop pieces:
 *   - host lookup: the IN-MEMORY coordinator (no `team` table on desktop) →
 *     chat_conversation over SQLite for the owner.
 *   - coordinator wake: the desktop chat orchestrator's `wake()`.
 *   - state broadcast: the loopback ws-hub.
 *
 * Installed once at startup, AFTER team services are registered.
 */

import { eq } from "drizzle-orm";

import {
  installTeamWakeRouter,
  teamServicesRegistry,
  type TeamCoordinator,
  type TeamHostContext,
} from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { chatConversation } from "../db/schemas";
import type { DesktopChatOrchestrator } from "../handlers/chat-orchestrator";
import type { DesktopWsHub } from "../ws-hub";

export interface DesktopTeamWakeBridgeDeps {
  db: DesktopDatabase;
  chatOrchestrator: DesktopChatOrchestrator;
  wsHub: DesktopWsHub;
}

export function installDesktopTeamWakeBridge(deps: DesktopTeamWakeBridgeDeps): () => void {
  const { coordinator } = teamServicesRegistry.get();
  return installTeamWakeRouter({
    loadHostContext: (teamId) => loadTeamChatContext(deps.db, coordinator, teamId),
    wakeCoordinator: (userId, convId, coordinatorAgentId, reminder) =>
      deps.chatOrchestrator.wake(userId, convId, coordinatorAgentId, reminder),
    broadcastState: (convId, payload) => deps.wsHub.broadcast(convId, payload),
  });
}

/**
 * Resolve a team's chat host. Reads the in-memory coordinator for the team, then
 * the SQLite conversation for its owner. `null` ⇒ team gone / host not a chat.
 */
async function loadTeamChatContext(
  db: DesktopDatabase,
  coordinator: TeamCoordinator,
  teamId: string,
): Promise<TeamHostContext | null> {
  const team = await coordinator.getTeam(teamId);
  if (!team) return null;
  const convRow = db
    .select({ id: chatConversation.id, createdBy: chatConversation.createdBy })
    .from(chatConversation)
    .where(eq(chatConversation.id, team.taskId))
    .get();
  if (!convRow) return null;
  return {
    convId: convRow.id,
    createdBy: convRow.createdBy ?? null,
    coordinatorAgentId: team.coordinatorAgentId ?? null,
    teamName: team.name,
  };
}
