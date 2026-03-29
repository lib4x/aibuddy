import path from "path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { app } from "electron";

import * as schema from "./schema";
import { seedModels } from "./seed";

export type DesktopDatabase = ReturnType<typeof drizzle<typeof schema>>;

export function initDatabase() {
  const dbPath = path.join(app.getPath("userData"), "zapvol.db");
  const sqlite = new Database(dbPath);

  // Enable WAL mode for better concurrent performance
  sqlite.pragma("journal_mode = WAL");

  // Create tables
  sqlite.exec(`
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
      compression TEXT,
      sequence_number INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS message_task_sequence_idx ON message (task_id, sequence_number);

    CREATE TABLE IF NOT EXISTS user_skill (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'user',
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS user_skill_name_source_idx ON user_skill (name, source);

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

  // Seed default models
  seedModels(sqlite);

  return drizzle(sqlite, { schema });
}
