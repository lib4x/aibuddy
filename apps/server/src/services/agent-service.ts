import { eq } from "drizzle-orm";

import type { Agent, AgentDetail } from "@zapvol/common";

import { AppError } from "@/lib/app-error";
import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { agent } from "@/db/schema";
import { toAgent, toAgentDetail } from "@/mappers/agent-mapper";

const log = createLogger("agent-service");

export function createAgentService(db: Database) {
  return {
    /** List all active agents (for user-facing agent picker) */
    async list(): Promise<Agent[]> {
      const rows = await db.query.agent.findMany({
        where: eq(agent.isActive, true),
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgent);
    },

    /** List all active agents with full detail (for subagent spawning) */
    async listDetails(): Promise<AgentDetail[]> {
      const rows = await db.query.agent.findMany({
        where: eq(agent.isActive, true),
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgentDetail);
    },

    /** List all agents including inactive (admin) */
    async listAll(): Promise<Agent[]> {
      const rows = await db.query.agent.findMany({
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgent);
    },

    /** Get agent detail by ID or slug */
    async get(idOrSlug: string): Promise<AgentDetail> {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);

      const row = await db.query.agent.findFirst({
        where: isUuid ? eq(agent.id, idOrSlug) : eq(agent.slug, idOrSlug),
      });

      if (!row) throw AppError.notFound("Agent not found");
      return toAgentDetail(row);
    },

    /** Create a new agent */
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
      // Check slug uniqueness
      const existing = await db.query.agent.findFirst({
        where: eq(agent.slug, data.slug),
      });
      if (existing) throw AppError.conflict(`Agent with slug "${data.slug}" already exists`);

      const [row] = await db
        .insert(agent)
        .values({
          slug: data.slug,
          name: data.name,
          description: data.description ?? null,
          avatar: data.avatar ?? null,
          modelId: data.modelId ?? null,
          instructions: data.instructions ?? null,
          tools: data.tools ?? null,
          config: data.config ?? null,
          isBuiltin: false,
        })
        .returning();

      log.info("agent.created", { agentId: row.id, slug: data.slug });
      return toAgentDetail(row);
    },

    /** Update an agent's configuration */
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
      const current = await this.get(idOrSlug);

      const [row] = await db
        .update(agent)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(agent.id, current.id))
        .returning();

      log.info("agent.updated", { agentId: current.id, fields: Object.keys(data) });
      return toAgentDetail(row);
    },

    /** Delete an agent (soft: deactivate; hard: remove) */
    async remove(idOrSlug: string): Promise<null> {
      const current = await this.get(idOrSlug);

      if (current.isBuiltin) {
        throw AppError.forbidden("Cannot delete built-in agents");
      }

      await db.delete(agent).where(eq(agent.id, current.id));
      log.info("agent.deleted", { agentId: current.id });
      return null;
    },
  };
}

export type AgentService = ReturnType<typeof createAgentService>;
