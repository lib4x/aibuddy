/** Durable persistence contracts for compaction. */

import type { SnapshotEntry } from "./snapshot/snapshot-types";

export interface SnapshotWrite {
  key: string;
  entry: SnapshotEntry;
}

export interface StoredToolCompaction {
  toolCallId: string;
  toolName: string;
  payload: unknown;
  rawTokens: number | null;
  compactedTokens: number | null;
  offloadRef: string | null;
  /** Which compaction strategy the tool used — `trim` (deterministic slice) / `llm` (model summary) /
   *  `drop` (tool declared the output disposable → index card + offload). Audit/traceability; null for
   *  rows written before the column existed. */
  method: "trim" | "llm" | "drop" | null;
}

export interface ToolCompactionRepository {
  /** Upsert by `(taskId, toolCallId)`. */
  put(taskId: string, entry: StoredToolCompaction): Promise<void>;
  find(taskId: string, toolCallId: string): Promise<StoredToolCompaction | null>;
}

export interface SnapshotRepository {
  list(taskId: string): Promise<SnapshotWrite[]>;
  put(taskId: string, key: string, entry: SnapshotEntry): Promise<void>;
  putMany(taskId: string, writes: SnapshotWrite[]): Promise<void>;
}
