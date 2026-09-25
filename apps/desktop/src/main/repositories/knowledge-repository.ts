import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull, ne, or, type SQL } from "drizzle-orm";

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
    docNumber: row.docNumber,
    revision: row.revision,
    effectiveDate: row.effectiveDate,
    category: row.category,
    originalFile: row.originalFile ?? null,
    conversion: row.conversion ?? null,
    // SQLite stores epoch-ms integers directly (no Date wrapper like PG).
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** (scope = system OR owner = userId) — the visibility predicate shared by agent reads. */
function visibleTo(userId: string): SQL | undefined {
  return or(eq(knowledgeDocument.scope, "system"), eq(knowledgeDocument.ownerId, userId));
}

/** Rows that are revisions of the same controlled document (scope + owner + docNumber). */
function sameRevisionKey(scope: string, ownerId: string | null, docNumber: string): SQL | undefined {
  return and(
    eq(knowledgeDocument.scope, scope),
    ownerId === null ? isNull(knowledgeDocument.ownerId) : eq(knowledgeDocument.ownerId, ownerId),
    eq(knowledgeDocument.docNumber, docNumber),
  );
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
          status: data.status ?? "pending",
          docNumber: data.docNumber ?? null,
          revision: data.revision ?? null,
          effectiveDate: data.effectiveDate ?? null,
          category: data.category ?? null,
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
      if (patch.docNumber !== undefined) set.docNumber = patch.docNumber;
      if (patch.revision !== undefined) set.revision = patch.revision;
      if (patch.effectiveDate !== undefined) set.effectiveDate = patch.effectiveDate;
      if (patch.category !== undefined) set.category = patch.category;
      if (patch.originalFile !== undefined) set.originalFile = patch.originalFile;
      if (patch.conversion !== undefined) set.conversion = patch.conversion;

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
      const rows = db.select().from(knowledgeDocument).where(where).orderBy(desc(knowledgeDocument.createdAt)).all();
      return rows.map(toDoc);
    },

    async hasVisibleReady(userId) {
      const row = db
        .select({ id: knowledgeDocument.id })
        .from(knowledgeDocument)
        .where(and(eq(knowledgeDocument.status, "ready"), visibleTo(userId)))
        .limit(1)
        .get();
      return Boolean(row);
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

    async listRevisions({ scope, ownerId, docNumber }) {
      const rows = db
        .select()
        .from(knowledgeDocument)
        .where(sameRevisionKey(scope, ownerId, docNumber))
        .orderBy(desc(knowledgeDocument.createdAt))
        .all();
      return rows.map(toDoc);
    },

    async publishDocument(id) {
      // better-sqlite3 transactions are synchronous — the callback must not return a promise.
      return db.transaction((tx) => {
        const doc = tx.select().from(knowledgeDocument).where(eq(knowledgeDocument.id, id)).get();
        if (!doc) throw new Error(`knowledge document ${id} not found`);
        const now = Date.now();
        let supersededIds: string[] = [];
        if (doc.docNumber) {
          supersededIds = tx
            .update(knowledgeDocument)
            .set({ status: "superseded", updatedAt: now })
            .where(
              and(
                sameRevisionKey(doc.scope, doc.ownerId, doc.docNumber),
                eq(knowledgeDocument.status, "ready"),
                ne(knowledgeDocument.id, id),
              ),
            )
            .returning({ id: knowledgeDocument.id })
            .all()
            .map((r) => r.id);
        }
        tx.update(knowledgeDocument).set({ status: "ready", updatedAt: now }).where(eq(knowledgeDocument.id, id)).run();
        return { document: toDoc(getRow(id)!), supersededIds };
      });
    },
  };
}
