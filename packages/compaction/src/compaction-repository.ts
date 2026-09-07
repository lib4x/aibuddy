/** Compaction 持久化契约。 */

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
  /** 压缩策略；旧记录没有该字段时为 null。 */
  method: "trim" | "llm" | "drop" | null;
}

export interface ToolCompactionRepository {
  /** 按 `(taskId, toolCallId)` upsert。 */
  put(taskId: string, entry: StoredToolCompaction): Promise<void>;
  find(taskId: string, toolCallId: string): Promise<StoredToolCompaction | null>;
}

export interface SnapshotRepository {
  list(taskId: string): Promise<SnapshotWrite[]>;
  put(taskId: string, key: string, entry: SnapshotEntry): Promise<void>;
  putMany(taskId: string, writes: SnapshotWrite[]): Promise<void>;
}
