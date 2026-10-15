import type { Agent, AgentDetail } from "@aibuddy/common";

export interface AgentRepository {
  /** Catalogue view for `viewerId`: system experts (owner null) + the viewer's own. */
  list(viewerId: string): Promise<Agent[]>;
  listDetails(): Promise<AgentDetail[]>;
  listAll(): Promise<Agent[]>;
  get(idOrSlug: string): Promise<AgentDetail | null>;
  findBySlug(slug: string): Promise<Agent | null>;
  create(data: {
    isActive?: boolean;
    slug: string;
    name: string;
    persona?: string | null;
    description?: string | null;
    avatar?: string | null;
    highlights?: string[] | null;
    category?: string | null;
    modelId?: string | null;
    instructions?: string | null;
    tools?: string[] | null;
    config?: Record<string, unknown> | null;
    /** null = system expert (admin-curated); a userId = personal expert. */
    ownerId?: string | null;
  }): Promise<AgentDetail>;
  update(id: string, data: Record<string, unknown>): Promise<AgentDetail>;
  /** True when the agent is referenced by any team (chat_member) — "in use". */
  isInUse(id: string): Promise<boolean>;
  remove(id: string): Promise<void>;
}
