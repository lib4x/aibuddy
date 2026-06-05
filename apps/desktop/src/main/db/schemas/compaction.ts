import { isNull } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

// ============================================================================
// task_compaction —— compacted conversation context (decision-log data table)
//
// SQLite mirror of the PG table. `id` is INTEGER PK (rowid); epoch-ms
// timestamps as INTEGER. Schema is umbrella-level (compaction); content JSONB
// carries the current strategy (decision-log: CompactionEntry rows).
//
// See `.claude/design/compaction-decision-log.md` §4.1.
// ============================================================================

export const taskCompaction = sqliteTable(
  "task_compaction",
  {
    // ─── Scope keys ──────────────────────────────────────────────────────
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: text("task_id").notNull(),
    /** Provenance: assistant message id of the turn this entry was extracted from. */
    assistantId: text("assistant_id").notNull(),

    // ─── Payload ─────────────────────────────────────────────────────────
    entryType: text("entry_type").notNull(),
    /** JSON-encoded EntryContent; validated by Zod on read. */
    content: text("content").notNull(),
    confidence: text("confidence").notNull().default("high"),
    /** Epoch ms. */
    addedAt: integer("added_at").notNull(),

    // ─── Supersession ────────────────────────────────────────────────────
    // FK column name keeps the `entry_id` suffix — describes "which entry
    // superseded this one", points at task_compaction.id.
    supersededByEntryId: integer("superseded_by_entry_id"),
    supersededAt: integer("superseded_at"),
    supersededReason: text("superseded_reason"),
  },
  (t) => [
    // Hot path: every prefix build hits this — partial index on supersededAt
    // (authoritative retirement signal) keeps it lean.
    index("task_compaction_active_idx").on(t.taskId, t.id).where(isNull(t.supersededAt)),
    index("task_compaction_by_type_idx").on(t.taskId, t.entryType, t.addedAt),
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
// task_tool_compaction —— step-level tool compaction audit trail
// ============================================================================

export const taskToolCompaction = sqliteTable(
  "task_tool_compaction",
  {
    // ─── Scope keys ──────────────────────────────────────────────────────
    id: integer("id").primaryKey({ autoIncrement: true }),
    taskId: text("task_id").notNull(),
    /** Null when event fires inside an in-flight turn (no assistant id yet). */
    assistantId: text("assistant_id"),
    toolCallId: text("tool_call_id").notNull(),

    // ─── Payload ─────────────────────────────────────────────────────────
    toolName: text("tool_name").notNull(),
    phase: text("phase").notNull(),
    fallbackTier: text("fallback_tier"),
    rawTokenCount: integer("raw_token_count"),
    compactedTokenCount: integer("compacted_token_count"),
    offloadRef: text("offload_ref"),
    occurredAt: integer("occurred_at").notNull(),
  },
  (t) => [
    uniqueIndex("task_tool_compaction_dedupe_idx").on(t.taskId, t.toolCallId, t.phase),
    index("task_tool_compaction_by_task_idx").on(t.taskId, t.occurredAt),
    index("task_tool_compaction_by_phase_idx").on(t.phase, t.occurredAt),
  ],
);
