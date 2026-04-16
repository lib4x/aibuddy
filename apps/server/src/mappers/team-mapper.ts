/**
 * Team mappers — PG row ↔ API type transforms.
 */

import type { Team, TeamMember, TeamMessage, TeamTask, TeamTaskResult } from "@zapvol/common";

import type { team, teamMember, teamMessage, teamTask } from "@/db/schemas";

type TeamRow = typeof team.$inferSelect;
type TeamMemberRow = typeof teamMember.$inferSelect;
type TeamTaskRow = typeof teamTask.$inferSelect;
type TeamMessageRow = typeof teamMessage.$inferSelect;

export function toTeam(row: TeamRow): Team {
  return {
    id: row.id,
    taskId: row.taskId,
    name: row.name,
    status: row.status as Team["status"],
    createdAt: row.createdAt.getTime(),
    completedAt: row.completedAt?.getTime(),
  };
}

export function toTeamMember(row: TeamMemberRow): TeamMember {
  return {
    id: row.id,
    teamId: row.teamId,
    name: row.name,
    agentType: row.agentType,
    role: row.role as TeamMember["role"],
    status: row.status as TeamMember["status"],
    modelId: row.modelId,
    streamId: row.streamId ?? undefined,
    createdAt: row.createdAt.getTime(),
  };
}

export function toTeamTask(row: TeamTaskRow): TeamTask {
  return {
    id: row.id,
    teamId: row.teamId,
    title: row.title,
    description: row.description,
    status: row.status as TeamTask["status"],
    assignedTo: row.assignedTo ?? undefined,
    dependencies: Array.isArray(row.dependencies) ? (row.dependencies as string[]) : [],
    result: row.result && typeof row.result === "object" ? (row.result as TeamTaskResult) : undefined,
    createdAt: row.createdAt.getTime(),
    claimedAt: row.claimedAt?.getTime(),
    completedAt: row.completedAt?.getTime(),
  };
}

export function toTeamMessage(row: TeamMessageRow): TeamMessage {
  return {
    id: row.id,
    teamId: row.teamId,
    from: row.fromMemberId,
    to: row.toMemberId,
    content: row.content,
    createdAt: row.createdAt.getTime(),
    readAt: row.readAt?.getTime(),
  };
}
