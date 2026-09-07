/**
 * Memory module — persistent cross-session memory for AI agents.
 *
 * Structure mirrors agent/compaction/:
 *   memory-store.ts       — 存储后端 port(Sandbox/R2/DB)+ 默认 sandbox 实现
 *   memory-service.ts     — 记忆逻辑(scan/read/save/update/delete/index),依赖 MemoryStore port
 *   memory-prompts.ts     — behavioral instructions + system prompt partial
 *   memory-extraction.ts  — background auto-extraction from conversation (fire-and-forget)
 *   memory-recall.ts      — query-time LLM selection over the manifest (memory_recall tool)
 */

// Store internals — kept module-scoped (fs/R2/DB backends). Not part of the public
// backend surface; callers work through MemoryService only.
export { createFsMemoryStore, openUserMemoryStore, type MemoryStore, type MemoryStoreEntry } from "./memory-store";
export { createMemoryService, createUserMemoryService, type MemoryService } from "./memory-service";
export { MEMORY_PARTIAL, MEMORY_TOOL_INSTRUCTIONS } from "./memory-prompts";
export { extractMemories, shouldExtractMemories, type MemoryExtractionParams } from "./memory-extraction";
export { findRelevantMemories, MEMORY_RECALL_MODEL_ID, type FindRelevantMemoriesParams } from "./memory-recall";

// Agent tool (registered by core init-tools) — the memory capability owns its tool.
export { memoryServerConfig } from "./memory.tool";
