import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// ============================================================================
// task_compaction —— rolling summary data table
//
// SQLite mirror of the PG table. `id` is INTEGER PK (rowid); epoch-ms
// timestamps as INTEGER; `payload` is a JSON-encoded RollingSummaryPayload.
// One row per summarization; latest = current.
//
// INVARIANT — one taskId, one engine for life. This table is the ROLLING engine's
// store (v3 keeps its checkpoints in `task_compaction_snapshot`); switching a task's
// engine mid-life would orphan its history. See the PG schema comment for the full
// rationale.
// ============================================================================

export const taskCompaction = sqliteTable(
  "task_compaction",
  {
    // ─── Scope keys ──────────────────────────────────────────────────────
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: text("task_id").notNull(),
    /** The assistant turn this rolling generation covers through (inclusive). */
    assistantId: text("assistant_id").notNull(),

    // ─── Payload ─────────────────────────────────────────────────────────
    /** JSON-encoded RollingSummaryPayload; parsed + Zod-validated on read. */
    payload: text("payload").notNull(),
    /** primary | fallback | heuristic. */
    fallbackTier: text("fallback_tier"),
    // ─── Compaction-model usage (cost accounting; raw tokens, cost derived on read) ─────
    // All null on the heuristic floor. `cached_input_tokens` separate (≈0.1× price); `model_id`
    // because per-model price differs.
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    modelId: text("model_id"),
    /** Epoch ms. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    // Hot path: findLatestSummary reads the highest id per task.
    index("task_compaction_latest_idx").on(t.taskId, t.id),
  ],
);

// ============================================================================
// task_compaction_log —— extraction job state (compaction process table)
// ============================================================================

export const taskCompactionLog = sqliteTable(
  "task_compaction_log",
  {
    taskId: text("task_id").notNull(),
    /** Which turn's extraction this row represents. */
    assistantId: text("assistant_id").notNull(),
    status: text("status").notNull(),
    fallbackTier: text("fallback_tier"),
    enqueuedAt: integer("enqueued_at").notNull(),
    processingAt: integer("processing_at"),
    completedAt: integer("completed_at"),
    attemptCount: integer("attempt_count").notNull().default(0),
    error: text("error"),
  },
  (t) => [
    uniqueIndex("task_compaction_log_pk").on(t.taskId, t.assistantId),
    index("task_compaction_log_audit_idx").on(t.status, t.processingAt),
  ],
);

// ============================================================================
// task_tool_compaction —— durable per-toolCallId compacted-tool-part store
//
// SQLite mirror of the PG store. Keyed by (task_id, tool_call_id); `payload` is a
// JSON-encoded compacted ToolPart. Backs createToolCompactor.
// ============================================================================

export const taskToolCompaction = sqliteTable(
  "task_tool_compaction",
  {
    // ─── Scope keys ──────────────────────────────────────────────────────
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: text("task_id").notNull(),
    toolCallId: text("tool_call_id").notNull(),

    // ─── Payload ─────────────────────────────────────────────────────────
    toolName: text("tool_name").notNull(),
    /** JSON-encoded compacted ToolPart; parsed on read. */
    payload: text("payload").notNull(),
    rawTokens: integer("raw_tokens"),
    compactedTokens: integer("compacted_tokens"),
    offloadRef: text("offload_ref"),
    /** Compaction strategy the tool used (`trim` / `llm`); audit/traceability, null on old rows. */
    method: text("method"),
    /** Epoch ms. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    // Store key — upsert lands here (ON CONFLICT DO UPDATE).
    uniqueIndex("task_tool_compaction_key_idx").on(t.taskId, t.toolCallId),
  ],
);

// ============================================================================
// task_compaction_snapshot —— durable content-addressed store for the v3 engine
//
// SQLite mirror of the PG store. Keyed by (task_id, key); `entry` is a JSON-encoded
// SnapshotEntry (part | summary), parsed back on load(). Backs createSnapshotStore →
// v3 cross-turn restore. See the PG schema comment for the full rationale.
// ============================================================================

export const taskCompactionSnapshot = sqliteTable(
  "task_compaction_snapshot",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: text("task_id").notNull(),
    /** Store key: a part addressKey (`t:*`/`c:*`/`p:*`) or `summary:<coverage>`. */
    key: text("key").notNull(),
    /** JSON-encoded SnapshotEntry; parsed on read. */
    entry: text("entry").notNull(),
    /** Epoch ms. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    // Store key — upsert lands here (ON CONFLICT DO UPDATE); also the list() scan key.
    uniqueIndex("task_compaction_snapshot_key_idx").on(t.taskId, t.key),
  ],
);
