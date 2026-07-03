/**
 * Rolling compaction REPLAY — run the current rolling summarize over a real task's turns
 * and print each generation, so you can eyeball quality and iterate on the prompt.
 *
 * It reconstructs the task's user→assistant turns from `task_message`, then folds them
 * one-by-one with `summarizeTurn` (rolling mode), exactly as the turn-end job does —
 * EXCEPT it never writes: no `task_compaction` rows are touched. Re-run after editing
 * `summarize-prompt.ts` to compare output.
 *
 * Usage:
 *   pnpm --filter @zapvol/server exec tsx scripts/compaction-replay.ts [taskId] [--dry]
 *
 *   no taskId  → auto-pick the most-recently-updated task that already has rolling rows.
 *   --dry      → reconstruct + print the turns only; NO LLM calls (free, plumbing check).
 *
 * NOTE: without --dry this makes REAL compaction-model calls (spends tokens). Read-only on DB.
 */

import "dotenv/config";

import { sql } from "drizzle-orm";

import type { RollingSummaryPayload, ZapvolMessage } from "@zapvol/common";

import { DEFAULT_COMPACTION_CONTEXT_WINDOW } from "../../../packages/backend/src/agent/compaction/config";
import type { CompactionDeps, Turn } from "../../../packages/backend/src/agent/compaction/types";
import { summarizeTurn } from "../../../packages/backend/src/agent/compaction/v1/summarize";
import { createCompactionModelFactory } from "../../../packages/backend/src/agent/model";
import { DEFAULT_COMPACTION_MODEL_ID } from "../../../packages/backend/src/services/agent/agent-config";
import { db } from "../src/db";

const DRY = process.argv.includes("--dry");

// Compaction model to fold with. The actual model is per-task (resolved from tier at run
// time and NOT persisted), so replays default to the platform default — which may DIFFER
// from what the task used in production (different model → different output). Pass
// `--model <id>` to match production (look up `task_compaction.model_id` for the task).
const modelArg =
  process.argv.find((a) => a.startsWith("--model="))?.slice("--model=".length) ??
  (process.argv.includes("--model") ? process.argv[process.argv.indexOf("--model") + 1] : undefined);
const COMPACTION_MODEL_ID = modelArg ?? DEFAULT_COMPACTION_MODEL_ID;

// Which prompt to fold with: rolling (default) | cc (CC 9-section A/B).
// Both run on the SAME incremental mechanism, so this isolates the PROMPT as the variable.
const promptArg =
  process.argv.find((a) => a.startsWith("--prompt="))?.slice("--prompt=".length) ??
  (process.argv.includes("--prompt") ? process.argv[process.argv.indexOf("--prompt") + 1] : undefined);
const PROMPT_MODE = (promptArg ?? "rolling") as "rolling" | "cc";

const noopLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
  child() {
    return this;
  },
};

function textOf(msg: ZapvolMessage): string {
  const parts = (msg.parts ?? []) as { type?: string; text?: string }[];
  return parts
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text)
    .join(" ");
}

function preview(s: string, n = 160): string {
  const flat = s.replace(/\s+/g, " ").trim();
  return flat.length > n ? `${flat.slice(0, n)}…` : flat;
}

async function pickTaskId(): Promise<string | null> {
  const arg = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : null;
  if (arg) return arg;
  const r = await db.execute<{ task_id: string }>(sql`
    SELECT c.task_id
    FROM task_compaction c
    JOIN task t ON t.id = c.task_id
    GROUP BY c.task_id, t.updated_at
    ORDER BY t.updated_at DESC
    LIMIT 1
  `);
  return r[0]?.task_id ?? null;
}

