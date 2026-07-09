import path from "path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { app } from "electron";

import * as schema from "./schemas";
import { seedModels } from "./seed";

export function initDatabase() {
  const dbPath = path.join(app.getPath("userData"), "zapvol.db");
  const sqlite = new Database(dbPath);

  // Enable WAL mode for better concurrent performance
  sqlite.pragma("journal_mode = WAL");

  // Create tables
  sqlite.exec(`
 CREATE TABLE IF NOT EXISTS agent (
 id TEXT PRIMARY KEY,
 slug TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 description TEXT,
 avatar TEXT,
 model_id TEXT,
 instructions TEXT,
 tools TEXT,
 config TEXT,
 is_builtin INTEGER NOT NULL DEFAULT 0,
 is_active INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE TABLE IF NOT EXISTS chat_conversation (
 id TEXT PRIMARY KEY,
 type TEXT NOT NULL DEFAULT 'direct',
 name TEXT,
 avatar TEXT,
 agent_id TEXT,
 last_message_content TEXT,
 last_message_at INTEGER,
 last_message_sender_type TEXT,
 last_message_sender_id TEXT,
 is_pinned INTEGER NOT NULL DEFAULT 0,
 is_archived INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE TABLE IF NOT EXISTS chat_message (
 id TEXT PRIMARY KEY,
 conversation_id TEXT NOT NULL,
 sender_type TEXT NOT NULL,
 sender_id TEXT,
 parts TEXT,
 metadata TEXT,
 status TEXT NOT NULL DEFAULT 'completed',
 is_deleted INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS chat_message_conversation_idx ON chat_message (conversation_id, created_at);

 CREATE TABLE IF NOT EXISTS project (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 description TEXT,
 color TEXT,
 icon TEXT,
 is_archived INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE TABLE IF NOT EXISTS user_profile (
 id TEXT PRIMARY KEY,
 email TEXT NOT NULL,
 username TEXT,
 name TEXT,
 avatar TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE TABLE IF NOT EXISTS mcp_server (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL UNIQUE,
 display_name TEXT NOT NULL,
 description TEXT,
 icon TEXT,
 transport_type TEXT NOT NULL,
 transport TEXT,
 scope TEXT NOT NULL DEFAULT 'user',
 enabled INTEGER NOT NULL DEFAULT 1,
 sort_order INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE TABLE IF NOT EXISTS mcp_server_tool (
 id TEXT PRIMARY KEY,
 server_id TEXT NOT NULL,
 name TEXT NOT NULL,
 description TEXT,
 input_schema TEXT,
 category TEXT,
 discovered_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS mcp_server_tool_server_idx ON mcp_server_tool (server_id);

 CREATE TABLE IF NOT EXISTS mcp_tool_setting (
 id TEXT PRIMARY KEY,
 server_id TEXT NOT NULL,
 tool_name TEXT NOT NULL,
 permission TEXT NOT NULL DEFAULT 'ask',
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS mcp_tool_setting_server_idx ON mcp_tool_setting (server_id, tool_name);

 CREATE TABLE IF NOT EXISTS api_key (
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL UNIQUE,
 encrypted_key TEXT NOT NULL,
 base_url TEXT,
 enabled INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE TABLE IF NOT EXISTS task (
 id TEXT PRIMARY KEY,
 title TEXT,
 message_count INTEGER NOT NULL DEFAULT 0,
 is_active INTEGER NOT NULL DEFAULT 1,
 is_pinned INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 last_message_at INTEGER,
 project_id TEXT
 );

 CREATE TABLE IF NOT EXISTS message (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL,
 role TEXT NOT NULL,
 parts TEXT,
 metadata TEXT,
 feedback TEXT,
 sequence_number INTEGER NOT NULL,
 created_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS message_task_sequence_idx ON message (task_id, sequence_number);

 CREATE TABLE IF NOT EXISTS schedule (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 project_id TEXT,
 name TEXT NOT NULL,
 kind TEXT NOT NULL DEFAULT 'new_task',
 agent_id TEXT NOT NULL,
 prompt TEXT NOT NULL,
 model_id TEXT,
 cron_expr TEXT NOT NULL,
 cron_preset TEXT NOT NULL,
 cron_preset_data TEXT,
 timezone TEXT NOT NULL,
 enabled INTEGER NOT NULL DEFAULT 1,
 next_run_at INTEGER NOT NULL,
 last_run_at INTEGER,
 last_status TEXT,
 last_task_id TEXT,
 last_error TEXT,
 failure_count INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS schedule_enabled_next_run_at_idx ON schedule (enabled, next_run_at);

 CREATE TABLE IF NOT EXISTS schedule_run (
 id TEXT PRIMARY KEY,
 schedule_id TEXT NOT NULL,
 ran_at INTEGER NOT NULL,
 status TEXT NOT NULL,
 task_id TEXT,
 error_message TEXT
 );

 CREATE INDEX IF NOT EXISTS schedule_run_schedule_id_ran_at_idx ON schedule_run (schedule_id, ran_at);

 CREATE TABLE IF NOT EXISTS user_skill_setting (
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,
 source TEXT NOT NULL DEFAULT 'user',
 enabled INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS user_skill_setting_name_source_idx ON user_skill_setting (name, source);

 CREATE TABLE IF NOT EXISTS kanban_board (
 id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL,
 name TEXT NOT NULL,
 template_key TEXT,
 fields TEXT NOT NULL,
 column_field_key TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS kanban_board_owner_id_idx ON kanban_board (owner_id);

 CREATE TABLE IF NOT EXISTS kanban_card (
 id TEXT PRIMARY KEY,
 board_id TEXT NOT NULL,
 title TEXT NOT NULL,
 description TEXT,
 field_values TEXT NOT NULL,
 position INTEGER NOT NULL DEFAULT 0,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS kanban_card_board_id_idx ON kanban_card (board_id);
 CREATE INDEX IF NOT EXISTS kanban_card_board_position_idx ON kanban_card (board_id, position);

 -- compaction: data table + extraction-job state + tool audit
 CREATE TABLE IF NOT EXISTS task_compaction (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 task_id TEXT NOT NULL,
 assistant_id TEXT NOT NULL,
 payload TEXT NOT NULL,
 fallback_tier TEXT,
 input_tokens INTEGER,
 output_tokens INTEGER,
 cached_input_tokens INTEGER,
 model_id TEXT,
 created_at INTEGER NOT NULL
 );

 -- Hot path: findLatestSummary reads the highest id per task.
 CREATE INDEX IF NOT EXISTS task_compaction_latest_idx
 ON task_compaction (task_id, id);

 CREATE TABLE IF NOT EXISTS task_compaction_log (
 task_id TEXT NOT NULL,
 assistant_id TEXT NOT NULL,
 status TEXT NOT NULL,
 fallback_tier TEXT,
 enqueued_at INTEGER NOT NULL,
 processing_at INTEGER,
 completed_at INTEGER,
 attempt_count INTEGER NOT NULL DEFAULT 0,
 error TEXT
 );

 -- Composite uniqueness = idempotency lock — backs upsertJob's ON CONFLICT DO NOTHING.
 CREATE UNIQUE INDEX IF NOT EXISTS task_compaction_log_pk
 ON task_compaction_log (task_id, assistant_id);
 -- Ops queries only — partial index avoids bloating the table.
 CREATE INDEX IF NOT EXISTS task_compaction_log_audit_idx
 ON task_compaction_log (status, processing_at)
 WHERE status IN ('processing','failed');

 CREATE TABLE IF NOT EXISTS task_tool_compaction (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 task_id TEXT NOT NULL,
 tool_call_id TEXT NOT NULL,
 tool_name TEXT NOT NULL,
 payload TEXT NOT NULL,
 raw_tokens INTEGER,
 compacted_tokens INTEGER,
 offload_ref TEXT,
 method TEXT,
 created_at INTEGER NOT NULL
 );

 -- Store key (task_id, tool_call_id) — upsert lands here (ON CONFLICT DO UPDATE).
 CREATE UNIQUE INDEX IF NOT EXISTS task_tool_compaction_key_idx
 ON task_tool_compaction (task_id, tool_call_id);

 -- v3 content-addressed snapshot store (part reductions + advancing summaries).
 CREATE TABLE IF NOT EXISTS task_compaction_snapshot (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 task_id TEXT NOT NULL,
 key TEXT NOT NULL,
 entry TEXT NOT NULL,
 created_at INTEGER NOT NULL
 );

 -- Store key (task_id, key) — upsert lands here (ON CONFLICT DO UPDATE).
 CREATE UNIQUE INDEX IF NOT EXISTS task_compaction_snapshot_key_idx
 ON task_compaction_snapshot (task_id, key);

 CREATE TABLE IF NOT EXISTS model (
 id TEXT PRIMARY KEY,
 slug TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 description TEXT,
 provider TEXT NOT NULL,
 providers TEXT NOT NULL DEFAULT '[]',
 context_window INTEGER NOT NULL DEFAULT 128000,
 max_output INTEGER NOT NULL DEFAULT 4096,
 input_price REAL NOT NULL DEFAULT 0,
 output_price REAL NOT NULL DEFAULT 0,
 threshold REAL NOT NULL DEFAULT 0.8,
 min_tier TEXT NOT NULL DEFAULT 'pro',
 capabilities TEXT NOT NULL DEFAULT '{}',
 enabled INTEGER NOT NULL DEFAULT 1,
 sort_order INTEGER NOT NULL DEFAULT 0
 );
 `);

  // Migrations — add columns that may not exist in older databases
  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN metadata TEXT`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE schedule ADD COLUMN last_error TEXT`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN awaiting_user_input_at INTEGER`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN model_slug TEXT`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN model_provider TEXT`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN approval_mode TEXT`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN compaction_engine TEXT`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN last_finish_reason TEXT`);
  } catch {
    // Column already exists
  }

  // Add 👍/👎 feedback column to the message table (parity with PG task_message.feedback).
  // Cover both historical table names — the drizzle schema targets `task_message`,
  // while older DBs may still hold the legacy `message` table.
  try {
    sqlite.exec(`ALTER TABLE message ADD COLUMN feedback TEXT`);
  } catch {
    // Column already exists or table absent under this name
  }
  try {
    sqlite.exec(`ALTER TABLE task_message ADD COLUMN feedback TEXT`);
  } catch {
    // Column already exists or table absent under this name
  }

  // Drop legacy agent.emoji column if present (icon presets removed in favor of image avatars)
  try {
    sqlite.exec(`ALTER TABLE agent DROP COLUMN emoji`);
  } catch {
    // Column already absent
  }

  // Rename legacy user_skill → user_skill_setting (idempotent)
  try {
    sqlite.exec(`ALTER TABLE user_skill RENAME TO user_skill_setting`);
    sqlite.exec(`DROP INDEX IF EXISTS user_skill_name_source_idx`);
    sqlite.exec(`CREATE INDEX IF NOT EXISTS user_skill_setting_name_source_idx ON user_skill_setting (name, source)`);
  } catch {
    // Already renamed
  }

  // Migrate task_compaction_active_idx to the correct partial-WHERE clause,
  // and rename the PK column from entry_id → id if necessary. Cheap on SQLite
  // for an empty / small task_compaction table; safe to re-run.
  try {
    sqlite.exec(`ALTER TABLE task_compaction RENAME COLUMN entry_id TO id`);
  } catch {
    // Column already named id (or table doesn't exist yet)
  }
  try {
    sqlite.exec(`DROP INDEX IF EXISTS task_compaction_active_idx`);
    sqlite.exec(`CREATE INDEX IF NOT EXISTS task_compaction_active_idx
 ON task_compaction (task_id, id)
 WHERE superseded_at IS NULL`);
  } catch {
    // task_compaction table doesn't exist yet (will be created above)
  }
  // Drop the per-summarization entry counters from task_compaction_log — a decision-log-era
  // vestige (rolling commits one cumulative summary per summarization, never add/superseded
  // "entries"; the columns were only ever NULL). Cover every name an existing DB may
  // hold: the renamed form and the pre-rename `entries_*` form.
  for (const col of ["added_entry_count", "superseded_entry_count", "entries_added", "entries_superseded"]) {
    try {
      sqlite.exec(`ALTER TABLE task_compaction_log DROP COLUMN ${col}`);
    } catch {
      // Column doesn't exist (already dropped / never existed / table absent)
    }
  }
  try {
    sqlite.exec(`ALTER TABLE task_tool_compaction RENAME COLUMN event_id TO id`);
  } catch {
    // Already renamed (or table doesn't exist yet)
  }

  // task_tool_compaction token columns lose the redundant `_count` suffix + gain `method`
  // (compaction strategy: trim/llm, for audit). Idempotent — each ALTER throws if already applied.
  try {
    sqlite.exec(`ALTER TABLE task_tool_compaction RENAME COLUMN raw_token_count TO raw_tokens`);
  } catch {
    // Already renamed (or table absent on a fresh DB — CREATE TABLE above has the new name)
  }
  try {
    sqlite.exec(`ALTER TABLE task_tool_compaction RENAME COLUMN compacted_token_count TO compacted_tokens`);
  } catch {
    // Already renamed (or table absent)
  }
  try {
    sqlite.exec(`ALTER TABLE task_tool_compaction ADD COLUMN method TEXT`);
  } catch {
    // Column already exists (or table absent)
  }

  // Compaction usage columns (cost accounting) — added to existing DBs. Idempotent:
  // ADD COLUMN throws if the column already exists; swallow per-column.
  for (const col of ["input_tokens INTEGER", "output_tokens INTEGER", "cached_input_tokens INTEGER", "model_id TEXT"]) {
    try {
      sqlite.exec(`ALTER TABLE task_compaction ADD COLUMN ${col}`);
    } catch {
      // Column already exists (or table absent on a fresh DB — CREATE TABLE above has it)
    }
  }

  // Concept rename: compaction engine "isolated" → "segmented". The value is bound at
  // task creation and drives the read/write path; a stale 'isolated' would fall back to
  // the rolling read path and mis-read per-turn summary rows. Idempotent; no-op on a
  // fresh DB or when no task used the per-turn engine.
  try {
    sqlite.exec(`UPDATE task SET compaction_engine = 'segmented' WHERE compaction_engine = 'isolated'`);
  } catch {
    // task table / column absent — nothing to migrate
  }

  // Naming rename: engine kinds now name the summary-unit granularity —
  // `rolling` → `turn`, `v3` → `part`. `rolling` is the default anyway (a stale value
  // still resolves via the engine switch's `default`), but `v3` MUST migrate so a
  // part-bound task keeps reading its `task_compaction_snapshot` store rather than
  // silently falling to the turn read path. Idempotent; no-op on a fresh DB.
  try {
    sqlite.exec(`UPDATE task SET compaction_engine = 'turn' WHERE compaction_engine = 'rolling'`);
    sqlite.exec(`UPDATE task SET compaction_engine = 'part' WHERE compaction_engine = 'v3'`);
  } catch {
    // task table / column absent — nothing to migrate
  }

  // v2 engine retired: `segmented` (and legacy `isolated`) tasks can no longer read their
  // per-turn task_compaction rows — the surviving `turn` read path would mis-read those
  // per-turn summaries as one cumulative summary. Route to `part`, whose
  // task_compaction_snapshot store these tasks never wrote to → a clean reset (compaction
  // rebuilds from raw; the stale task_compaction rows go unread). Runs after the
  // isolated→segmented rename above so both collapse here. Idempotent; ~0% rollout → usually
  // zero rows.
  try {
    sqlite.exec(`UPDATE task SET compaction_engine = 'part' WHERE compaction_engine IN ('segmented', 'isolated')`);
  } catch {
    // task table / column absent — nothing to migrate
  }

  // Seed default models
  seedModels(sqlite);

  return drizzle(sqlite, { schema });
}
