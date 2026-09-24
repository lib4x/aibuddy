// ============================================================================
// Knowledge Base — agentic search over clean Markdown.
//
// No chunks, no embeddings, no vectors. A document is one clean Markdown body
// plus a derived heading OUTLINE (anchor + line range + size). The agent
// navigates it with read_doc / grep_docs / read_section — like exploring a repo.
//
// Two scopes:
//   system   — shared across the workspace (admin-managed). ownerId = null.
//   personal — one user's own docs. ownerId = the user id.
// An agent for user U sees: every `system` doc + `personal` docs where ownerId = U.
// ============================================================================

export type KnowledgeScope = "system" | "personal";

/**
 * Lifecycle. A document is invisible to the agent until an operator reviews the
 * normalized Markdown and publishes it `ready` — bad docs never pollute retrieval.
 *   converting — a binary upload (PDF / scan / Word / Excel) is being converted to Markdown
 *   failed     — conversion failed; `conversion.error` says why, retry re-queues it
 *   pending    — normalized, awaiting human review
 *   ready      — reviewed + published; visible to the agent
 *   rejected   — reviewer sent it back; not visible
 *   superseded — a newer revision with the same `docNumber` was published; kept for audit, not visible
 */
export type KnowledgeDocumentStatus = "converting" | "failed" | "pending" | "ready" | "rejected" | "superseded";

/** Where an uploaded binary original lives (kept for page-level citation + side-by-side review). */
export interface KnowledgeOriginalFile {
  /** Opaque storage path returned by the file store. */
  path: string;
  filename: string;
  mediaType: string;
  size: number;
}

/** Per-page conversion quality — `confidence` is 0–1, null when the engine doesn't report one. */
export interface KnowledgePageInfo {
  page: number;
  confidence: number | null;
}

/** Result metadata of converting an original to Markdown. */
export interface KnowledgeConversion {
  /** Engine identifier reported by the converter (e.g. "paddle-ppstructure-v3"). */
  engine: string | null;
  pageCount: number | null;
  pages: KnowledgePageInfo[];
  /** Failure reason when status = `failed`. */
  error: string | null;
  convertedAt: number | null;
}

/** One heading-addressable unit in a document's outline. */
export interface KnowledgeSection {
  /** Stable id used by grep_docs / read_section (e.g. "3" or "3.1" or a slug). */
  anchor: string;
  /** Heading text. */
  title: string;
  /** Heading depth: 1 = `#`, 2 = `##`, 3 = `###`. */
  level: number;
  /** 0-based line span within `markdown` — [lineStart, lineEnd). */
  lineStart: number;
  lineEnd: number;
  /** Rough token size of the section body — drives read_section paging. */
  tokens: number;
}

export interface KnowledgeDocument {
  id: string;
  scope: KnowledgeScope;
  /** User id for `personal`; null for `system` (workspace-shared). */
  ownerId: string | null;
  title: string;
  /** Original source reference (upload name, Notion page, URL). */
  source: string | null;
  /** 1–2 line overview — rendered into read_doc's instructions as the KB map. */
  summary: string | null;
  /** The clean Markdown body — what grep_docs searches and read_section reads. */
  markdown: string;
  /** Derived heading outline (anchors + line ranges + sizes). */
  outline: KnowledgeSection[];
  status: KnowledgeDocumentStatus;
  /**
   * Controlled-document identity. Documents sharing a `docNumber` (within one scope
   * + owner) are revisions of one file — at most one of them is `ready` at a time.
   * All null for an uncontrolled doc (a plain Markdown note).
   */
  docNumber: string | null;
  /** Revision label as printed on the document, e.g. "Rev.C". */
  revision: string | null;
  /** ISO date (YYYY-MM-DD) the revision takes effect. */
  effectiveDate: string | null;
  /** Free-form library category (e.g. "工艺 / 作业指导书"), used for filtering + the KB map. */
  category: string | null;
  /** Uploaded binary original; null for text imports. */
  originalFile: KnowledgeOriginalFile | null;
  /** Conversion metadata; null for text imports. */
  conversion: KnowledgeConversion | null;
  createdAt: number;
  updatedAt: number;
}

/** Controlled-document metadata a reviewer may set (all optional, null clears). */
export interface KnowledgeDocumentMeta {
  docNumber?: string | null;
  revision?: string | null;
  effectiveDate?: string | null;
  category?: string | null;
}

/** Compact per-document entry for the KB map (read_doc instructions / list UI). */
export interface KnowledgeDocInfo {
  id: string;
  scope: KnowledgeScope;
  title: string;
  summary: string | null;
  sectionCount: number;
  status: KnowledgeDocumentStatus;
  docNumber: string | null;
  revision: string | null;
  category: string | null;
}

export interface CreateKnowledgeDocumentInput {
  scope: KnowledgeScope;
  title: string;
  source?: string;
}

/** Import payload — metadata plus raw text/markdown to normalize + review. */
export interface ImportKnowledgeDocumentInput extends CreateKnowledgeDocumentInput {
  text: string;
}

/**
 * The human-review action — edit the Markdown / summary / controlled metadata and/or
 * move the status. `ready` publishes (superseding the previous revision, if any).
 */
export interface ReviewKnowledgeDocumentInput extends KnowledgeDocumentMeta {
  markdown?: string;
  summary?: string;
  status?: KnowledgeReviewStatus;
}

/** The statuses a reviewer can set directly — the rest are system-driven. */
export type KnowledgeReviewStatus = "pending" | "ready" | "rejected";

/** Result of publishing: the published doc plus the ids of revisions it superseded. */
export interface PublishKnowledgeDocumentResult {
  document: KnowledgeDocument;
  supersededIds: string[];
}
