import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeScope, KnowledgeSection } from "@aibuddy/common";

import type { knowledgeDocument } from "@/db/schemas";

type DocumentRow = typeof knowledgeDocument.$inferSelect;

export function toKnowledgeDocument(row: DocumentRow): KnowledgeDocument {
  return {
    id: row.id,
    scope: row.scope as KnowledgeScope,
    ownerId: row.ownerId,
    title: row.title,
    source: row.source,
    summary: row.summary,
    markdown: row.markdown ?? "",
    outline: (row.outline as KnowledgeSection[] | null) ?? [],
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
