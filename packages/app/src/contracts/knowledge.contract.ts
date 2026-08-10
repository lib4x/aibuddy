import type {
  ImportKnowledgeDocumentInput,
  KnowledgeDocument,
  KnowledgeScope,
  ReviewKnowledgeDocumentInput,
} from "@aibuddy/common";
import type { SearchDocsOutput } from "@aibuddy/common/tools/knowledge.tool";

export interface KnowledgeClient {
  /** The document library. `scope` = "system" (workspace-shared) or the caller's own "personal" docs (default). */
  listDocuments(scope?: KnowledgeScope): Promise<KnowledgeDocument[]>;

  /** Admin only — every document across all owners + scopes, for the review backend. */
  listAllDocuments(): Promise<KnowledgeDocument[]>;

  /** One document — Markdown body + heading outline + quality checks. */
  getDocument(id: string): Promise<KnowledgeDocument>;

  /** Import raw text; the server normalizes it to Markdown and holds it `pending` for review. */
  importDocument(input: ImportKnowledgeDocumentInput): Promise<KnowledgeDocument>;

  /** Import a Markdown / text file (.md / .txt); the server decodes + normalizes it. */
  uploadDocument(file: File, opts?: { title?: string; scope?: KnowledgeScope }): Promise<KnowledgeDocument>;

  /** Re-normalize an existing document with fresh text (sends it back to `pending`). */
  reingest(id: string, text: string): Promise<KnowledgeDocument>;

  /** The human quality gate: edit the Markdown / summary and/or move the status. */
  review(id: string, input: ReviewKnowledgeDocumentInput): Promise<KnowledgeDocument>;

  /** Delete a document. */
  remove(id: string): Promise<void>;

  /** Test retrieval: search the caller's visible docs (all, or one by title) — mirrors the agent's search_docs. */
  search(query: string, document?: string): Promise<SearchDocsOutput>;
}
