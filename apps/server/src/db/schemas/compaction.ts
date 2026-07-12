import { relations } from "drizzle-orm";
import { bigserial, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

import type { CompactionEval } from "@zapvol/common";

import { task } from "./task";

// ============================================================================
// task_tool_compaction —— durable per-toolCallId compacted-tool-part store
//
// One row per compacted tool call, keyed by (task_id, tool_call_id). Backs
// `createToolCompactor`: the JSONB `payload` holds the compacted ToolPart written
// verbatim, so the in-loop layer reads it back instead of holding in-memory
// pending/applied Maps that need serialize()/inFlightTurn to survive crash/HITL.
//
// The store key is (task_id, tool_call_id) with upsert semantics — re-compacting
// the same call overwrites.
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
    rawTokens: integer("raw_tokens"),
    compactedTokens: integer("compacted_tokens"),
    offloadRef: text("offload_ref"),
    /** Compaction strategy the tool used (`trim` / `llm`); audit/traceability, null on old rows. */
    method: text("method"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    // Store key — upsert lands here (ON CONFLICT DO UPDATE).
    uniqueIndex("task_tool_compaction_key_idx").on(t.taskId, t.toolCallId),
  ],
);

// ============================================================================
// task_compaction_snapshot —— durable content-addressed store for the v3 engine
//
// One row per stored reduction, keyed by (task_id, key). `key` is either a part
// addressKey (`t:*` / `c:*` / `p:*`) or a summary key (`summary:<coverage>`); the
// JSONB `entry` is the full SnapshotEntry (a PartSnapshot or SummarySnapshot),
// written verbatim and read back as-is. This is what makes v3's restore work
// ACROSS turns — the engine is per-turn, but `store.load()` re-reads all rows each
// turn, so previously-minted summaries / tool-compacts / drop-pointers survive.
//
// Content-addressed + append/overwrite by key (upsert): monotonic escalation
// (a part's shrink → drop) overwrites its prior form; re-derivation is idempotent.
// Kept intentionally lean — no denormalized `kind`/token columns; those live inside
// `entry` and are read back from it (store-raw-derive-on-read).
// ============================================================================

export const taskCompactionSnapshot = pgTable(
  "task_compaction_snapshot",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** Store key: a part addressKey (`t:*`/`c:*`/`p:*`) or `summary:<coverage>`. */
    key: text("key").notNull(),
    /** The full SnapshotEntry (part | summary), written verbatim; read back as-is. */
    entry: jsonb("entry").notNull(),
    /**
     * Admin-generated LLM-as-judge verdict on THIS part's compaction (the "Context compaction" tab's
     * evaluate action). Deliberately a SEPARATE column from `entry` — `entry` is the engine's content
     * cache (read on every runtime `store.load()`); this is post-hoc admin metadata, so it must not ride
     * the hot read path or pollute the content JSONB. Null until evaluated; cleared on any entry upsert
     * (re-compaction changes the content → the old verdict is stale). Only part rows ever carry one.
     */
    evalVerdict: jsonb("eval").$type<CompactionEval>(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    // Store key — upsert lands here (ON CONFLICT DO UPDATE); also the list() scan key.
    uniqueIndex("task_compaction_snapshot_key_idx").on(t.taskId, t.key),
  ],
);

// ---------------------------------------------------------------------------
// Relations
// ---------------------------------------------------------------------------

export const taskToolCompactionRelations = relations(taskToolCompaction, ({ one }) => ({
  task: one(task, { fields: [taskToolCompaction.taskId], references: [task.id] }),
}));

export const taskCompactionSnapshotRelations = relations(taskCompactionSnapshot, ({ one }) => ({
  task: one(task, { fields: [taskCompactionSnapshot.taskId], references: [task.id] }),
}));
