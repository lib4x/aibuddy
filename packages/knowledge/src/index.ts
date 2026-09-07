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
  type KnowledgeService,
  type KnowledgeServiceDeps,
  type KnowledgeSummarizer,
} from "./knowledge-service";
export { createGatewaySummarizer } from "./knowledge-summarizer";
export { extractText } from "./knowledge-extract";
export type {
  KnowledgeRepository,
  KnowledgeDocumentInsert,
  KnowledgeDocumentPatch,
  KnowledgeListFilter,
} from "./knowledge-repository";

// Agent tool (registered by core init-tools) — the knowledge capability owns its tool.
export { knowledgeServerConfig } from "./knowledge.tool";

// Built-in subagent (registered by core init-tools) — the knowledge capability owns its subagent.
export {
  knowledgeSubagentRegistration,
  KNOWLEDGE_SUBAGENT_TYPE,
  KNOWLEDGE_SUBAGENT_INSTRUCTIONS,
} from "./knowledge-subagent";
