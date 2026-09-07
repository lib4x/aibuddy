import type { MemoryFile, MemoryHeader } from "@aibuddy/common";

/**
 * The agent's cross-session memory, from the user's side: view what Aibuddy remembers
 * about them and remove anything they don't want kept. Read + delete only — memories are
 * created and revised by the agent (memory_save / memory_update), not authored here.
 */
export interface MemoryClient {
  /** All of the current user's memories, headers only (no body), newest first. */
  list(): Promise<MemoryHeader[]>;

  /** One memory with its full markdown body. */
  get(filename: string): Promise<MemoryFile>;

  /** Delete a single memory. */
  remove(filename: string): Promise<void>;

  /** Delete every memory; returns how many were removed. */
  clear(): Promise<{ deleted: number }>;
}
