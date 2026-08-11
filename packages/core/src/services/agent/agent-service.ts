import type { Agent, AgentDetail } from "@aibuddy/common";

import { AppError } from "../../app-error";
import { getLogger } from "../../logger";
import type { AgentRepository } from "../../repositories/agent-repository";

const log = getLogger("agent-service");

export interface AgentService {
  list(): Promise<Agent[]>;
  listDetails(): Promise<AgentDetail[]>;
  listAll(): Promise<Agent[]>;
  /** Fetch by id or slug; throws NOT_FOUND on miss. */
  get(idOrSlug: string): Promise<AgentDetail>;
  create(data: {
    slug: string;
    name: string;
    description?: string;
    avatar?: string;
    modelId?: string;
    instructions?: string;
    tools?: string[];
    config?: Record<string, unknown>;
  }): Promise<AgentDetail>;
  update(
    idOrSlug: string,
    data: {
      name?: string;
      description?: string | null;
      avatar?: string | null;
      modelId?: string | null;
      instructions?: string | null;
      tools?: string[] | null;
      config?: Record<string, unknown> | null;
      isActive?: boolean;
    },
  ): Promise<AgentDetail>;
  remove(idOrSlug: string): Promise<void>;
}

export function createAgentService(repo: AgentRepository): AgentService {
  async function get(idOrSlug: string): Promise<AgentDetail> {
    const row = await repo.get(idOrSlug);
    if (!row) throw AppError.notFound("Agent not found");
    return row;
  }

  return {
    async list(): Promise<Agent[]> {
      return repo.list();
    },

    async listDetails(): Promise<AgentDetail[]> {
      return repo.listDetails();
    },

    async listAll(): Promise<Agent[]> {
      return repo.listAll();
    },

    get,

    async create(data: {
      slug: string;
      name: string;
      description?: string;
      avatar?: string;
      modelId?: string;
      instructions?: string;
      tools?: string[];
      config?: Record<string, unknown>;
    }): Promise<AgentDetail> {
      const existing = await repo.findBySlug(data.slug);
      if (existing) throw AppError.conflict(`Agent with slug "${data.slug}" already exists`);

      const result = await repo.create({
        slug: data.slug,
        name: data.name,
        description: data.description ?? null,
        avatar: data.avatar ?? null,
        modelId: data.modelId ?? null,
        instructions: data.instructions ?? null,
        tools: data.tools ?? null,
        config: data.config ?? null,
      });
      log.info("agent.created", { agentId: result.id, slug: data.slug });
      return result;
    },

    async update(
      idOrSlug: string,
      data: {
        name?: string;
        description?: string | null;
        avatar?: string | null;
        modelId?: string | null;
        instructions?: string | null;
        tools?: string[] | null;
        config?: Record<string, unknown> | null;
        isActive?: boolean;
      },
    ): Promise<AgentDetail> {
      const current = await get(idOrSlug);
      const result = await repo.update(current.id, data);
      log.info("agent.updated", { agentId: current.id });
      return result;
    },

    async remove(idOrSlug: string): Promise<void> {
      const current = await get(idOrSlug);
      if (current.isBuiltin) {
        throw AppError.forbidden("Cannot delete built-in agents");
      }
      await repo.remove(current.id);
      log.info("agent.removed", { agentId: current.id, slug: current.slug });
    },
  };
}
