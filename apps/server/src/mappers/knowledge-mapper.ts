import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeScope, KnowledgeSection } from "@aibuddy/common";
import type { KnowledgeDocumentHeader } from "@aibuddy/knowledge";

import type { knowledgeDocument } from "@/db/schemas";

type DocumentRow = typeof knowledgeDocument.$inferSelect;
/** A row selected without its body columns, plus the outline's length computed in SQL. */
type HeaderRow = Omit<DocumentRow, "markdown" | "outline"> & { sectionCount: number };

function toHeaderFields(
  row: Omit<DocumentRow, "markdown" | "outline">,
): Omit<KnowledgeDocument, "markdown" | "outline"> {
  return {
    id: row.id,
    scope: row.scope as KnowledgeScope,
    ownerId: row.ownerId,
    title: row.title,
    source: row.source,
    summary: row.summary,
    status: row.status as KnowledgeDocumentStatus,
    docNumber: row.docNumber,
    revision: row.revision,
    effectiveDate: row.effectiveDate,
    category: row.category,
    originalFile: row.originalFile ?? null,
    conversion: row.conversion ?? null,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

export function toKnowledgeDocument(row: DocumentRow): KnowledgeDocument {
  return {
    ...toHeaderFields(row),
    markdown: row.markdown ?? "",
    outline: (row.outline as KnowledgeSection[] | null) ?? [],
  };
}

export function toKnowledgeDocumentHeader(row: HeaderRow): KnowledgeDocumentHeader {
  return { ...toHeaderFields(row), sectionCount: row.sectionCount };
}
