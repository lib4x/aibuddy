import type Database from "better-sqlite3";
import { is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";

import * as schema from "./schemas";

/**
 * Boot-time drift check: every table + column the drizzle schema declares must
 * exist in the actual SQLite DB.
 *
 * Desktop hand-authors `init.ts` (CREATE TABLE / ALTER) with no migration
 * generation, so a schema change (new table / column / rename) that forgets to
 * update init.ts silently drifts — surfacing later as a deep `SqliteError: no
 * such table/column` mid-query. This surfaces it loudly at boot instead, with
 * the exact table/column to add.
 *
 * Warns (does NOT throw): a missing column only breaks the queries that touch
 * it, so blocking the whole app on drift would be worse than the status quo.
 * The boot-log banner is findable enough to force the init.ts fix. Runs after
 * all CREATE/ALTER in `initDatabase`.
 */
export function checkSchemaConsistency(sqlite: Database.Database): void {
  const problems: string[] = [];

  for (const exported of Object.values(schema)) {
    if (!is(exported, SQLiteTable)) continue;
    const { name, columns } = getTableConfig(exported);
    const info = sqlite.prepare(`PRAGMA table_info("${name}")`).all() as Array<{ name: string }>;
    if (info.length === 0) {
      problems.push(`table "${name}" is missing`);
      continue;
    }
    const actual = new Set(info.map((c) => c.name));
    for (const col of columns) {
      if (!actual.has(col.name)) problems.push(`"${name}".${col.name} column is missing`);
    }
  }

  if (problems.length > 0) {
    console.error(
      `\n[db] WARNING — schema <-> init.ts drift detected:\n  - ${problems.join("\n  - ")}\n` +
        `  → update apps/desktop/src/main/db/init.ts (CREATE TABLE / ALTER) to match the drizzle schema.\n`,
    );
  }
}
