import type { AgentTeam, AgentTeamMember } from "@aibuddy/common";

export interface AgentTeamRepository {
  /** Catalogue for `viewerId`: system teams (owner null) + the viewer's own. */
  list(viewerId: string): Promise<AgentTeam[]>;
  /** By id or slug; null on miss. Returns the raw member slots (`agentSlug` +
   *  `roleLabel`) — the service resolves them against the Agent catalogue. */
  get(idOrSlug: string): Promise<(AgentTeam & { members: AgentTeamMember[] }) | null>;
  findBySlug(slug: string): Promise<AgentTeam | null>;
  create(data: {
    slug: string;
    name: string;
    description?: string | null;
    avatar?: string | null;
    category?: string | null;
    highlights?: string[] | null;
    examplePrompts?: string[] | null;
    leadAgentSlug?: string | null;
    members?: AgentTeamMember[] | null;
    /** null = system team (admin-curated); a userId = personal team. */
    ownerId?: string | null;
  }): Promise<AgentTeam>;
  update(id: string, data: Record<string, unknown>): Promise<AgentTeam>;
  remove(id: string): Promise<void>;
}
