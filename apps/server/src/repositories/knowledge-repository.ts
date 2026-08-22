import { and, desc, eq, isNull, or, type SQL } from "drizzle-orm";

import type { KnowledgeRepository } from "@aibuddy/knowledge";

import type { Database } from "@/db";
import { knowledgeDocument } from "@/db/schemas";
import { toKnowledgeDocument } from "@/mappers/knowledge-mapper";

/** (scope = system OR owner = userId) — the visibility predicate shared by the agent reads. */
function visibleTo(userId: string): SQL | undefined {
  return or(eq(knowledgeDocument.scope, "system"), eq(knowledgeDocument.ownerId, userId));
}

export function createKnowledgeRepository(db: Database): KnowledgeRepository {
  return {
    async insertDocument(data) {
      const [row] = await db
        .insert(knowledgeDocument)
        .values({
          scope: data.scope,
          ownerId: data.ownerId,
          title: data.title,
          source: data.source,
        })
        .returning();
      return toKnowledgeDocument(row);
    },

    async getDocument(id) {
      const [row] = await db.select().from(knowledgeDocument).where(eq(knowledgeDocument.id, id)).limit(1);
      return row ? toKnowledgeDocument(row) : null;
    },

    async updateDocument(id, patch) {
      const set: Partial<typeof knowledgeDocument.$inferInsert> = { updatedAt: new Date() };
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.source !== undefined) set.source = patch.source;
      if (patch.markdown !== undefined) set.markdown = patch.markdown;
      if (patch.outline !== undefined) set.outline = patch.outline;
      if (patch.summary !== undefined) set.summary = patch.summary;
      if (patch.status !== undefined) set.status = patch.status;

      const [row] = await db.update(knowledgeDocument).set(set).where(eq(knowledgeDocument.id, id)).returning();
      return toKnowledgeDocument(row);
    },

    async deleteDocument(id) {
      await db.delete(knowledgeDocument).where(eq(knowledgeDocument.id, id));
    },

    async listDocuments(filter) {
      const conds: (SQL | undefined)[] = [];
      if (filter.scope) conds.push(eq(knowledgeDocument.scope, filter.scope));
      if (filter.status) conds.push(eq(knowledgeDocument.status, filter.status));
      if (filter.ownerId !== undefined) {
        conds.push(
          filter.ownerId === null ? isNull(knowledgeDocument.ownerId) : eq(knowledgeDocument.ownerId, filter.ownerId),
        );
      }
      const where = conds.length ? and(...conds) : undefined;
      const rows = await db.select().from(knowledgeDocument).where(where).orderBy(desc(knowledgeDocument.createdAt));
      return rows.map(toKnowledgeDocument);
    },

    async listVisibleReady(userId) {
      const rows = await db
        .select()
        .from(knowledgeDocument)
        .where(and(eq(knowledgeDocument.status, "ready"), visibleTo(userId)))
        .orderBy(desc(knowledgeDocument.createdAt));
      return rows.map(toKnowledgeDocument);
    },

    async findVisibleReadyByTitle(userId, title) {
      const [row] = await db
        .select()
        .from(knowledgeDocument)
        .where(and(eq(knowledgeDocument.status, "ready"), eq(knowledgeDocument.title, title), visibleTo(userId)))
        .orderBy(desc(knowledgeDocument.createdAt))
        .limit(1);
      return row ? toKnowledgeDocument(row) : null;
    },
  };
}
