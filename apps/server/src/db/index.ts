import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "./schemas";

const connectionString = process.env.DATABASE_URL || "postgresql://postgres:postgres@localhost:5432/zapvol";

const client = postgres(connectionString, {
  max: Number(process.env.DB_POOL_MAX) || 20,
});

export const db = drizzle(client, { schema });

export type Database = typeof db;
