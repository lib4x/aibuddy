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
 * Review lifecycle. A document is invisible to the agent until an operator
 * reviews the normalized Markdown and marks it `ready` — bad docs never pollute
 * retrieval.
 *   pending  — normalized, awaiting human review
 *   ready    — reviewed + published; visible to the agent
 *   rejected — reviewer sent it back; not visible
 */
export type KnowledgeDocumentStatus = "pending" | "ready" | "rejected";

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
  createdAt: number;
  updatedAt: number;
}

/** Compact per-document entry for the KB map (read_doc instructions / list UI). */
export interface KnowledgeDocInfo {
  id: string;
  scope: KnowledgeScope;
  title: string;
  summary: string | null;
  sectionCount: number;
  status: KnowledgeDocumentStatus;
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

/** The human-review action — edit the Markdown / summary and/or move the status. */
export interface ReviewKnowledgeDocumentInput {
  markdown?: string;
  summary?: string;
  status?: KnowledgeDocumentStatus;
}
