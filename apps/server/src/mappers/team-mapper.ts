/**
 * Team mappers — PG row ↔ API type transforms.
 */

import type {
  Team,
  TeamMember,
  TeamMemberActivationMode,
  TeamMemberMessage,
  TeamMemberMessageFinishReason,
  TeamMemberRunStatus,
  TeamMemberMessageTrigger,
  TeamMessage,
  TeamTask,
  TeamTaskDelivery,
  TeamTaskFailureCause,
  TeamTaskResult,
} from "@aibuddy/common";

import type { team, teamMember, teamMemberMessage, teamMessage, teamTask, teamTaskDelivery } from "@/db/schemas";

type TeamRow = typeof team.$inferSelect;
type TeamMemberRow = typeof teamMember.$inferSelect;
type TeamTaskRow = typeof teamTask.$inferSelect;
type TeamTaskDeliveryRow = typeof teamTaskDelivery.$inferSelect;
type TeamMessageRow = typeof teamMessage.$inferSelect;
type TeamMemberMessageRow = typeof teamMemberMessage.$inferSelect;

export function toTeam(row: TeamRow): Team {
  return {
    id: row.id,
    taskId: row.taskId,
    coordinatorAgentId: row.coordinatorAgentId ?? undefined,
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
    createdAt: row.createdAt.getTime(),
  };
}

export function toTeamTask(row: TeamTaskRow): TeamTask {
  return {
    id: row.id,
    teamId: row.teamId,
    title: row.title,
    prompt: row.prompt,
    revision: row.revision,
    revisionInstruction: row.revisionInstruction ?? undefined,
    status: row.status as TeamTask["status"],
    assignedTo: row.assignedTo ?? undefined,
    dependencies: Array.isArray(row.dependencies) ? (row.dependencies as string[]) : [],
    dependencyRevisions:
      row.dependencyRevisions && typeof row.dependencyRevisions === "object"
        ? (row.dependencyRevisions as Record<string, number>)
        : {},
    result: row.result && typeof row.result === "object" ? (row.result as TeamTaskResult) : undefined,
    failureCause: (row.failureCause as TeamTaskFailureCause | null) ?? undefined,
    failureReason: row.failureReason ?? undefined,
    failedAt: row.failedAt?.getTime(),
    createdAt: row.createdAt.getTime(),
    claimedAt: row.claimedAt?.getTime(),
    completedAt: row.completedAt?.getTime(),
  };
}

export function toTeamTaskDelivery(row: TeamTaskDeliveryRow): TeamTaskDelivery {
  return {
    id: row.id,
    taskId: row.taskId,
    revision: row.revision,
    instruction: row.instruction ?? undefined,
    dependencyRevisions:
      row.dependencyRevisions && typeof row.dependencyRevisions === "object"
        ? (row.dependencyRevisions as Record<string, number>)
        : {},
    result: row.result as TeamTaskResult,
    completedAt: row.completedAt.getTime(),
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

export function toTeamMemberMessage(row: TeamMemberMessageRow): TeamMemberMessage {
  return {
    id: row.id,
    runId: row.streamRunId ?? undefined,
    teamId: row.teamId,
    memberId: row.memberId,
    trigger: row.trigger as TeamMemberMessageTrigger,
    activationMode: (row.activationMode as TeamMemberActivationMode | null) ?? undefined,
    taskId: row.taskId ?? undefined,
    runStatus: row.runStatus as TeamMemberRunStatus,
    wakeReason: row.wakeReason ?? undefined,
    finishReason: row.finishReason as TeamMemberMessageFinishReason,
    parts: Array.isArray(row.parts) ? (row.parts as unknown[]) : [],
    stepCount: row.stepCount,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    totalTokens: row.totalTokens,
    startedAt: row.startedAt.getTime(),
    endedAt: row.endedAt?.getTime(),
    creditConsumed: row.creditConsumed,
    errorMessage: row.errorMessage ?? undefined,
  };
}
