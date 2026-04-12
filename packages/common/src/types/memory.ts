// ============================================================================
// Memory types — cross-session persistent knowledge for AI agents
// ============================================================================

/** Four semantic categories for memories */
export type MemoryType = "user" | "feedback" | "project" | "reference";

/** Lightweight header parsed from frontmatter (no body content) */
export interface MemoryHeader {
  filename: string;
  name: string;
  description: string;
  type: MemoryType;
  mtimeMs: number;
}

/** Full memory file (header + body) */
export interface MemoryFile {
  filename: string;
  name: string;
  description: string;
  type: MemoryType;
  content: string;
}

/** Memory selected as relevant for current context */
export interface RelevantMemory {
  filename: string;
  description: string;
  content: string;
}
