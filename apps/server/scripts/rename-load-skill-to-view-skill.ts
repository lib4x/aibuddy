/**
 * One-shot migration — rename tool key "load_skill" to "view_skill" in DB.
 *
 * The skill-loader tool name was renamed to align with the agentskills.io
 * specification (which prescribes `view_skill(name, path?)`). The string lives
 * in two JSONB columns; existing rows would silently disable the tool until
 * an admin re-ticks the box without this migration.
 *
 * Idempotent — re-running is a no-op.
 *
 * Usage: pnpm --filter @zapvol/server exec tsx scripts/rename-load-skill-to-view-skill.ts
 */

import "dotenv/config";

import { sql } from "drizzle-orm";

import { db } from "../src/db";

async function main() {
  await db.transaction(async (tx) => {
    const tierResult = await tx.execute(sql`
      UPDATE tier_config
      SET allowed_tools = (
        SELECT jsonb_agg(
          CASE WHEN value = '"load_skill"'::jsonb THEN '"view_skill"'::jsonb ELSE value END
        )
        FROM jsonb_array_elements(allowed_tools)
      )
      WHERE allowed_tools @> '["load_skill"]'::jsonb;
    `);
    console.log(`tier_config rows updated: ${tierResult.rowCount}`);

    const agentResult = await tx.execute(sql`
      UPDATE agent
      SET tools = (
        SELECT jsonb_agg(
          CASE WHEN value = '"load_skill"'::jsonb THEN '"view_skill"'::jsonb ELSE value END
        )
        FROM jsonb_array_elements(tools)
      )
      WHERE tools @> '["load_skill"]'::jsonb;
    `);
    console.log(`agent rows updated: ${agentResult.rowCount}`);
  });

  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
