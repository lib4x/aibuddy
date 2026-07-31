/**
 * Production database migration script.
 *
 * Applies all pending SQL migrations from the drizzle/ directory.
 * Runs on container start (see docker/entrypoint.sh) before either app process,
 * so the schema is ready. Safe to run repeatedly — applied migrations are skipped.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const DB_WAIT_ATTEMPTS = 30;
const DB_WAIT_INTERVAL_MS = 2000;

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

// `create ... if not exists` (both here and inside drizzle's migrator) raises a
// NOTICE on every re-run, which postgres-js dumps to the console as a multi-line
// object — pure noise in container logs. Swallow exactly those two codes; keep
// anything else visible.
const BENIGN_NOTICE_CODES = new Set(["42P06", "42P07"]);

const client = postgres(connectionString, {
  max: 1,
  onnotice: (notice) => {
    if (!BENIGN_NOTICE_CODES.has(notice.code ?? "")) console.log(notice);
  },
});
const db = drizzle(client);

// Resolve relative to compiled file location (apps/server/dist/db-migrate.mjs)
const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, "../drizzle");

/**
 * Postgres is often still starting when this runs: compose's `depends_on`
 * ordering is not honored when Docker restarts containers after a host reboot.
 * Retry rather than exit — a non-zero exit aborts the entrypoint and turns the
 * container into a restart loop for what is a few seconds of startup skew.
 */
async function waitForDatabase(): Promise<void> {
  for (let attempt = 1; attempt <= DB_WAIT_ATTEMPTS; attempt++) {
    try {
      await client`select 1`;
      return;
    } catch (err) {
      if (attempt === DB_WAIT_ATTEMPTS) throw err;
      console.log(
        `Database not reachable (attempt ${attempt}/${DB_WAIT_ATTEMPTS}) — retrying in ${DB_WAIT_INTERVAL_MS}ms`,
      );
      await new Promise((done) => setTimeout(done, DB_WAIT_INTERVAL_MS));
    }
  }
}

/**
 * Adopt a database that was provisioned by `pnpm db:setup` (drizzle-kit push):
 * it has every table but no migration ledger, so `migrate()` would replay the
 * 0000 baseline and die on `relation "account" already exists`.
 *
 * Writing the baseline's hash into the ledger marks it applied without running
 * it, so only genuinely newer migrations execute. Idempotent and a no-op on both
 * a fresh database (nothing to adopt — let migrate() build it) and an
 * already-migrated one (ledger has rows).
 */
async function stampBaselineIfPushProvisioned(): Promise<void> {
  const [ledger] = await client<{ present: boolean }[]>`
    select to_regclass('drizzle.__drizzle_migrations') is not null as present
  `;
  if (ledger?.present) {
    const [applied] = await client<{ count: number }[]>`
      select count(*)::int as count from drizzle.__drizzle_migrations
    `;
    if ((applied?.count ?? 0) > 0) return;
  }

  // No ledger entries. If the schema isn't there either, this is a fresh
  // database — migrate() creates everything from 0000, which is correct.
  const [schema] = await client<{ present: boolean }[]>`
    select to_regclass('public.account') is not null as present
  `;
  if (!schema?.present) return;

  const [baseline] = readMigrationFiles({ migrationsFolder });
  if (!baseline) return;

  console.log("Existing schema without a migration ledger — stamping the baseline as applied.");
  await client`create schema if not exists drizzle`;
  await client`
    create table if not exists drizzle.__drizzle_migrations (
      id serial primary key,
      hash text not null,
      created_at bigint
    )
  `;
  await client`
    insert into drizzle.__drizzle_migrations ("hash", "created_at")
    values (${baseline.hash}, ${baseline.folderMillis})
  `;
}

await waitForDatabase();
await stampBaselineIfPushProvisioned();

console.log("Running migrations...");
await migrate(db, { migrationsFolder });
console.log("Migrations complete.");

await client.end();
