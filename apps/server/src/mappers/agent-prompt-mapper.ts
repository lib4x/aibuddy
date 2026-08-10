import type { AgentPrompt, AgentPromptStatus } from "@aibuddy/common";

import type { agentPrompt } from "@/db/schemas";

type AgentPromptRow = typeof agentPrompt.$inferSelect;

export function toAgentPrompt(row: AgentPromptRow): AgentPrompt {
  return {
    id: row.id,
    agentId: row.agentId,
    version: row.version,
    content: row.content,
    contentZh: row.contentZh,
    score: row.score,
    status: row.status as AgentPromptStatus,
    note: row.note,
    createdBy: row.createdBy,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
