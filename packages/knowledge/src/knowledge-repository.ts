/**
 * Knowledge Repository — clean-Markdown document store (no chunks, no vectors).
 *
 * A document is one Markdown body + a derived heading outline + a summary. The
 * agent navigates it with read_doc / search_docs / read_section, which run
 * in-process over the Markdown — so the repository stores + queries whole
 * documents, plus body-less headers for the hot per-turn / per-search listing. Server implements this over PostgreSQL, desktop over SQLite; the
 * service and tools never learn which backend they hit.
 *
 * Two scopes share one table: `system` (ownerId = null, workspace-shared) and
 * `personal` (ownerId = the user id). Visibility for an agent acting as user U:
 * every `system` doc + `personal` docs where ownerId = U, status = `ready`.
 *
 * No DB foreign keys (project convention) — referential integrity is enforced
 * in the service.
 */

import type {
  KnowledgeConversion,
  KnowledgeDocument,
  KnowledgeDocumentStatus,
  KnowledgeOriginalFile,
  KnowledgeScope,
  KnowledgeSection,
} from "@aibuddy/common";

/**
 * A new document record — created with empty markdown, filled by ingest. Text
 * imports start `pending`; binary uploads start `converting`.
 */
export interface KnowledgeDocumentInsert {
  scope: KnowledgeScope;
  /** null for `system`; the user id for `personal`. */
  ownerId: string | null;
  title: string;
  source: string | null;
  /** Defaults to `pending`. */
  status?: KnowledgeDocumentStatus;
  docNumber?: string | null;
  revision?: string | null;
  effectiveDate?: string | null;
  category?: string | null;
}

/** Partial update — ingestion fills markdown/outline/summary/conversion; review sets metadata + status. */
export interface KnowledgeDocumentPatch {
  title?: string;
  source?: string | null;
  markdown?: string;
  outline?: KnowledgeSection[];
  summary?: string | null;
  status?: KnowledgeDocumentStatus;
  docNumber?: string | null;
  revision?: string | null;
  effectiveDate?: string | null;
  category?: string | null;
  originalFile?: KnowledgeOriginalFile | null;
  conversion?: KnowledgeConversion | null;
}

/**
 * A document without its body (markdown + outline) — what the agent's KB map, the
 * subagent gate and the search-index cache check need on every turn / search.
 * `updatedAt` versions the body: it moves whenever the document is written.
 */
export type KnowledgeDocumentHeader = Omit<KnowledgeDocument, "markdown" | "outline"> & { sectionCount: number };

/** One controlled document's revision set — same scope + owner + docNumber. */
export interface KnowledgeRevisionKey {
  scope: KnowledgeScope;
  ownerId: string | null;
  docNumber: string;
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

  /** Whole documents by id (any status, missing ids skipped) — fills search-index cache misses. */
  listDocumentsByIds(ids: readonly string[]): Promise<KnowledgeDocument[]>;

  /**
   * Headers of the agent-visible set for `userId`: (scope = system OR ownerId =
   * userId) AND status = ready. Newest first. Backs the KB map + search's document set.
   */
  listVisibleReadyHeaders(userId: string): Promise<KnowledgeDocumentHeader[]>;

  /** One visible-ready document by exact title — backs read_doc / read_section. */
  findVisibleReadyByTitle(userId: string, title: string): Promise<KnowledgeDocument | null>;

  /** Every revision of one controlled document (any status), newest first. */
  listRevisions(key: KnowledgeRevisionKey): Promise<KnowledgeDocument[]>;

  /**
   * Atomically mark `id` ready and flip any other `ready` revision sharing its
   * revision key to `superseded` — the invariant "one current revision per
   * docNumber" must never be observable half-applied. A doc without a docNumber
   * is simply marked ready. Returns the superseded ids.
   */
  publishDocument(id: string): Promise<{ document: KnowledgeDocument; supersededIds: string[] }>;
}
