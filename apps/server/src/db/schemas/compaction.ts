import { relations, sql } from "drizzle-orm";
import { bigserial, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import { task } from "./task";

// ============================================================================
// task_compaction —— rolling summary (V6 data table)
//
// One row per fold = one cumulative rolling-summary generation, anchored at the
// last folded assistant message. Append-only — the latest row (highest `id`) is
// the current summary. The JSONB `payload` is `RollingSummaryPayload`:
// { summary (CC-style narrative), touched[] (deterministic recovery map) } (§3.1).
//
// Reshaped from the decision-log entry table (entry_type/content/supersession
// dropped). See `.claude/design/compaction-v6-rolling.md` §3, §3.1.
// ============================================================================

export const taskCompaction = pgTable(
  "task_compaction",
  {
    // ─── Scope keys (id + foreign anchors first) ─────────────────────────
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** The assistant turn this rolling generation covers through (inclusive). */
    assistantId: text("assistant_id").notNull(),

    // ─── Payload ─────────────────────────────────────────────────────────
    /** RollingSummaryPayload — validated by Zod (rollingSummaryPayloadSchema) on read. */
    payload: jsonb("payload").notNull(),
    /** Which fallback tier produced this fold (primary | fallback | heuristic). */
    fallbackTier: text("fallback_tier"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    // Hot path: findLatestReadySummary reads the highest id per task.
    index("task_compaction_latest_idx").on(t.taskId, t.id),
  ],
);

// ============================================================================
// task_compaction_log —— extraction job state (compaction process table)
//
// One row per (taskId, assistantId) representing the extraction worker's
// progress on a completed turn. Lifecycle: pending → processing → ready|failed.
//
// See `.claude/design/compaction-v6-rolling.md` §4.2.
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
// task_tool_compaction —— durable per-toolCallId compacted-tool-part store
//
// One row per compacted tool call, keyed by (task_id, tool_call_id). Backs
// `createToolCompactor`: the JSONB `payload` holds the compacted ToolPart written
// verbatim, so the in-loop layer reads it back instead of holding in-memory
// pending/applied Maps that need serialize()/inFlightTurn to survive crash/HITL.
//
// Reshaped from the old selective audit trail (phase / occurred_at dropped); the
// store key is now (task_id, tool_call_id) with upsert semantics — re-compacting the
// same call overwrites. See `.claude/design/compaction-v6-rolling.md`.
// ============================================================================

export const taskToolCompaction = pgTable(
  "task_tool_compaction",
  {
    // ─── Scope keys ──────────────────────────────────────────────────────
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    toolCallId: text("tool_call_id").notNull(),

    // ─── Payload ─────────────────────────────────────────────────────────
    toolName: text("tool_name").notNull(),
    /** The compacted ToolPart, stored verbatim. Read back as-is by createToolCompactor. */
    payload: jsonb("payload").notNull(),
    rawTokenCount: integer("raw_token_count"),
    compactedTokenCount: integer("compacted_token_count"),
    offloadRef: text("offload_ref"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    // Store key — upsert lands here (ON CONFLICT DO UPDATE).
    uniqueIndex("task_tool_compaction_key_idx").on(t.taskId, t.toolCallId),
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
