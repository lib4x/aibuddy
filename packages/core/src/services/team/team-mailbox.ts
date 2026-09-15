import { TEAM_ROLE_COORDINATOR } from "@aibuddy/common";

import type { RuntimeContext } from "../../agent/context";
import type { TeamCoordinator } from "./team-coordinator";

/** Keep consumed messages in this run's reminder so later steps can still act on them. */
export async function injectCoordinatorMessages(context: RuntimeContext, coordinator: TeamCoordinator): Promise<void> {
  if (!context.team || context.team.memberId) return;
  const team = await coordinator.getTeamByTaskId(context.taskId);
  if (!team || team.status !== "active") return;
  if (team.coordinatorAgentId && context.team.coordinatorAgentId !== team.coordinatorAgentId) return;
  const members = await coordinator.listMembers(team.id);
  const lead = members.find((member) => member.role === TEAM_ROLE_COORDINATOR);
  if (!lead) return;
  const messages = await coordinator.consumeMessages(team.id, lead.id);
  for (const message of messages) {
    const sender = members.find((member) => member.id === message.from)?.name ?? "Team member";
    context.setReminder(`team-message:${message.id}`, `## Incoming Team Messages\nFrom ${sender}:\n${message.content}`);
  }
}
