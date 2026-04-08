import type { Agent, AgentConfig, AgentDetail } from "@zapvol/common";

import type { agent } from "@/db/schemas";

type AgentRow = typeof agent.$inferSelect;

export function toAgent(row: AgentRow): Agent {
  const config = row.config as AgentConfig | null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    avatar: row.avatar,
    emoji: config?.emoji ?? null,
    modelId: row.modelId,
    isBuiltin: row.isBuiltin,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

export function toAgentDetail(row: AgentRow): AgentDetail {
  return {
    ...toAgent(row),
    instructions: row.instructions,
    tools: row.tools as string[] | null,
    config: row.config as AgentConfig | null,
    activePromptId: row.activePromptId ?? null,
    updatedAt: row.updatedAt.toISOString(),
  };
}
