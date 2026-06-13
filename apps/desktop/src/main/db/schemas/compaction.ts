import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// ============================================================================
// task_compaction —— rolling summary (V6 data table)
//
// SQLite mirror of the PG table. `id` is INTEGER PK (rowid); epoch-ms
// timestamps as INTEGER; `payload` is a JSON-encoded RollingSummaryPayload
// (§3.1), parsed + Zod-validated on read. One row per fold; latest = current.
//
// Reshaped from the decision-log entry table. See
// `.claude/design/compaction-v6-rolling.md` §3, §3.1.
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
    /** Epoch ms. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    // Hot path: findLatestReadySummary reads the highest id per task.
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
    addedEntryCount: integer("added_entry_count"),
    supersededEntryCount: integer("superseded_entry_count"),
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
// JSON-encoded compacted ToolPart. Backs createToolCompactor — reshaped from the old
// selective audit trail (phase / occurred_at dropped). See
// `.claude/design/compaction-v6-rolling.md`.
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
    rawTokenCount: integer("raw_token_count"),
    compactedTokenCount: integer("compacted_token_count"),
    offloadRef: text("offload_ref"),
    /** Epoch ms. */
    createdAt: integer("created_at").notNull(),
  },
  (t) => [
    // Store key — upsert lands here (ON CONFLICT DO UPDATE).
    uniqueIndex("task_tool_compaction_key_idx").on(t.taskId, t.toolCallId),
  ],
);
