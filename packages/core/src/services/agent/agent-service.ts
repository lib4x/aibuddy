import type { Agent, AgentDetail } from "@aibuddy/common";

import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { AgentRepository } from "../../repositories/agent-repository";

const log = getLogger("agent-service");

export interface AgentService {
  /** Catalogue for `viewerId`: system experts + the viewer's own personal ones. */
  list(viewerId: string): Promise<Agent[]>;
  listDetails(): Promise<AgentDetail[]>;
  listAll(): Promise<Agent[]>;
  /** Fetch by id or slug; throws NOT_FOUND on miss. */
  get(idOrSlug: string): Promise<AgentDetail>;
  /** Create an expert. Admins create system experts (owner null, shared); everyone
   *  else creates a personal one owned by `userId`. */
  create(
    userId: string,
    isAdmin: boolean,
    data: {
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
    },
  ): Promise<AgentDetail>;
  /** Update an expert. Non-admins may only edit their own; system experts are admin-only. */
  update(
    userId: string,
    isAdmin: boolean,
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
  /** Delete an expert. Non-admins may only delete their own; built-ins are never deletable. */
  remove(userId: string, isAdmin: boolean, idOrSlug: string): Promise<void>;
  /** The expert `userId` may manage — they own it, or they're an admin (system experts have owner null, so
   *  only admins pass). Throws NOT_FOUND on miss, FORBIDDEN otherwise. Shared by every surface that edits an
   *  expert's definition (the expert itself, its prompt versions). */
  assertManageable(userId: string, isAdmin: boolean, idOrSlug: string): Promise<AgentDetail>;
}

export function createAgentService(repo: AgentRepository): AgentService {
  async function get(idOrSlug: string): Promise<AgentDetail> {
    const row = await repo.get(idOrSlug);
    if (!row) throw AppError.notFound("Agent not found");
    return row;
  }

  async function assertManageable(userId: string, isAdmin: boolean, idOrSlug: string): Promise<AgentDetail> {
    const current = await get(idOrSlug);
    if (!isAdmin && current.ownerId !== userId) {
      throw AppError.forbidden("You can only modify experts you own");
    }
    return current;
  }

  return {
    async list(viewerId: string): Promise<Agent[]> {
      return repo.list(viewerId);
    },

    async listDetails(): Promise<AgentDetail[]> {
      return repo.listDetails();
    },

    async listAll(): Promise<Agent[]> {
      return repo.listAll();
    },

    get,
    assertManageable,

    async create(
      userId: string,
      isAdmin: boolean,
      data: {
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
      },
    ): Promise<AgentDetail> {
      const existing = await repo.findBySlug(data.slug);
      if (existing) throw AppError.conflict(`Agent with slug "${data.slug}" already exists`);

      // Admins curate the shared catalogue (owner null); everyone else owns what they make.
      const ownerId = isAdmin ? null : userId;
      const result = await repo.create({
        isActive: data.isActive ?? true,
        slug: data.slug,
        name: data.name,
        persona: data.persona ?? null,
        description: data.description ?? null,
        avatar: data.avatar ?? null,
        highlights: data.highlights ?? null,
        category: data.category ?? null,
        modelId: data.modelId ?? null,
        instructions: data.instructions ?? null,
        tools: data.tools ?? null,
        config: data.config ?? null,
        ownerId,
      });
      log.info("agent.created", { agentId: result.id, slug: data.slug, ownerId });
      return result;
    },

    async update(
      userId: string,
      isAdmin: boolean,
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
    ): Promise<AgentDetail> {
      const current = await assertManageable(userId, isAdmin, idOrSlug);
      const result = await repo.update(current.id, data);
      log.info("agent.updated", { agentId: current.id });
      return result;
    },

    async remove(userId: string, isAdmin: boolean, idOrSlug: string): Promise<void> {
      const current = await assertManageable(userId, isAdmin, idOrSlug);
      if (current.isBuiltin) {
        throw AppError.forbidden("Cannot delete built-in agents");
      }
      // An expert that a team relies on must not vanish under it — disable it instead.
      if (await repo.isInUse(current.id)) {
        throw AppError.conflict("Expert is in use by a team — disable it instead of deleting");
      }
      await repo.remove(current.id);
      log.info("agent.removed", { agentId: current.id, slug: current.slug });
    },
  };
}
