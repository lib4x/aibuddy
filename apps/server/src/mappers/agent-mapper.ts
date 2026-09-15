import type { Agent, AgentConfig, AgentDetail } from "@aibuddy/common";

import type { agent } from "@/db/schemas";

type AgentRow = typeof agent.$inferSelect;

/**
 * `agent.tools` is jsonb with three stored shapes (see agent-config-service):
 * `null` (inherit all), `"*"` (wildcard string, db-seed convention), or `string[]`
 * (explicit subset). Normalize to the API contract `string[] | null` so clients
 * never receive a bare string — the wildcard becomes `["*"]`, which the catalogue
 * already understands.
 */
export function toToolKeys(raw: unknown): string[] | null {
  if (Array.isArray(raw)) return raw as string[];
  if (raw === "*") return ["*"];
  return null;
}

/** `agent.highlights` jsonb → the API contract `string[]` (never null on the wire). */
export function toHighlights(raw: unknown): string[] {
  return Array.isArray(raw) ? (raw as string[]) : [];
}

export function toAgent(row: AgentRow, teamCount = 0): Agent {
  const config = row.config as AgentConfig | null;
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    persona: row.persona,
    description: row.description,
    avatar: row.avatar,
    highlights: toHighlights(row.highlights),
    category: row.category,
    tools: toToolKeys(row.tools),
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
