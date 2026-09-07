/**
 * One-off backfill — give pre-existing job-coach tasks a durable scenario descriptor.
 *
 * Coach tasks created before scenario persistence have no `metadata.scenario`, so every turn
 * falls back to the base loadout (runs as a plain planner task, not the coach). This writes
 * `{ scenario: { kind: "job_coach", bindings: { candidateId, jobId } } }` onto each task that a
 * `job_match.coach_task_id` points to — after which the shared task endpoint rehydrates the
 * job_coach scenario per turn, same as a freshly opened coach.
 *
 * Idempotent + non-destructive: skips tasks that already carry a scenario, and merges into
 * (never overwrites) existing metadata. Read-then-write, no schema change.
 *
 * Usage: tsx scripts/backfill-coach-scenario.ts [--dry]
 */
import "dotenv/config";

import { eq, isNotNull } from "drizzle-orm";

import { db } from "../src/db";
import { jobMatch, task } from "../src/db/schemas";

const DRY = process.argv.includes("--dry");

async function main() {
  const rows = await db
    .select({ candidateId: jobMatch.candidateId, jobId: jobMatch.jobId, coachTaskId: jobMatch.coachTaskId })
    .from(jobMatch)
    .where(isNotNull(jobMatch.coachTaskId));

  console.log(`Found ${rows.length} match(es) with a coach task.`);
  let patched = 0;
  let skipped = 0;

  for (const row of rows) {
    const coachTaskId = row.coachTaskId;
    if (!coachTaskId) continue;

    const [taskRow] = await db
      .select({ id: task.id, metadata: task.metadata })
      .from(task)
      .where(eq(task.id, coachTaskId))
      .limit(1);

    if (!taskRow) {
      console.warn(`  ! task ${coachTaskId} not found (orphan coach_task_id) — skipping`);
      skipped++;
      continue;
    }

    const metadata = (taskRow.metadata ?? {}) as Record<string, unknown>;
    if (metadata.scenario) {
      skipped++;
      continue; // already durable
    }

    const nextMetadata = {
      ...metadata,
      scenario: { kind: "job_coach", bindings: { candidateId: row.candidateId, jobId: row.jobId } },
    };

    console.log(
      `  ${DRY ? "[dry] would patch" : "patching"} task ${coachTaskId} (candidate ${row.candidateId}, job ${row.jobId})`,
    );
    if (!DRY) await db.update(task).set({ metadata: nextMetadata }).where(eq(task.id, coachTaskId));
    patched++;
  }

  console.log(`\nDone. patched=${patched} skipped=${skipped}${DRY ? " (dry run — nothing written)" : ""}`);
  process.exit(0);
}

void main();
