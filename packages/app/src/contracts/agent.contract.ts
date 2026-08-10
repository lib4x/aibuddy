import type { Agent, AgentDetail } from "@aibuddy/common";

export interface AgentClient {
  listAgents(): Promise<Agent[]>;
  listAllAgents(): Promise<Agent[]>;
  getAgent(idOrSlug: string): Promise<AgentDetail>;
  createAgent(data: {
    slug: string;
    name: string;
    description?: string;
    avatar?: string;
    category?: string;
    modelId?: string;
    instructions?: string;
    tools?: string[];
    config?: Record<string, unknown>;
  }): Promise<AgentDetail>;
  updateAgent(
    idOrSlug: string,
    data: {
      name?: string;
      description?: string | null;
      avatar?: string | null;
      category?: string | null;
      modelId?: string | null;
      instructions?: string | null;
      tools?: string[] | null;
      config?: Record<string, unknown> | null;
      isActive?: boolean;
    },
  ): Promise<AgentDetail>;
  deleteAgent(idOrSlug: string): Promise<void>;
}
