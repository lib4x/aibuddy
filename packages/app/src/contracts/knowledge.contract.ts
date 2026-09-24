import type {
  ImportKnowledgeDocumentInput,
  KnowledgeDocument,
  KnowledgeScope,
  PublishKnowledgeDocumentResult,
  ReviewKnowledgeDocumentInput,
} from "@aibuddy/common";
import type { SearchDocsOutput } from "@aibuddy/common/tools/knowledge.tool";

export interface KnowledgeUploadOptions {
  title?: string;
  scope?: KnowledgeScope;
  docNumber?: string;
  revision?: string;
  category?: string;
}

export interface KnowledgeClient {
  /** The document library. `scope` = "system" (workspace-shared) or the caller's own "personal" docs (default). */
  listDocuments(scope?: KnowledgeScope): Promise<KnowledgeDocument[]>;

  /** Admin only — every document across all owners + scopes, for the review backend. */
  listAllDocuments(): Promise<KnowledgeDocument[]>;

  /** One document — Markdown body + heading outline + quality checks. */
  getDocument(id: string): Promise<KnowledgeDocument>;

  /** Import raw text; the server normalizes it to Markdown and holds it `pending` for review. */
  importDocument(input: ImportKnowledgeDocumentInput): Promise<KnowledgeDocument>;

  /**
   * Upload a file. Markdown / text is normalized inline (→ pending); a PDF / scan is
   * stored and queued for conversion (→ converting) when the server has OCR configured.
   */
  uploadDocument(file: File, opts?: KnowledgeUploadOptions): Promise<KnowledgeDocument>;

  /** Re-queue a failed conversion. */
  retryConversion(id: string): Promise<KnowledgeDocument>;

  /** Publish → ready, superseding the previous revision of the same document number. */
  publish(id: string): Promise<PublishKnowledgeDocumentResult>;

  /** Every revision sharing this document's number (just itself when uncontrolled), newest first. */
  listRevisions(id: string): Promise<KnowledgeDocument[]>;

  /** An object URL for the uploaded original (caller revokes it). */
  originalObjectUrl(id: string): Promise<string>;

  /** Re-normalize an existing document with fresh text (sends it back to `pending`). */
  reingest(id: string, text: string): Promise<KnowledgeDocument>;

  /** The human quality gate: edit the Markdown / summary and/or move the status. */
  review(id: string, input: ReviewKnowledgeDocumentInput): Promise<KnowledgeDocument>;

  /** Delete a document. */
  remove(id: string): Promise<void>;

  /** Test retrieval: search the caller's visible docs (all, or one by title) — mirrors the agent's search_docs. */
  search(query: string, document?: string): Promise<SearchDocsOutput>;
}
