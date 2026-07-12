import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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
