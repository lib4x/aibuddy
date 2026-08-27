/** TEMP one-off: ensure new talent schema + clear demo candidates so db:seed re-inserts them fresh. Delete after use. */
import "dotenv/config";

import { inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";

import { db } from "../src/db";
import { candidate } from "../src/db/schemas";
import { CAREER_CANDIDATE, POOL_CANDIDATE_IDS } from "./talent-seed-data";

async function main() {
  // 1. Additive schema (idempotent) — new portrait / demographic / contact columns
  //    + activity-signal table.
  await db.execute(sql`ALTER TABLE candidate ADD COLUMN IF NOT EXISTS ai_portrait text`);
  await db.execute(sql`ALTER TABLE candidate ADD COLUMN IF NOT EXISTS gender varchar(16)`);
  await db.execute(sql`ALTER TABLE candidate ADD COLUMN IF NOT EXISTS age integer`);
  await db.execute(sql`ALTER TABLE candidate ADD COLUMN IF NOT EXISTS phone varchar(64)`);
  await db.execute(sql`ALTER TABLE candidate ADD COLUMN IF NOT EXISTS email varchar(255)`);
  await db.execute(sql`ALTER TABLE candidate ADD COLUMN IF NOT EXISTS wechat varchar(128)`);
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS candidate_activity_signal (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      candidate_id uuid NOT NULL REFERENCES candidate(id) ON DELETE CASCADE,
      ordinal integer NOT NULL DEFAULT 0,
      occurred_at varchar(32) NOT NULL DEFAULT '',
      detail text NOT NULL DEFAULT '',
      strength varchar(32) NOT NULL DEFAULT ''
    )
  `);
  await db.execute(
    sql`CREATE INDEX IF NOT EXISTS candidate_activity_signal_candidate_id_idx ON candidate_activity_signal (candidate_id)`,
  );

  // 2. Drop the demo candidates (cascade clears children + matches) so the
  //    skip-if-exists seed re-inserts them with the new fields.
  const ids = [CAREER_CANDIDATE.id, ...POOL_CANDIDATE_IDS];
  await db.delete(candidate).where(inArray(candidate.id, ids));
  console.log(`cleared ${ids.length} demo candidates:`, ids.join(", "));
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
