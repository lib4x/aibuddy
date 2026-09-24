import { existsSync, renameSync, rmSync } from "fs";
import path from "path";
import Database from "better-sqlite3-multiple-ciphers";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { app } from "electron";

import { checkSchemaConsistency } from "./assert-schema";
import * as schema from "./schemas";

type Sqlite = InstanceType<typeof Database>;

// Opens the encrypted database with `passphrase` (base64 of the vault DB key).
// A fresh file is created encrypted; an already-encrypted file opens directly.
// A legacy *plaintext* aibuddy.db (from before at-rest encryption landed) is
// migrated in place on first encrypted boot — the old file is kept as a
// `.plaintext.bak` sidecar rather than deleted.
function openEncrypted(dbPath: string, passphrase: string): Sqlite {
  const fresh = !existsSync(dbPath);
  const db = new Database(dbPath);
  // passphrase is base64 ([A-Za-z0-9+/=]) — no quote/backslash, safe to inline.
  db.pragma(`key='${passphrase}'`);
  try {
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return db;
  } catch (err) {
    db.close();
    if (fresh) throw err;
    return migratePlaintextToEncrypted(dbPath, passphrase);
  }
}

function migratePlaintextToEncrypted(dbPath: string, passphrase: string): Sqlite {
  // Confirm the existing file really is a readable plaintext DB before we touch
  // it — otherwise it's a wrong-key/corrupt situation we must not silently eat.
  const plain = new Database(dbPath);
  try {
    plain.prepare("SELECT count(*) FROM sqlite_master").get();
  } catch (err) {
    plain.close();
    throw new Error(`aibuddy.db exists but is neither plaintext nor openable with the current key: ${String(err)}`);
  }

  const encPath = `${dbPath}.enc`;
  if (existsSync(encPath)) rmSync(encPath);
  const escapedEnc = encPath.replace(/'/g, "''");
  plain.exec(`ATTACH DATABASE '${escapedEnc}' AS enc KEY '${passphrase}'`);
  plain.exec("SELECT sqlcipher_export('enc')");
  plain.exec("DETACH DATABASE enc");
  plain.close();

  renameSync(dbPath, `${dbPath}.plaintext.bak`);
  renameSync(encPath, dbPath);
  for (const suffix of ["-wal", "-shm"]) {
    const stale = `${dbPath}${suffix}`;
    if (existsSync(stale)) rmSync(stale);
  }

  const db = new Database(dbPath);
  db.pragma(`key='${passphrase}'`);
  db.prepare("SELECT count(*) FROM sqlite_master").get();
  return db;
}

export function initDatabase(passphrase: string, options: { discardExisting?: boolean } = {}) {
  const dbPath = path.join(app.getPath("userData"), "aibuddy.db");
  // The key was just re-minted (its predecessor vault was unreadable), so any
  // existing DB is encrypted under a lost key. Archive it aside and start fresh
  // rather than crashing on an un-openable file.
  if (options.discardExisting && existsSync(dbPath)) {
    renameSync(dbPath, `${dbPath}.legacy.bak`);
    for (const suffix of ["-wal", "-shm"]) {
      const stale = `${dbPath}${suffix}`;
      if (existsSync(stale)) rmSync(stale);
    }
  }
  const sqlite = openEncrypted(dbPath, passphrase);

  // Enable WAL mode for better concurrent performance
  sqlite.pragma("journal_mode = WAL");

  // Create tables
  sqlite.exec(`
 CREATE TABLE IF NOT EXISTS agent (
 id TEXT PRIMARY KEY,
 slug TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 persona TEXT,
 description TEXT,
 avatar TEXT,
 highlights TEXT,
 category TEXT,
 model_id TEXT,
 instructions TEXT,
 tools TEXT,
 config TEXT,
 owner_id TEXT,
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
 created_by TEXT,
 slug TEXT,
 description TEXT,
 topic TEXT,
 visibility TEXT,
 default_agent_id TEXT,
 nudge_agent_id TEXT,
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

 -- Channel roster (agent teams). Direct chats have no member rows.
 CREATE TABLE IF NOT EXISTS chat_member (
 id TEXT PRIMARY KEY,
 conversation_id TEXT NOT NULL,
 member_type TEXT NOT NULL DEFAULT 'user',
 user_id TEXT,
 agent_id TEXT,
 role TEXT NOT NULL DEFAULT 'member',
 joined_at INTEGER NOT NULL
 );
 CREATE INDEX IF NOT EXISTS chat_member_conv_idx ON chat_member (conversation_id);
 CREATE INDEX IF NOT EXISTS chat_member_agent_idx ON chat_member (agent_id);
 CREATE UNIQUE INDEX IF NOT EXISTS chat_member_conv_user_idx ON chat_member (conversation_id, user_id);
 CREATE UNIQUE INDEX IF NOT EXISTS chat_member_conv_agent_idx ON chat_member (conversation_id, agent_id);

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

 CREATE TABLE IF NOT EXISTS task_message (
 id TEXT PRIMARY KEY,
 task_id TEXT NOT NULL,
 role TEXT NOT NULL,
 parts TEXT,
 metadata TEXT,
 total_usage TEXT,
 feedback TEXT,
 sequence_number INTEGER NOT NULL,
 created_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS task_message_task_sequence_idx ON task_message (task_id, sequence_number);

 CREATE TABLE IF NOT EXISTS schedule (
 id TEXT PRIMARY KEY,
 user_id TEXT NOT NULL,
 project_id TEXT,
 name TEXT NOT NULL,
 kind TEXT NOT NULL DEFAULT 'new_task',
 prompt TEXT NOT NULL,
 model_slug TEXT,
 model_provider TEXT,
 planning_mode TEXT,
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

 -- compaction: durable per-toolCallId tool audit + content-addressed snapshot store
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

 -- Deliverables — aggregation over the complete tool. host_id polymorphic (task|chat), no FK.
 CREATE TABLE IF NOT EXISTS delivery (
 id TEXT PRIMARY KEY,
 host_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 summary TEXT NOT NULL,
 paths TEXT NOT NULL,
 delivered_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS delivery_user_id_idx ON delivery (user_id);

 CREATE TABLE IF NOT EXISTS delivery_artifact (
 id TEXT PRIMARY KEY,
 host_id TEXT NOT NULL,
 user_id TEXT NOT NULL,
 path TEXT NOT NULL,
 storage_key TEXT NOT NULL DEFAULT '',
 storage_type TEXT NOT NULL DEFAULT '',
 media_type TEXT,
 size INTEGER NOT NULL DEFAULT 0,
 last_delivery_id TEXT NOT NULL,
 last_delivered_at INTEGER NOT NULL
 );

 -- Upsert target — one artifact per (host_id, path).
 CREATE UNIQUE INDEX IF NOT EXISTS delivery_artifact_host_path_idx
 ON delivery_artifact (host_id, path);
 CREATE INDEX IF NOT EXISTS delivery_artifact_user_delivered_idx
 ON delivery_artifact (user_id, last_delivered_at);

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
 cache_write_price REAL NOT NULL DEFAULT 0,
 cache_read_price REAL NOT NULL DEFAULT 0,
 threshold REAL NOT NULL DEFAULT 0.8,
 min_tier TEXT NOT NULL DEFAULT 'pro',
 capabilities TEXT NOT NULL DEFAULT '{}',
 reasoning_effort TEXT NOT NULL DEFAULT 'none',
 enabled INTEGER NOT NULL DEFAULT 1,
 sort_order INTEGER NOT NULL DEFAULT 0
 );

 -- Knowledge base — clean-Markdown documents (no vectors). outline is JSON text.
 CREATE TABLE IF NOT EXISTS knowledge_document (
 id TEXT PRIMARY KEY,
 scope TEXT NOT NULL DEFAULT 'personal',
 owner_id TEXT,
 title TEXT NOT NULL,
 source TEXT,
 summary TEXT,
 markdown TEXT NOT NULL DEFAULT '',
 outline TEXT NOT NULL DEFAULT '[]',
 status TEXT NOT NULL DEFAULT 'pending',
 doc_number TEXT,
 revision TEXT,
 effective_date TEXT,
 category TEXT,
 original_file TEXT,
 conversion TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
 );

 CREATE INDEX IF NOT EXISTS knowledge_document_scope_idx ON knowledge_document (scope, status, created_at);
 CREATE INDEX IF NOT EXISTS knowledge_document_owner_idx ON knowledge_document (owner_id, created_at);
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
    sqlite.exec(`ALTER TABLE task ADD COLUMN planning_mode TEXT`);
  } catch {
    // Column already exists
  }

  // 思考档位:模型属性(admin/BYOK 在模型行上配置),取代前端逐轮开关。
  try {
    sqlite.exec(`ALTER TABLE model ADD COLUMN reasoning_effort TEXT NOT NULL DEFAULT 'none'`);
  } catch {
    // Column already exists
  }

  // Per-model cache pricing (cache write/create + cache read/hit, $/1M tokens). 0 = unset;
  // cost falls back to a multiple of input_price. Parity with PG.
  try {
    sqlite.exec(`ALTER TABLE model ADD COLUMN cache_write_price REAL NOT NULL DEFAULT 0`);
  } catch {
    // Column already exists
  }
  try {
    sqlite.exec(`ALTER TABLE model ADD COLUMN cache_read_price REAL NOT NULL DEFAULT 0`);
  } catch {
    // Column already exists
  }

  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN last_finish_reason TEXT`);
  } catch {
    // Column already exists
  }

  // Schedule feature — task.schedule_id links a task to the schedule that spawned
  // it; schedule.parent_task_id / runs_remaining / failure_threshold back the
  // continuation-kind + bounded-runs + auto-disable behavior. Parity with PG.
  try {
    sqlite.exec(`ALTER TABLE task ADD COLUMN schedule_id TEXT`);
  } catch {
    // Column already exists
  }
  try {
    sqlite.exec(`ALTER TABLE schedule ADD COLUMN parent_task_id TEXT`);
  } catch {
    // Column already exists
  }
  try {
    sqlite.exec(`ALTER TABLE schedule ADD COLUMN runs_remaining INTEGER`);
  } catch {
    // Column already exists
  }
  try {
    sqlite.exec(`ALTER TABLE schedule ADD COLUMN failure_threshold INTEGER`);
  } catch {
    // Column already exists
  }

  // Schedule execution config — the task is the carrier, so a schedule binds the
  // model + planning mode the fired task runs on (agent selection was removed).
  // Drop the dead agent_id / model_id (SQLite ≥3.35 DROP COLUMN); add the new cols.
  try {
    sqlite.exec(`ALTER TABLE schedule DROP COLUMN agent_id`);
  } catch {
    // Column already dropped / never existed
  }
  try {
    sqlite.exec(`ALTER TABLE schedule DROP COLUMN model_id`);
  } catch {
    // Column already dropped / never existed
  }
  try {
    sqlite.exec(`ALTER TABLE schedule ADD COLUMN model_slug TEXT`);
  } catch {
    // Column already exists
  }
  try {
    sqlite.exec(`ALTER TABLE schedule ADD COLUMN model_provider TEXT`);
  } catch {
    // Column already exists
  }
  try {
    sqlite.exec(`ALTER TABLE schedule ADD COLUMN planning_mode TEXT`);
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

  // Add agent.category (expert catalogue / picker browse axis) to pre-existing DBs.
  try {
    sqlite.exec(`ALTER TABLE agent ADD COLUMN category TEXT`);
  } catch {
    // Column already exists
  }

  // Add agent.owner_id (system vs personal expert ownership) to pre-existing DBs.
  try {
    sqlite.exec(`ALTER TABLE agent ADD COLUMN owner_id TEXT`);
  } catch {
    // Column already exists
  }

  // Add agent.persona (catalogue nickname) + agent.highlights (value tags) to
  // pre-existing DBs — see @aibuddy/common Agent.
  try {
    sqlite.exec(`ALTER TABLE agent ADD COLUMN persona TEXT`);
  } catch {
    // Column already exists
  }
  try {
    sqlite.exec(`ALTER TABLE agent ADD COLUMN highlights TEXT`);
  } catch {
    // Column already exists
  }

  // Rename legacy user_skill → user_skill_setting (idempotent)
  try {
    sqlite.exec(`ALTER TABLE user_skill RENAME TO user_skill_setting`);
    sqlite.exec(`DROP INDEX IF EXISTS user_skill_name_source_idx`);
    sqlite.exec(`CREATE INDEX IF NOT EXISTS user_skill_setting_name_source_idx ON user_skill_setting (name, source)`);
  } catch {
    // Already renamed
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

  // v1 compaction engine (rolling / turn) retired — `part` is now the only engine. Drop its
  // orphan stores + the vestigial engine selector column from existing dev DBs. Idempotent;
  // no-op on a fresh DB (the tables/column were never created). The surviving compaction state
  // lives in task_tool_compaction + task_compaction_snapshot.
  try {
    sqlite.exec(`DROP TABLE IF EXISTS task_compaction`);
    sqlite.exec(`DROP TABLE IF EXISTS task_compaction_log`);
  } catch {
    // Tables already absent
  }
  try {
    sqlite.exec(`ALTER TABLE task DROP COLUMN compaction_engine`);
  } catch {
    // Column already absent (fresh DB / older SQLite without DROP COLUMN)
  }

  // Zombie-task reconcile — desktop is single-process, so any task still marked
  // active at boot is a leftover from a killed/crashed run (its agent is gone).
  // Mark it interrupted so the sidebar doesn't show a phantom spinner. HITL-
  // parked tasks (awaiting_user_input_at set) aren't "running" — leave them.
  try {
    sqlite.exec(
      `UPDATE task SET is_active = 0, last_finish_reason = 'interrupted' WHERE is_active = 1 AND awaiting_user_input_at IS NULL`,
    );
  } catch {
    // Best-effort — a very old DB may predate these columns.
  }

  // chat_conversation channel columns — added when agent teams landed on desktop.
  // Existing DBs predate them; each ALTER is best-effort (throws if it exists).
  for (const col of [
    "created_by TEXT",
    "slug TEXT",
    "description TEXT",
    "topic TEXT",
    "visibility TEXT",
    "default_agent_id TEXT",
    "nudge_agent_id TEXT",
  ]) {
    try {
      sqlite.exec(`ALTER TABLE chat_conversation ADD COLUMN ${col}`);
    } catch {
      // Column already exists.
    }
  }

  // knowledge_document controlled-document + conversion columns — added with the
  // knowledge P0 pipeline. Existing DBs predate them; each ALTER is best-effort.
  for (const col of [
    "doc_number TEXT",
    "revision TEXT",
    "effective_date TEXT",
    "category TEXT",
    "original_file TEXT",
    "conversion TEXT",
  ]) {
    try {
      sqlite.exec(`ALTER TABLE knowledge_document ADD COLUMN ${col}`);
    } catch {
      // Column already exists.
    }
  }
  sqlite.exec(`CREATE INDEX IF NOT EXISTS knowledge_document_doc_number_idx ON knowledge_document (doc_number)`);

  // No model seed — desktop is BYOK. The `model` table starts empty and holds only
  // the models the user adds on /settings/api-keys after configuring a provider key.
  // The first-run gate (renderer/desktop-setup-gate.tsx) redirects there and nudges
  // until both a key and at least one model exist.

  // Guard: warn loudly at boot if the drizzle schema declares a table/column
  // that init.ts's CREATE/ALTER above didn't create (the recurring drift).
  checkSchemaConsistency(sqlite);

  return drizzle(sqlite, { schema });
}
