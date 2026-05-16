import type { Agent, AgentDetail } from "@zapvol/common";

import { AppError } from "../../app-error";
import type { Logger } from "../../logger";
import { noopLogger } from "../../logger";
import type { AgentRepository } from "../../repositories/agent-repository";

export function createAgentService(repo: AgentRepository, log: Logger = noopLogger) {
  async function resolve(idOrSlug: string): Promise<AgentDetail> {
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

    async get(idOrSlug: string): Promise<AgentDetail> {
      return resolve(idOrSlug);
    },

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
      const current = await resolve(idOrSlug);
      const result = await repo.update(current.id, data);
      log.info("agent.updated", { agentId: current.id });
      return result;
    },

    async remove(idOrSlug: string): Promise<void> {
      const current = await resolve(idOrSlug);
      if (current.isBuiltin) {
        throw AppError.forbidden("Cannot delete built-in agents");
      }
      await repo.remove(current.id);
      log.info("agent.removed", { agentId: current.id, slug: current.slug });
    },
  };
}

export type AgentServiceInstance = ReturnType<typeof createAgentService>;