/** Reconstruct {user, assistant} turns in order (assistant paired with nearest preceding user). */
function buildTurns(msgs: ZapvolMessage[]): { turn: Turn; index: number }[] {
  const turns: { turn: Turn; index: number }[] = [];
  let lastNonMeta: ZapvolMessage | null = null;
  let i = 0;
  for (const m of msgs) {
    if (m.role === "assistant") {
      if (lastNonMeta && lastNonMeta.role === "user") {
        turns.push({ turn: { user: lastNonMeta as Turn["user"], assistant: m as Turn["assistant"] }, index: ++i });
      } else {
        console.log(`  (skipped assistant ${m.id} — preceding non-meta is not a user; mirrors production skip)`);
      }
    }
    if (m.role !== "meta") lastNonMeta = m;
  }
  return turns;
}

async function main(): Promise<void> {
  const taskId = await pickTaskId();
  if (!taskId) {
    console.log("No task with rolling rows found. Pass a taskId, or run a rolling task first.");
    return;
  }
  console.log(
    `\n=== Compaction replay — task ${taskId}${DRY ? "  (DRY: no LLM)" : `  prompt=${PROMPT_MODE} model=${COMPACTION_MODEL_ID}`} ===`,
  );
  if (!DRY && !modelArg) {
    console.log(
      `(model defaulted to ${DEFAULT_COMPACTION_MODEL_ID}; the task may have used another — check task_compaction.model_id and pass --model <id> to match)`,
    );
  }
  console.log("");

  const rows = await db.execute<{ id: string; role: string; parts: unknown; metadata: unknown }>(sql`
    SELECT id, role, parts, metadata
    FROM task_message
    WHERE task_id = ${taskId}
    ORDER BY sequence_number
  `);
  const msgs = [...rows].map((r) => ({
    id: r.id,
    role: r.role as ZapvolMessage["role"],
    parts: r.parts as ZapvolMessage["parts"],
    metadata: r.metadata as ZapvolMessage["metadata"],
  })) as unknown as ZapvolMessage[];

  // Stored generations, for a side-by-side length compare.
  const stored = await db.execute<{ assistant_id: string; payload: RollingSummaryPayload }>(sql`
    SELECT assistant_id, payload FROM task_compaction WHERE task_id = ${taskId} ORDER BY id
  `);
  const storedByAnchor = new Map([...stored].map((s) => [s.assistant_id, s.payload]));

  const turns = buildTurns(msgs);
  console.log(`Reconstructed ${turns.length} turn(s) from ${msgs.length} messages.\n`);

  if (DRY) {
    for (const { turn, index } of turns) {
      console.log(`── Turn ${index}  anchor=${turn.assistant.id}`);
      console.log(`   USER: ${preview(textOf(turn.user))}`);
      console.log(`   ASST: ${preview(textOf(turn.assistant))}\n`);
    }
    return;
  }

  const deps = {
    taskId,
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id: string) => `mem://${id}`, read: async () => null },
    createModel: createCompactionModelFactory({}),
    contextWindow: 200_000,
    compactionModel: { id: COMPACTION_MODEL_ID, contextWindow: DEFAULT_COMPACTION_CONTEXT_WINDOW },
    logger: noopLogger,
  } as unknown as CompactionDeps;

  let prev: RollingSummaryPayload | null = null;
  for (const { turn, index } of turns) {
    const res = await summarizeTurn({
      deps,
      assistantId: turn.assistant.id,
      prevPayload: prev,
      newTurn: turn,
      mode: PROMPT_MODE,
    });
    const s = res.payload.summary;
    const storedLen = storedByAnchor.get(turn.assistant.id)?.summary?.length;
    console.log(`\n${"═".repeat(78)}`);
    console.log(`Turn ${index}  anchor=${turn.assistant.id}  tier=${res.fallbackTier}`);
    console.log(`USER: ${preview(textOf(turn.user))}`);
    console.log(`replay summary = ${s.length} chars   stored = ${storedLen ?? "—"} chars`);
    console.log(`${"─".repeat(78)}`);
    console.log(s);
    prev = res.payload;
  }
  console.log(`\n${"═".repeat(78)}\nDone. ${turns.length} turn(s) folded. (DB not modified.)\n`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
