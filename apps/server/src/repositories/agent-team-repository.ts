import { and, eq, isNull, or } from "drizzle-orm";

import type { AgentTeamRepository } from "@aibuddy/core";

import type { Database } from "@/db";
import { agentTeam } from "@/db/schemas";
import { toAgentTeam, toAgentTeamWithMembers } from "@/mappers/agent-team-mapper";

export function createAgentTeamRepository(db: Database): AgentTeamRepository {
  return {
    async list(viewerId) {
      const rows = await db.query.agentTeam.findMany({
        // System teams (owner null) + the viewer's own personal ones.
        where: and(eq(agentTeam.isActive, true), or(isNull(agentTeam.ownerId), eq(agentTeam.ownerId, viewerId))),
        orderBy: (a, { asc }) => asc(a.name),
      });
      return rows.map(toAgentTeam);
    },

    async get(idOrSlug) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
      const row = await db.query.agentTeam.findFirst({
        where: isUuid ? eq(agentTeam.id, idOrSlug) : eq(agentTeam.slug, idOrSlug),
      });
      if (!row) return null;
      return toAgentTeamWithMembers(row);
    },

    async findBySlug(slug) {
      const row = await db.query.agentTeam.findFirst({ where: eq(agentTeam.slug, slug) });
      if (!row) return null;
      return toAgentTeam(row);
    },

    async create(data) {
      const [row] = await db
        .insert(agentTeam)
        .values({
          slug: data.slug,
          name: data.name,
          description: data.description ?? null,
          avatar: data.avatar ?? null,
          category: data.category ?? null,
          highlights: data.highlights ?? null,
          examplePrompts: data.examplePrompts ?? null,
          leadAgentSlug: data.leadAgentSlug ?? null,
          members: data.members ?? null,
          ownerId: data.ownerId ?? null,
          isBuiltin: false,
        })
        .returning();
      return toAgentTeam(row);
    },

    async update(id, data) {
      const [row] = await db
        .update(agentTeam)
        .set({ ...data, updatedAt: new Date() })
        .where(eq(agentTeam.id, id))
        .returning();
      return toAgentTeam(row);
    },

    async remove(id) {
      await db.delete(agentTeam).where(eq(agentTeam.id, id));
    },
  };
}
