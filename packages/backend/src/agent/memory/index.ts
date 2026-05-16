/**
 * Memory module — persistent cross-session memory for AI agents.
 *
 * Structure mirrors agent/compaction/:
 *   memory-service.ts     — core CRUD via ISandbox (scan/read/save/delete/index)
 *   memory-prompts.ts     — behavioral instructions + system prompt partial
 *   memory-extraction.ts  — background auto-extraction from conversation (fire-and-forget)
 */

export { createMemoryService, type MemoryServiceInstance } from "./memory-service";
export { MEMORY_PARTIAL, MEMORY_TOOL_INSTRUCTIONS } from "./memory-prompts";
export { extractMemories, type MemoryExtractionParams } from "./memory-extraction";
