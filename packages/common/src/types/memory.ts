// ============================================================================
// Memory types — cross-session persistent knowledge for AI agents
// ============================================================================

/** Four semantic categories for memories */
export type MemoryType = "user" | "feedback" | "project" | "reference";

/**
 * How a memory came to exist. Not model-authored — injected by the execution
 * environment so it stays trustworthy: the `memory_save`/`memory_update` tools
 * write `"manual"`, background `extractMemories` writes `"auto"`. Legacy files
 * with no `source` frontmatter read back as `"manual"` (conservative: don't
 * mislabel an older memory as auto-captured).
 */
export type MemorySource = "auto" | "manual";

/** Lightweight header parsed from frontmatter (no body content) */
export interface MemoryHeader {
  filename: string;
  name: string;
  description: string;
  type: MemoryType;
  source: MemorySource;
  /**
   * How many times `memory_recall` has surfaced this memory. Recall is treated as *use*:
   * it also refreshes the file's recency, so a still-useful memory resists the size-cap
   * eviction that a never-recalled one falls to (usefulness-aware retention, not pure age).
   */
  recallCount: number;
  /** Epoch ms of the last recall, or null if never recalled. Surfaced so users can spot dead memories. */
  lastRecalledAt: number | null;
  /** File size in bytes — surfaced in the management list without reading the body. */
  size: number;
  mtimeMs: number;
}

/** Full memory file (header + body) */
export interface MemoryFile {
  filename: string;
  name: string;
  description: string;
  type: MemoryType;
  source: MemorySource;
  content: string;
}

/** Memory selected as relevant for current context */
export interface RelevantMemory {
  filename: string;
  description: string;
  content: string;
}
