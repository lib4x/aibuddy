import type { Agent, AgentDetail } from "@aibuddy/common";

export interface AgentClient {
  listAgents(): Promise<Agent[]>;
  listAllAgents(): Promise<Agent[]>;
  getAgent(idOrSlug: string): Promise<AgentDetail>;
  createAgent(data: {
    isActive?: boolean;
    slug: string;
    name: string;
    persona?: string;
    description?: string;
    avatar?: string;
    highlights?: string[];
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
      persona?: string | null;
      description?: string | null;
      avatar?: string | null;
      highlights?: string[] | null;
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
