import type { Agent, AgentConfig, AgentDetail } from "@aibuddy/common";

import type { agent } from "@/db/schemas";

type AgentRow = typeof agent.$inferSelect;

export function toAgent(row: AgentRow, teamCount = 0): Agent {
  const config = row.config as AgentConfig | null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    avatar: row.avatar,
    category: row.category,
    tools: row.tools as string[] | null,
    skillCount: config?.skills?.length ?? 0,
    mcpCount: config?.mcpServerIds?.length ?? 0,
    teamCount,
    modelId: row.modelId,
    ownerId: row.ownerId,
    isBuiltin: row.isBuiltin,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toAgentDetail(row: AgentRow): AgentDetail {
  return {
    ...toAgent(row),
    instructions: row.instructions,
    config: row.config as AgentConfig | null,
    activePromptId: row.activePromptId ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
