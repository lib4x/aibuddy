/**
 * Knowledge Repository — clean-Markdown document store (no chunks, no vectors).
 *
 * A document is one Markdown body + a derived heading outline + a summary. The
 * agent navigates it with read_doc / grep_docs / read_section, which run
 * in-process over the Markdown — so the repository only stores + queries whole
 * documents. Server implements this over PostgreSQL, desktop over SQLite; the
 * service and tools never learn which backend they hit.
 *
 * Two scopes share one table: `system` (ownerId = null, workspace-shared) and
 * `personal` (ownerId = the user id). Visibility for an agent acting as user U:
 * every `system` doc + `personal` docs where ownerId = U, status = `ready`.
 *
 * No DB foreign keys (project convention) — referential integrity is enforced
 * in the service.
 */

import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeScope, KnowledgeSection } from "@aibuddy/common";

/** A new document record — created `pending` with empty markdown, filled by ingest. */
export interface KnowledgeDocumentInsert {
  scope: KnowledgeScope;
  /** null for `system`; the user id for `personal`. */
  ownerId: string | null;
  title: string;
  source: string | null;
}

/** Partial update — ingestion fills markdown/outline/summary; review flips status. */
export interface KnowledgeDocumentPatch {
  title?: string;
  source?: string | null;
  markdown?: string;
  outline?: KnowledgeSection[];
  summary?: string | null;
  status?: KnowledgeDocumentStatus;
}

/** Management-view filter. Omitted fields = no constraint. */
export interface KnowledgeListFilter {
  scope?: KnowledgeScope;
  /** Constrain personal docs to one owner. Use `null` to match `system` docs. */
  ownerId?: string | null;
  status?: KnowledgeDocumentStatus;
}

export interface KnowledgeRepository {
  insertDocument(data: KnowledgeDocumentInsert): Promise<KnowledgeDocument>;
  getDocument(id: string): Promise<KnowledgeDocument | null>;
  updateDocument(id: string, patch: KnowledgeDocumentPatch): Promise<KnowledgeDocument>;
  deleteDocument(id: string): Promise<void>;

  /** Management library view, newest first. */
  listDocuments(filter: KnowledgeListFilter): Promise<KnowledgeDocument[]>;

  /**
   * The agent-visible set for `userId`: (scope = system OR ownerId = userId)
   * AND status = ready. Newest first. Backs grep_docs (scan all) + the KB map.
   */
  listVisibleReady(userId: string): Promise<KnowledgeDocument[]>;

  /** One visible-ready document by exact title — backs read_doc / read_section. */
  findVisibleReadyByTitle(userId: string, title: string): Promise<KnowledgeDocument | null>;
}
