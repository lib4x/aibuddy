/**
 * Tool Compaction Repository — durable, per-toolCallId store for compacted tool parts.
 *
 * This is the persistence backend behind `createToolCompactor()`. It REPLACES the old
 * selective audit table: instead of recording the rare lossy phases (which left the
 * table empty on normal tasks), it stores the COMPACTED FORM of a tool output keyed by
 * toolCallId — so the in-loop layer no longer needs in-memory pending/applied Maps +
 * `serialize()` / `inFlightTurn` to survive crash / HITL / SW restart.
 *
 * Why keyed by toolCallId: unlike message ids (which `toUIMessages` re-mints), a
 * toolCallId lives in message content and survives the ModelMessage round-trip
 * (`model-to-ui.ts:255`), so it is a STABLE durable key available in-loop. That is what
 * lets tool-compaction state live in a durable store instead of ephemeral memory.
 *
 * Upsert semantics on (taskId, toolCallId) — compact once, read many; re-compacting
 * the same call overwrites.
 */

/** A stored compacted tool output. `payload` is the compacted ToolPart, written verbatim. */
export interface StoredToolCompaction {
  toolCallId: string;
  toolName: string;
  /** The compacted tool part (a AppMessagePart tool part). Stored as JSON, read back as-is. */
  payload: unknown;
  rawTokens: number | null;
  compactedTokens: number | null;
  /** Retrieval URI for the offloaded raw I/O (ToolDataStore.write result); null if not offloaded. */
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
