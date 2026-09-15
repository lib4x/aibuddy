import type { AgentTeam, AgentTeamDetail } from "@aibuddy/common";

/** A team member slot in a write payload — references a catalogue Agent by slug. */
export interface AgentTeamMemberInput {
  agentSlug: string;
  roleLabel?: string | null;
}

export interface AgentTeamClient {
  listAgentTeams(): Promise<AgentTeam[]>;
  getAgentTeam(idOrSlug: string): Promise<AgentTeamDetail>;
  createAgentTeam(data: {
    slug: string;
    name: string;
    description?: string;
    avatar?: string;
    category?: string;
    highlights?: string[];
    examplePrompts?: string[];
    leadAgentSlug?: string;
    members?: AgentTeamMemberInput[];
  }): Promise<AgentTeam>;
  updateAgentTeam(
    idOrSlug: string,
    data: {
      name?: string;
      description?: string | null;
      avatar?: string | null;
      category?: string | null;
      highlights?: string[] | null;
      examplePrompts?: string[] | null;
      leadAgentSlug?: string | null;
      members?: AgentTeamMemberInput[] | null;
      isActive?: boolean;
    },
  ): Promise<AgentTeam>;
  deleteAgentTeam(idOrSlug: string): Promise<void>;
}
