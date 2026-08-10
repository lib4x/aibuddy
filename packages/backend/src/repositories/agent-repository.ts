import type { Agent, AgentDetail } from "@aibuddy/common";

export interface AgentRepository {
  list(): Promise<Agent[]>;
  listDetails(): Promise<AgentDetail[]>;
  listAll(): Promise<Agent[]>;
  get(idOrSlug: string): Promise<AgentDetail | null>;
  findBySlug(slug: string): Promise<Agent | null>;
  create(data: {
    slug: string;
    name: string;
    description?: string | null;
    avatar?: string | null;
    category?: string | null;
    modelId?: string | null;
    instructions?: string | null;
    tools?: string[] | null;
    config?: Record<string, unknown> | null;
  }): Promise<AgentDetail>;
  update(id: string, data: Record<string, unknown>): Promise<AgentDetail>;
  remove(id: string): Promise<void>;
}
