/**
 * Compaction v2 turn-end invariants — VERIFY (read-only).
 *
 * After the two fixes (keepRecent:0 at turn-end + isNew-gated count in appendMessages),
 * a task that has been compacted under COMPACTION_ENGINE=v2 must satisfy:
 *
 *   I1. sequenceNumber is contiguous 1..N — no gaps, no dups. (The old appendMessages
 *       advanced count on every message including update-in-place hits → seq gaps.)
 *   I2. Every compact_boundary is immediately followed by exactly one role:user summary
 *       message (its text opens with the CC continuation marker), and NOT by a verbatim
 *       tail of reused-id raw messages. (The old turn-end persisted [boundary, summary,
 *       ...tail]; tail reused original ids → never landed and leaked content.)
 *
 * Usage:
 *   pnpm --filter @aibuddy/server exec tsx scripts/verify-compaction.ts [taskId]
 * With no taskId, auto-picks the most-recently-updated task that has a boundary.
 *
 * READ-ONLY. No writes.
 */

import "dotenv/config";

import { sql } from "drizzle-orm";

import { db } from "../src/db";

const CONTINUATION_MARKER = "This session is being continued";

async function pickTaskId(): Promise<string | null> {
  const arg = process.argv[2];
  if (arg) return arg;
  const r = await db.execute<{ task_id: string }>(sql`
    SELECT m.task_id
    FROM task_message m
    JOIN task t ON t.id = m.task_id
    WHERE m.role = 'meta' AND m.metadata->>'subtype' = 'compact_boundary'
    ORDER BY t.updated_at DESC
    LIMIT 1
  `);
  return r[0]?.task_id ?? null;
}

async function main(): Promise<void> {
  const taskId = await pickTaskId();
  if (!taskId) {
    console.log("No task with a compact_boundary found. Run a v2 task that triggers compaction first.");
    return;
  }
  console.log(`\nVerifying task ${taskId}\n`);

  const rows = await db.execute<{
    seq: number;
    role: string;
    subtype: string | null;
    est_tokens: number;
    text_head: string | null;
  }>(sql`
    SELECT sequence_number AS seq, role, metadata->>'subtype' AS subtype,
           ceil(length(parts::text)/4.0)::int AS est_tokens,
           left((parts->0->>'text'), 60) AS text_head
    FROM task_message
    WHERE task_id = ${taskId}
    ORDER BY sequence_number
  `);
  const msgs = [...rows];

  console.log("── Timeline ──");
  for (const m of msgs) {
    const tag = m.subtype ? ` [${m.subtype}]` : "";
    const head = m.text_head ? ` "${m.text_head.replace(/\s+/g, " ")}…"` : "";
    console.log(`  seq=${String(m.seq).padStart(3)} ${m.role.padEnd(9)}${tag}  ~${m.est_tokens}tok${head}`);
  }

  // ── I1: contiguity ──
  const seqs = msgs.map((m) => m.seq);
  const expected = Array.from({ length: msgs.length }, (_, i) => i + 1);
  const gaps = expected.filter((n) => !seqs.includes(n));
  const dups = seqs.filter((n, i) => seqs.indexOf(n) !== i);
  const i1 = gaps.length === 0 && dups.length === 0;

  // ── I2: each boundary followed by exactly one summary, no reused-id tail ──
  const bySeq = new Map(msgs.map((m) => [m.seq, m]));
  const boundaries = msgs.filter((m) => m.subtype === "compact_boundary");
  const i2problems: string[] = [];
  for (const b of boundaries) {
    const next = bySeq.get(b.seq + 1);
    if (!next) {
      i2problems.push(`boundary@${b.seq}: nothing follows`);
      continue;
    }
    if (next.role !== "user" || !(next.text_head ?? "").startsWith(CONTINUATION_MARKER)) {
      i2problems.push(`boundary@${b.seq}: next (seq=${next.seq}, ${next.role}) is not a summary`);
    }
    // a verbatim tail would show as extra non-summary raw rows between this summary and
    // the next user turn; we flag any assistant/tool row directly trailing the summary
    // before a fresh user message as a leak signal.
    const after = bySeq.get(b.seq + 2);
    if (after && after.role === "assistant") {
      i2problems.push(
        `boundary@${b.seq}: assistant row at seq=${after.seq} trails the summary (possible verbatim-tail leak)`,
      );
    }
  }
  const i2 = i2problems.length === 0;

  console.log("\n── Invariants ──");
  console.log(`  I1 sequence contiguous:        ${i1 ? "PASS" : `FAIL  gaps=[${gaps}] dups=[${dups}]`}`);
  console.log(`  I2 boundary→summary, no tail:  ${i2 ? "PASS" : "FAIL"}`);
  for (const p of i2problems) console.log(`       - ${p}`);
  console.log(`\n  boundaries: ${boundaries.length}, messages: ${msgs.length}`);
  console.log(
    i1 && i2
      ? "\n✅ All invariants hold.\n"
      : "\n❌ Invariant(s) violated (expected for tasks compacted before the fix).\n",
  );
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
