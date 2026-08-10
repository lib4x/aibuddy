import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeSection } from "@aibuddy/common";

/** Total rough token size of a document's sections, formatted for display. */
export function formatTokens(outline: KnowledgeSection[]): string {
  const total = outline.reduce((sum, s) => sum + s.tokens, 0);
  return total >= 1000 ? `~${(total / 1000).toFixed(1)}k tok` : `~${total} tok`;
}

/**
 * A just-imported doc sits `pending` with empty markdown for the brief moment
 * before inline ingestion fills it — the only truly transient state (drives the
 * "processing" badge + the list's poll-through).
 */
export function isProcessing(doc: Pick<KnowledgeDocument, "status" | "markdown">): boolean {
  return doc.status === "pending" && !doc.markdown;
}

/** Count documents by review status, plus the total. */
export function statusCounts(docs: KnowledgeDocument[]): Record<"all" | KnowledgeDocumentStatus, number> {
  return {
    all: docs.length,
    pending: docs.filter((d) => d.status === "pending").length,
    ready: docs.filter((d) => d.status === "ready").length,
    rejected: docs.filter((d) => d.status === "rejected").length,
  };
}
