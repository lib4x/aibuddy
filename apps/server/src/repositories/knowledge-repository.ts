import { and, desc, eq, getTableColumns, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";

import type { KnowledgeRepository } from "@aibuddy/knowledge";

import type { Database } from "@/db";
import { knowledgeDocument } from "@/db/schemas";
import { toKnowledgeDocument, toKnowledgeDocumentHeader } from "@/mappers/knowledge-mapper";

/** (scope = system OR owner = userId) — the visibility predicate shared by the agent reads. */
function visibleTo(userId: string): SQL | undefined {
  return or(eq(knowledgeDocument.scope, "system"), eq(knowledgeDocument.ownerId, userId));
}

/** Every column except the body (markdown + outline) — plus the outline's length, computed in SQL. */
const { markdown: _markdown, outline: _outline, ...bodylessColumns } = getTableColumns(knowledgeDocument);
const headerColumns = {
  ...bodylessColumns,
  sectionCount: sql<number>`jsonb_array_length(${knowledgeDocument.outline})`.mapWith(Number),
};

/** Rows that are revisions of the same controlled document (scope + owner + docNumber). */
function sameRevisionKey(scope: string, ownerId: string | null, docNumber: string): SQL | undefined {
  return and(
    eq(knowledgeDocument.scope, scope),
    ownerId === null ? isNull(knowledgeDocument.ownerId) : eq(knowledgeDocument.ownerId, ownerId),
    eq(knowledgeDocument.docNumber, docNumber),
  );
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
          status: data.status ?? "pending",
          docNumber: data.docNumber ?? null,
          revision: data.revision ?? null,
          effectiveDate: data.effectiveDate ?? null,
          category: data.category ?? null,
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
      if (patch.docNumber !== undefined) set.docNumber = patch.docNumber;
      if (patch.revision !== undefined) set.revision = patch.revision;
      if (patch.effectiveDate !== undefined) set.effectiveDate = patch.effectiveDate;
      if (patch.category !== undefined) set.category = patch.category;
      if (patch.originalFile !== undefined) set.originalFile = patch.originalFile;
      if (patch.conversion !== undefined) set.conversion = patch.conversion;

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

    async listDocumentsByIds(ids) {
      if (ids.length === 0) return [];
      const rows = await db
        .select()
        .from(knowledgeDocument)
        .where(inArray(knowledgeDocument.id, [...ids]));
      return rows.map(toKnowledgeDocument);
    },

    async listVisibleReadyHeaders(userId) {
      const rows = await db
        .select(headerColumns)
        .from(knowledgeDocument)
        .where(and(eq(knowledgeDocument.status, "ready"), visibleTo(userId)))
        .orderBy(desc(knowledgeDocument.createdAt));
      return rows.map(toKnowledgeDocumentHeader);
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

    async listRevisions({ scope, ownerId, docNumber }) {
      const rows = await db
        .select()
        .from(knowledgeDocument)
        .where(sameRevisionKey(scope, ownerId, docNumber))
        .orderBy(desc(knowledgeDocument.createdAt));
      return rows.map(toKnowledgeDocument);
    },

    async publishDocument(id) {
      return db.transaction(async (tx) => {
        // Lock the row so two concurrent publishes of sibling revisions serialize.
        const [doc] = await tx.select().from(knowledgeDocument).where(eq(knowledgeDocument.id, id)).for("update");
        if (!doc) throw new Error(`knowledge document ${id} not found`);

        let supersededIds: string[] = [];
        if (doc.docNumber) {
          // Supersede BEFORE flipping this row to ready — the partial unique index
          // allows only one ready row per revision key at any instant.
          const superseded = await tx
            .update(knowledgeDocument)
            .set({ status: "superseded", updatedAt: new Date() })
            .where(
              and(
                sameRevisionKey(doc.scope, doc.ownerId, doc.docNumber),
                eq(knowledgeDocument.status, "ready"),
                ne(knowledgeDocument.id, id),
              ),
            )
            .returning({ id: knowledgeDocument.id });
          supersededIds = superseded.map((r) => r.id);
        }

        const [row] = await tx
          .update(knowledgeDocument)
          .set({ status: "ready", updatedAt: new Date() })
          .where(eq(knowledgeDocument.id, id))
          .returning();
        return { document: toKnowledgeDocument(row), supersededIds };
      });
    },
  };
}
