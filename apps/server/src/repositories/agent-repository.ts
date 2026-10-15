import { and, eq, isNotNull, isNull, or, sql } from "drizzle-orm";

import type { AgentRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { agent, chatMember } from "@/db/schemas";
import { toAgent, toAgentDetail } from "@/mappers/agent-mapper";

export function createAgentRepository(db: Database): AgentRepository {
  // One GROUP BY over chat_member → { agentId: #teams } (no N+1). Powers the
  // catalogue's "N teams using this expert" adoption signal.
  async function teamCounts(): Promise<Map<string, number>> {
    const rows = await db
      .select({ agentId: chatMember.agentId, n: sql<number>`count(*)::int` })
      .from(chatMember)
      .where(isNotNull(chatMember.agentId))
      .groupBy(chatMember.agentId);
    return new Map(rows.filter((r) => r.agentId).map((r) => [r.agentId as string, r.n]));
  }

  return {
    async list(viewerId: string) {
      const [rows, counts] = await Promise.all([
        db.query.agent.findMany({
          // System experts (owner null) + the viewer's own personal ones.
          where: and(eq(agent.isActive, true), or(isNull(agent.ownerId), eq(agent.ownerId, viewerId))),
          orderBy: (a, { asc }) => asc(a.name),
        }),
        teamCounts(),
      ]);
      return rows.map((r) => toAgent(r, counts.get(r.id) ?? 0));
    },

    async listDetails() {
      const rows = await db.query.agent.findMany({
        where: eq(agent.isActive, true),
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgentDetail);
    },

    async listAll() {
      const [rows, counts] = await Promise.all([
        db.query.agent.findMany({ orderBy: (a, { asc }) => asc(a.name) }),
        teamCounts(),
      ]);
      return rows.map((r) => toAgent(r, counts.get(r.id) ?? 0));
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
          persona: data.persona ?? null,
          description: data.description ?? null,
          avatar: data.avatar ?? null,
          highlights: data.highlights ?? null,
          category: data.category ?? null,
          modelId: data.modelId ?? null,
          instructions: data.instructions ?? null,
          tools: data.tools ?? null,
          config: data.config ?? null,
          ownerId: data.ownerId ?? null,
          isBuiltin: false,
          isActive: data.isActive ?? true,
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

    async isInUse(id) {
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(chatMember)
        .where(eq(chatMember.agentId, id));
      return (row?.n ?? 0) > 0;
    },

    async remove(id) {
      await db.delete(agent).where(eq(agent.id, id));
    },
  };
}
