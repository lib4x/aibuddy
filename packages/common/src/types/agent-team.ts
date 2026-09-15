/**
 * Agent team ("专家团") types — a curated, browsable team of experts.
 *
 * An AgentTeam is to a multi-expert channel what an Agent is to a single-expert
 * chat: a catalogue TEMPLATE. Its members reference catalogue {@link Agent}s by
 * slug; "summoning" a team instantiates a channel pre-populated with those
 * experts (lead = `leadAgentSlug`). Like Agent, it carries `isBuiltin` / `ownerId`
 * (system vs personal) and value-facing `highlights` — never internal makeup.
 */

import type { Agent } from "./agent";

/** A team slot — references a catalogue Agent by slug, with an in-team role. */
export interface AgentTeamMember {
  /** References a catalogue {@link Agent} by slug. */
  agentSlug: string;
  /** In-team role label shown on the member card (创意总监 / 素材改编专家 …).
   *  Distinct from the underlying agent's own name. Null = use the agent's name. */
  roleLabel: string | null;
}

/** Catalogue summary for list views (grid cards). */
export interface AgentTeam {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  avatar: string | null;
  /** Browse axis — shares the Agent category taxonomy. Null = uncategorized. */
  category: string | null;
  /** Curated value tags (like Agent.highlights) — what the team delivers. */
  highlights: string[];
  /** "团队帮你做" — example prompts shown in the detail view. */
  examplePrompts: string[];
  /** The lead ("主理人") — one of the members' `agentSlug`. Null = no explicit lead. */
  leadAgentSlug: string | null;
  memberCount: number;
  /** null = system team (admin-curated, shared); a userId = personal team. */
  ownerId: string | null;
  isBuiltin: boolean;
  isActive: boolean;
  createdAt: string;
}

/** A team member resolved against the Agent catalogue for display. */
export interface AgentTeamMemberDetail {
  agentSlug: string;
  roleLabel: string | null;
  /** Resolved catalogue agent — null if the slug no longer exists. */
  agent: Agent | null;
  /** Whether this member is the team lead ("主理人"). */
  isLead: boolean;
}

/** Full team detail with members resolved to catalogue agents. */
export interface AgentTeamDetail extends AgentTeam {
  members: AgentTeamMemberDetail[];
}
