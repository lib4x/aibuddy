/**
 * Production database migration script.
 *
 * Applies all pending SQL migrations from the drizzle/ directory.
 * Runs automatically on container start (see Dockerfile CMD).
 * Safe to run repeatedly — already-applied migrations are skipped.
 */

import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const client = postgres(connectionString, { max: 1 });
const db = drizzle(client);

// Resolve relative to compiled file location (apps/server/dist/db-migrate.mjs)
const __dirname = dirname(fileURLToPath(import.meta.url));
const migrationsFolder = resolve(__dirname, "../drizzle");

console.log("Running migrations...");
await migrate(db, { migrationsFolder });
console.log("Migrations complete.");

await client.end();
