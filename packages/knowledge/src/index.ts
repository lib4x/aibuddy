/**
 * Knowledge base subsystem — public surface.
 *
 * The document store logic (import/normalize/outline/search) + its repository
 * port + the summarizer + text extraction. Agent access is via the injected
 * `KnowledgeAccess` port (agent/tools/ports.ts) — this package is the concrete
 * implementation host, wired at the composition root.
 */

export {
  createKnowledgeService,
  createScopedKnowledgeService,
  KNOWLEDGE_MAX_UPLOAD_BYTES,
  type ImportKnowledgeFileParams,
  type KnowledgeConversionDeps,
  type KnowledgeConversionQueue,
  type KnowledgeFileStore,
  type KnowledgeOriginal,
  type KnowledgeService,
  type KnowledgeServiceDeps,
  type KnowledgeSummarizer,
  type ReviewKnowledgeDocumentParams,
} from "./knowledge-service";
export { createGatewaySummarizer } from "./knowledge-summarizer";
export { extractText, isTextUpload } from "./knowledge-extract";
export {
  assemblePagedMarkdown,
  inferNumberedHeadings,
  isConvertibleUpload,
  pageAnchor,
  type ConvertedDocument,
  type ConvertedPage,
  type ConvertInput,
  type DocumentConverter,
} from "./document-converter";
export type {
  KnowledgeRepository,
  KnowledgeDocumentHeader,
  KnowledgeDocumentInsert,
  KnowledgeDocumentPatch,
  KnowledgeListFilter,
  KnowledgeRevisionKey,
} from "./knowledge-repository";

// Agent tool (registered by core init-tools) — the knowledge capability owns its tool.
export { knowledgeServerConfig } from "./knowledge.tool";

// Built-in subagent (registered by core init-tools) — the knowledge capability owns its subagent.
export {
  knowledgeSubagentRegistration,
  renderKnowledgeIndex,
  KNOWLEDGE_SUBAGENT_TYPE,
  KNOWLEDGE_SUBAGENT_INSTRUCTIONS,
} from "./knowledge-subagent";
