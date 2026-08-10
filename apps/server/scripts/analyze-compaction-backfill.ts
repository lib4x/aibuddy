/**
 * Compaction boundary backfill — ANALYSIS (read-only).
 *
 * Context: under `COMPACTION_ENGINE=v2`, the turn-end finalize persisted a
 * synthetic boundary message whose id was `cb:${assistantId}` / `cs:${assistantId}`.
 * Server's `task_message.id` is a PG `uuid` column, so the write threw
 * "invalid input syntax for type uuid" and the whole persist rolled back —
 * boundary + summary + tail, all-or-nothing-zero (boundary is row 0). Raw
 * history stays intact; there is NO corrupt data to repair.
 *
 * The only consequence: a task with NO persisted boundary but a large history
 * will "self-heal" on its next resume — the in-loop compactor re-summarizes
 * once (one extra summary LLM call + one long first request). This script
 * quantifies HOW MANY tasks are in that state so we can decide between:
 *   A. do nothing (let self-heal handle it lazily),
 *   B. delete (if they're dead test tasks),
 *   C. eager backfill (only worth it for live, large tasks).
 *
 * READ-ONLY. No writes. Run: pnpm --filter @aibuddy/server exec tsx scripts/analyze-compaction-backfill.ts
 */

import "dotenv/config";

import { sql } from "drizzle-orm";

import { db } from "../src/db";

// Token estimate proxy mirrors the code path: estimateTokens ≈ JSON.stringify(msgs).length / 4.
// We approximate with length(parts::text)/4 summed per task (metadata/role overhead ignored — close enough for triage).
const CHARS_PER_TOKEN = 4;

// Compaction trigger threshold. The test config used COMPACTION_CONTEXT_WINDOW=45000
// → autoCompactThreshold ≈ (45000 − 20000) − 13000 = 12000. Override via arg if your
// real context window differs (a task only "needs" a boundary if its raw history > threshold).
const THRESHOLD = Number(process.argv[2] ?? 12_000);

// "Recent" = touched within this many days → a task a user might actually resume.
const RECENT_DAYS = 14;

async function main(): Promise<void> {
  console.log(`\nCompaction backfill analysis — threshold=${THRESHOLD} tokens, recent=${RECENT_DAYS}d\n`);

  // Sanity: there should be ZERO cb:/cs: rows (uuid column rejects them). Cast id to text to LIKE-match.
  const stray = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM task_message
    WHERE id::text LIKE 'cb:%' OR id::text LIKE 'cs:%'
  `);
  console.log(`Stray cb:/cs: rows (expect 0): ${stray[0]?.n ?? 0}\n`);

  // Per-task rollup: message count, estimated raw tokens, whether it already has a boundary, recency/active.
  const rows = await db.execute<{
    task_id: string;
    title: string | null;
    msgs: number;
    est_tokens: number;
    has_boundary: boolean;
    is_active: boolean;
    last_at: string | null;
    days_idle: number | null;
  }>(sql`
    WITH agg AS (
      SELECT
        m.task_id,
        count(*)::int AS msgs,
        ceil(sum(length(m.parts::text))::numeric / ${CHARS_PER_TOKEN})::int AS est_tokens,
        bool_or(m.metadata->>'subtype' = 'compact_boundary' OR m.role = 'meta') AS has_boundary
      FROM task_message m
      GROUP BY m.task_id
    )
    SELECT
      a.task_id,
      t.title,
      a.msgs,
      a.est_tokens,
      a.has_boundary,
      t.is_active,
      COALESCE(t.last_message_at, t.updated_at)::text AS last_at,
      EXTRACT(DAY FROM now() - COALESCE(t.last_message_at, t.updated_at))::int AS days_idle
    FROM agg a
    JOIN task t ON t.id = a.task_id
    ORDER BY a.est_tokens DESC
  `);

  const all = [...rows];
  const healthy = all.filter((r) => r.has_boundary);
  const affected = all.filter((r) => !r.has_boundary && r.est_tokens > THRESHOLD);
  const fineSmall = all.filter((r) => !r.has_boundary && r.est_tokens <= THRESHOLD);

  const affectedRecent = affected.filter((r) => (r.days_idle ?? 999) <= RECENT_DAYS);
  const affectedStale = affected.filter((r) => (r.days_idle ?? 999) > RECENT_DAYS);

  console.log("── Summary ──");
  console.log(`  total tasks (with messages):     ${all.length}`);
  console.log(`  healthy (already has boundary):  ${healthy.length}`);
  console.log(`  fine (no boundary, under thresh): ${fineSmall.length}`);
  console.log(`  AFFECTED (no boundary, > thresh): ${affected.length}`);
  console.log(
    `     ├─ recent (≤${RECENT_DAYS}d, may resume): ${affectedRecent.length}  ← candidates for eager backfill`,
  );
  console.log(
    `     └─ stale  (>${RECENT_DAYS}d):             ${affectedStale.length}  ← let self-heal / consider delete`,
  );

  if (affected.length > 0) {
    const wasted = affected.reduce((s, r) => s + r.est_tokens, 0);
    console.log(
      `\n  Self-heal cost if ALL affected resume: ~${affected.length} extra summary calls, ` +
        `~${wasted.toLocaleString()} tokens of oversized first-request input (one-time each).`,
    );

    console.log("\n── Affected tasks (largest first) ──");
    console.log("  est_tokens  msgs  idle  active  task_id                               title");
    for (const r of affected.slice(0, 40)) {
      const idle = `${r.days_idle ?? "?"}d`.padStart(5);
      const act = r.is_active ? "yes" : "no ";
      const title = (r.title ?? "").slice(0, 40);
      console.log(
        `  ${String(r.est_tokens).padStart(10)}  ${String(r.msgs).padStart(4)}  ${idle}  ${act}     ${r.task_id}  ${title}`,
      );
    }
    if (affected.length > 40) console.log(`  … and ${affected.length - 40} more`);
  }

  console.log("\nNo writes performed (read-only).\n");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
