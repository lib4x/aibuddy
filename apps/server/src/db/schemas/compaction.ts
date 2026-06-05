import { isNull, relations, sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { task } from "./task";

// ============================================================================
// task_compaction —— compacted conversation context (decision-log data table)
//
// Schema is umbrella-level (compaction); the JSONB content carries the
// current strategy (decision-log: CompactionEntry rows with entry_type
// discriminator). Future strategies can change the content shape without
// renaming the table.
//
// See `.claude/design/compaction-decision-log.md` §4.1.
// ============================================================================

export const taskCompaction = pgTable(
  "task_compaction",
  {
    // ─── Scope keys (id + foreign anchors first) ─────────────────────────
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** Provenance: assistant message id of the turn this entry was extracted from. */
    assistantId: text("assistant_id").notNull(),

    // ─── Payload ─────────────────────────────────────────────────────────
    /** EntryType union — validated at the application layer + raw-SQL CHECK constraint. */
    entryType: text("entry_type").notNull(),
    /** EntryContent — shape narrowed by entryType, validated by Zod on read. */
    content: jsonb("content").notNull(),
    confidence: text("confidence").notNull().default("high"),
    addedAt: timestamp("added_at").defaultNow().notNull(),

    // ─── Supersession (explicit invalidation; never deleted) ─────────────
    // FK column name keeps the `entry_id` suffix — describes "which entry
    // superseded this one", points at task_compaction.id.
    supersededByEntryId: bigint("superseded_by_entry_id", { mode: "number" }),
    supersededAt: timestamp("superseded_at"),
    supersededReason: text("superseded_reason"),
  },
  (t) => [
    // Hot path: every prefix build hits this — partial index keeps it lean.
    // Filter on supersededAt (authoritative retirement signal) so the partial
    // index matches findActiveEntries' query predicate. See migration 0010.
    index("task_compaction_active_idx").on(t.taskId, t.id).where(isNull(t.supersededAt)),
    index("task_compaction_by_type_idx").on(t.taskId, t.entryType, t.addedAt),
  ],
);

// ============================================================================
// task_compaction_log —— extraction job state (compaction process table)
//
// One row per (taskId, assistantId) representing the extraction worker's
// progress on a completed turn. Lifecycle: pending → processing → ready|failed.
//
// See `.claude/design/compaction-decision-log.md` §4.2.
// ============================================================================

export const taskCompactionLog = pgTable(
  "task_compaction_log",
  {
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** Which turn's extraction this row represents. */
    assistantId: text("assistant_id").notNull(),

    status: text("status").notNull(),
    fallbackTier: text("fallback_tier"),

    enqueuedAt: timestamp("enqueued_at").defaultNow().notNull(),
    processingAt: timestamp("processing_at"),
    completedAt: timestamp("completed_at"),
    attemptCount: integer("attempt_count").default(0).notNull(),
    error: text("error"),

    addedEntryCount: integer("added_entry_count"),
    supersededEntryCount: integer("superseded_entry_count"),
  },
  (t) => [
    // Composite PK = the idempotency lock — backs upsertJob's ON CONFLICT DO NOTHING.
    uniqueIndex("task_compaction_log_pk").on(t.taskId, t.assistantId),
    // Ops queries only — narrow partial index to avoid bloating the table.
    index("task_compaction_log_audit_idx")
      .on(t.status, t.processingAt)
      .where(sql`${t.status} IN ('processing', 'failed')`),
  ],
);

// ============================================================================
// task_tool_compaction —— step-level tool compaction audit trail
//
// Every recorded phase is tool-scoped (carries tool_call_id + tool_name).
// Selective recording: phase3_lazy_compact / phase5a_drop / phase5b_breach /
// supersession only. UNIQUE(task_id, tool_call_id, phase) ensures the same
// tool + phase never double-records on retry.
//
// See `.claude/design/compaction-decision-log.md` §4.3.
// ============================================================================

export const taskToolCompaction = pgTable(
  "task_tool_compaction",
  {
    // ─── Scope keys ──────────────────────────────────────────────────────
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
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
    occurredAt: timestamp("occurred_at").defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("task_tool_compaction_dedupe_idx").on(t.taskId, t.toolCallId, t.phase),
    index("task_tool_compaction_by_task_idx").on(t.taskId, t.occurredAt),
    index("task_tool_compaction_by_phase_idx").on(t.phase, t.occurredAt),
  ],
);

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const taskCompactionRelations = relations(taskCompaction, ({ one }) => ({
  task: one(task, { fields: [taskCompaction.taskId], references: [task.id] }),
}));

export const taskCompactionLogRelations = relations(taskCompactionLog, ({ one }) => ({
  task: one(task, { fields: [taskCompactionLog.taskId], references: [task.id] }),
}));

export const taskToolCompactionRelations = relations(taskToolCompaction, ({ one }) => ({
  task: one(task, { fields: [taskToolCompaction.taskId], references: [task.id] }),
}));
