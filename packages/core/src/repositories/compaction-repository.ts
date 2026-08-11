/**
 * Compaction repositories — durable persistence contracts for the compaction engine.
 *
 * Two data-access seams live here (both task-scoped, both optional on isolated paths → memory fallback):
 *   - `ToolCompactionRepository` — per-toolCallId store for compacted tool parts (below).
 *   - `SnapshotRepository`       — per-key store for the content-addressed snapshot ledger (bottom).
 *
 * The snapshot DATA MODEL (`SnapshotEntry` etc.) lives in `agent/compaction/snapshot/snapshot-types.ts` — a
 * dependency-neutral module both this contract and the runtime store import from, so neither imports the
 * other (no cycle). This contract references it as a type — same posture as `task-repository` importing
 * agent types.
 *
 */

import type { SnapshotEntry } from "../agent/compaction/snapshot/snapshot-types";

// ============================================================================
// Tool Compaction Repository — durable, per-toolCallId store for compacted tool parts.
//
// This is the persistence backend behind `createToolCompactor()`. It REPLACES the old
// selective audit table: instead of recording the rare lossy phases (which left the
// table empty on normal tasks), it stores the COMPACTED FORM of a tool output keyed by
// toolCallId — so the in-loop layer no longer needs in-memory pending/applied Maps +
// `serialize()` / `inFlightTurn` to survive crash / HITL / SW restart.
//
// Why keyed by toolCallId: unlike message ids (which `toUIMessages` re-mints), a
// toolCallId lives in message content and survives the ModelMessage round-trip
// (`model-to-ui.ts:255`), so it is a STABLE durable key available in-loop. That is what
// lets tool-compaction state live in a durable store instead of ephemeral memory.
//
// Upsert semantics on (taskId, toolCallId) — compact once, read many; re-compacting
// the same call overwrites.
// ============================================================================

/** A stored compacted tool output. `payload` is the compacted ToolPart, written verbatim. */
export interface StoredToolCompaction {
  toolCallId: string;
  toolName: string;
  /** The compacted tool part (a AppMessagePart tool part). Stored as JSON, read back as-is. */
  payload: unknown;
  rawTokens: number | null;
  compactedTokens: number | null;
  /** Retrieval URI for the offloaded raw I/O (the offload write path, `toolOffloadPath`); null if not offloaded. */
  offloadRef: string | null;
  /** Which compaction strategy the tool used — `trim` (deterministic slice) / `llm` (model summary) /
   *  `drop` (tool declared the output disposable → index card + offload). Audit/traceability; null for
   *  rows written before the column existed. */
  method: "trim" | "llm" | "drop" | null;
}

export interface ToolCompactionRepository {
  /** Upsert by (taskId, toolCallId). Re-compacting the same call overwrites the stored form. */
  put(taskId: string, entry: StoredToolCompaction): Promise<void>;
  /** Read the stored compaction for a tool call; `null` if it was never compacted. */
  find(taskId: string, toolCallId: string): Promise<StoredToolCompaction | null>;
}

// ============================================================================
// Snapshot Repository — durable backend for the content-addressed snapshot ledger.
//
// Task-scoped, keyed by string (part `addressKey` / `summary:*` / the fixed `meta:anchor`).
// Backs `createSnapshotStore()` so replay survives across turns. PG / SQLite implement it
// against one unified table at the composition root; the store only depends on this interface,
// so isolated paths (subagent / chat / benchmark / test) omit it and degrade to in-memory.
//
// `SnapshotEntry` (the persisted shape) is the agent-runtime data model imported above — the
// store, reducers and finalize all speak it, so it stays in `snapshot-store.ts`.
// ============================================================================

export interface SnapshotRepository {
  /** 某任务的全部 entry —— 用于 `load()` 时预热 store。 */
  list(taskId: string): Promise<Array<{ key: string; entry: SnapshotEntry }>>;
  /** 插入或覆盖一个 entry(单调升级会覆盖某 part 的旧形态)。 */
  put(taskId: string, key: string, entry: SnapshotEntry): Promise<void>;
}
