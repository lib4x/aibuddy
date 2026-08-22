import { randomUUID } from "node:crypto";

import { and, desc, eq, isNull, or, type SQL } from "drizzle-orm";

import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeScope } from "@aibuddy/common";
import type { KnowledgeRepository } from "@aibuddy/knowledge";

import type { DesktopDatabase } from "../db";
import { knowledgeDocument } from "../db/schemas";

type Row = typeof knowledgeDocument.$inferSelect;

function toDoc(row: Row): KnowledgeDocument {
  return {
    id: row.id,
    scope: row.scope as KnowledgeScope,
    ownerId: row.ownerId,
    title: row.title,
    source: row.source,
    summary: row.summary,
    markdown: row.markdown ?? "",
    outline: row.outline ?? [],
    status: row.status as KnowledgeDocumentStatus,
    // SQLite stores epoch-ms integers directly (no Date wrapper like PG).
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** (scope = system OR owner = userId) — the visibility predicate shared by agent reads. */
function visibleTo(userId: string): SQL | undefined {
  return or(eq(knowledgeDocument.scope, "system"), eq(knowledgeDocument.ownerId, userId));
}

export function createKnowledgeRepository(db: DesktopDatabase): KnowledgeRepository {
  const getRow = (id: string) => db.select().from(knowledgeDocument).where(eq(knowledgeDocument.id, id)).get();

  return {
    async insertDocument(data) {
      const now = Date.now();
      const id = randomUUID();
      db.insert(knowledgeDocument)
        .values({
          id,
          scope: data.scope,
          ownerId: data.ownerId,
          title: data.title,
          source: data.source,
          markdown: "",
          outline: [],
          status: "pending",
          createdAt: now,
          updatedAt: now,
        })
        .run();
      return toDoc(getRow(id)!);
    },

    async getDocument(id) {
      const row = getRow(id);
      return row ? toDoc(row) : null;
    },

    async updateDocument(id, patch) {
      const set: Partial<typeof knowledgeDocument.$inferInsert> = { updatedAt: Date.now() };
      if (patch.title !== undefined) set.title = patch.title;
      if (patch.source !== undefined) set.source = patch.source;
      if (patch.markdown !== undefined) set.markdown = patch.markdown;
      if (patch.outline !== undefined) set.outline = patch.outline;
      if (patch.summary !== undefined) set.summary = patch.summary;
      if (patch.status !== undefined) set.status = patch.status;

      db.update(knowledgeDocument).set(set).where(eq(knowledgeDocument.id, id)).run();
      return toDoc(getRow(id)!);
    },

    async deleteDocument(id) {
      db.delete(knowledgeDocument).where(eq(knowledgeDocument.id, id)).run();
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
      const rows = db
        .select()
        .from(knowledgeDocument)
        .where(where)
        .orderBy(desc(knowledgeDocument.createdAt))
        .all();
      return rows.map(toDoc);
    },

    async listVisibleReady(userId) {
      const rows = db
        .select()
        .from(knowledgeDocument)
        .where(and(eq(knowledgeDocument.status, "ready"), visibleTo(userId)))
        .orderBy(desc(knowledgeDocument.createdAt))
        .all();
      return rows.map(toDoc);
    },

    async findVisibleReadyByTitle(userId, title) {
      const row = db
        .select()
        .from(knowledgeDocument)
        .where(and(eq(knowledgeDocument.status, "ready"), eq(knowledgeDocument.title, title), visibleTo(userId)))
        .orderBy(desc(knowledgeDocument.createdAt))
        .limit(1)
        .get();
      return row ? toDoc(row) : null;
    },
  };
}
