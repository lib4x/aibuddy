import type { AgentTeam, AgentTeamMember } from "@aibuddy/common";

import type { agentTeam } from "@/db/schemas";

type AgentTeamRow = typeof agentTeam.$inferSelect;

function toStringArray(raw: unknown): string[] {
  return Array.isArray(raw) ? (raw as string[]) : [];
}

function toMembers(raw: unknown): AgentTeamMember[] {
  return Array.isArray(raw) ? (raw as AgentTeamMember[]) : [];
}

export function toAgentTeam(row: AgentTeamRow): AgentTeam {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    avatar: row.avatar,
    category: row.category,
    highlights: toStringArray(row.highlights),
    examplePrompts: toStringArray(row.examplePrompts),
    leadAgentSlug: row.leadAgentSlug,
    memberCount: toMembers(row.members).length,
    ownerId: row.ownerId,
    isBuiltin: row.isBuiltin,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Summary + the raw member slots — the service resolves slots to agents. */
export function toAgentTeamWithMembers(row: AgentTeamRow): AgentTeam & { members: AgentTeamMember[] } {
  return { ...toAgentTeam(row), members: toMembers(row.members) };
}
