import { eq } from "drizzle-orm";

import type { AgentRepository } from "@zapvol/backend";

import type { Database } from "@/db";
import { agent } from "@/db/schemas";
import { toAgent, toAgentDetail } from "@/mappers/agent-mapper";

export function createAgentRepository(db: Database): AgentRepository {
  return {
    async list() {
      const rows = await db.query.agent.findMany({
        where: eq(agent.isActive, true),
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgent);
    },

    async listDetails() {
      const rows = await db.query.agent.findMany({
        where: eq(agent.isActive, true),
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgentDetail);
    },

    async listAll() {
      const rows = await db.query.agent.findMany({
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgent);
    },

    async get(idOrSlug) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
      const row = await db.query.agent.findFirst({
        where: isUuid ? eq(agent.id, idOrSlug) : eq(agent.slug, idOrSlug),
      });
      if (!row) return null;
      return toAgentDetail(row);
    },

    async findBySlug(slug) {
      const row = await db.query.agent.findFirst({ where: eq(agent.slug, slug) });
      if (!row) return null;
      return toAgent(row);
    },

    async create(data) {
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
      return toAgentDetail(row);
    },

    async update(id, data) {
      const [row] = await db
        .update(agent)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(agent.id, id))
        .returning();
      return toAgentDetail(row);
    },

    async remove(id) {
      await db.delete(agent).where(eq(agent.id, id));
    },
  };
}
