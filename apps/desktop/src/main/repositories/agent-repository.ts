import { and, eq, isNull, or, sql } from "drizzle-orm";

import type { Agent, AgentConfig, AgentDetail } from "@aibuddy/common";
import type { AgentRepository } from "@aibuddy/core";

import type { DesktopDatabase } from "../db";
import { agent, chatMember } from "../db/schemas";

type AgentRow = typeof agent.$inferSelect;

function parseJson<T>(v: string | null | undefined): T | null {
  return v ? JSON.parse(v) : null;
}

function toAgent(row: AgentRow): Agent {
  const config = parseJson<AgentConfig>(row.config);
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    persona: row.persona,
    description: row.description,
    avatar: row.avatar,
    highlights: parseJson<string[]>(row.highlights) ?? [],
    category: row.category,
    tools: parseJson<string[]>(row.tools),
    skillCount: config?.skills?.length ?? 0,
    mcpCount: config?.mcpServerIds?.length ?? 0,
    teamCount: 0, // channels are web-only; desktop agents have no team memberships
    modelId: row.modelId,
    ownerId: row.ownerId,
    isBuiltin: row.isBuiltin === 1,
    isActive: row.isActive === 1,
    createdAt: new Date(row.createdAt).toISOString(),
  };
}

function toAgentDetail(row: AgentRow): AgentDetail {
  return {
    ...toAgent(row),
    instructions: row.instructions,
    config: parseJson<AgentConfig>(row.config),
    activePromptId: null,
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
}

function resolveWhere(idOrSlug: string) {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idOrSlug);
  return isUuid ? eq(agent.id, idOrSlug) : or(eq(agent.id, idOrSlug), eq(agent.slug, idOrSlug))!;
}

export function createAgentRepository(db: DesktopDatabase): AgentRepository {
  return {
    async list(viewerId: string) {
      // System experts (owner null) + the viewer's own. On single-user desktop the
      // local user is admin, so its experts are system (null) and all are visible.
      return db
        .select()
        .from(agent)
        .where(and(eq(agent.isActive, 1), or(isNull(agent.ownerId), eq(agent.ownerId, viewerId))))
        .orderBy(agent.name)
        .all()
        .map(toAgent);
    },

    async listDetails() {
      return db.select().from(agent).where(eq(agent.isActive, 1)).orderBy(agent.name).all().map(toAgentDetail);
    },

    async listAll() {
      return db.select().from(agent).orderBy(agent.name).all().map(toAgent);
    },

    async get(idOrSlug) {
      const row = db.select().from(agent).where(resolveWhere(idOrSlug)).get();
      if (!row) return null;
      return toAgentDetail(row);
    },

    async findBySlug(slug) {
      const row = db.select().from(agent).where(eq(agent.slug, slug)).get();
      if (!row) return null;
      return toAgent(row);
    },

    async create(data) {
      const now = Date.now();
      const id = crypto.randomUUID();

      db.insert(agent)
        .values({
          id,
          slug: data.slug,
          name: data.name,
          persona: data.persona ?? null,
          description: data.description ?? null,
          avatar: data.avatar ?? null,
          highlights: data.highlights ? JSON.stringify(data.highlights) : null,
          category: data.category ?? null,
          modelId: data.modelId ?? null,
          instructions: data.instructions ?? null,
          tools: data.tools ? JSON.stringify(data.tools) : null,
          config: data.config ? JSON.stringify(data.config) : null,
          ownerId: data.ownerId ?? null,
          isBuiltin: 0,
          isActive: (data.isActive ?? true) ? 1 : 0,
          createdAt: now,
          updatedAt: now,
        })
        .run();

      return toAgentDetail(db.select().from(agent).where(eq(agent.id, id)).get()!);
    },

    async update(id, data) {
      const now = Date.now();
      const updates: Record<string, unknown> = { updatedAt: now };

      for (const [key, value] of Object.entries(data)) {
        if (key === "tools" || key === "config" || key === "highlights") {
          updates[key] = value ? JSON.stringify(value) : null;
        } else if (key === "isActive" || key === "isBuiltin") {
          updates[key] = value ? 1 : 0;
        } else {
          updates[key] = value;
        }
      }

      db.update(agent)
        .set(updates as typeof agent.$inferInsert)
        .where(eq(agent.id, id))
        .run();

      return toAgentDetail(db.select().from(agent).where(eq(agent.id, id)).get()!);
    },

    async isInUse(id) {
      const row = db
        .select({ n: sql<number>`count(*)` })
        .from(chatMember)
        .where(eq(chatMember.agentId, id))
        .get();
      return Number(row?.n ?? 0) > 0;
    },

    async remove(id) {
      db.delete(agent).where(eq(agent.id, id)).run();
    },
  };
}
