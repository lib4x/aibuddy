/**
 * Rolling compaction — end-to-end accumulation across turns (result correctness).
 *
 * Drives `runCompactionJob` over a fixed 3-turn sequence with stateful in-memory repos
 * and a FAITHFUL ECHO summarize LLM (re-emit the prior summary + append the new turn).
 * Asserts each committed generation is the cumulative prior + the new turn
 * (gen_n ⊇ gen_{n-1}) — the exact behaviour observed in production
 * (task 9ea4…, gen52→57: monotone growth, every prior turn preserved).
 *
 * Its own file (separate module-mock instance from `rolling-summary.test.ts`) so the
 * dynamic echo `mockImplementation` never interleaves with that file's per-tier mocks.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CompactionJobRow,
  FallbackTier,
  RollingSummary,
  RollingSummaryPayload,
  ZapvolMessage,
} from "@zapvol/common";

import type { CompactionJobRepository } from "../../../../repositories/compaction-job-repository";
import type { CompactionRepository } from "../../../../repositories/compaction-repository";
import { aiGenerateText } from "../../../ai";
import type { CompactionDeps } from "../../types";
import { runCompactionJob } from "../turn-job";

vi.mock("../../../ai", () => ({ aiGenerateText: vi.fn() }));
const mockedGenerate = vi.mocked(aiGenerateText);

// ───────────────────────── helpers ─────────────────────────

function userMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}
function asstMsg(id: string, text = "reply"): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}

function makeDeps(over: Partial<CompactionDeps> = {}): CompactionDeps {
  return {
    taskId: "t1",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id) => `mock://${id}`, read: async () => null },
    createModel: () => ({}) as never,
    contextWindow: 100_000,
    compactionModel: { id: "primary-model", contextWindow: 200_000 },
    logger: {
      debug() {},
      info() {},
      warn() {},
      error() {},
      child() {
        return this;
      },
    },
    ...over,
  } as CompactionDeps;
}

/**
 * Stateful in-memory repos: enough to drive `runCompactionJob` over a fixed turn
 * sequence. `commitSummary` appends a generation AND marks the job ready (mirrors the
 * real PG transaction) so the next turn's ordering check passes and `findLatestSummary`
 * returns the cumulative prior.
 */
function createStore(turns: { asst: string; userText: string }[]) {
  const summaries: RollingSummary[] = [];
  const jobs = new Map<string, CompactionJobRow>();
  const idxOf = (asst: string) => turns.findIndex((t) => t.asst === asst);

  const compactionRepo: CompactionRepository = {
    findLatestSummary: async () => (summaries.length ? summaries[summaries.length - 1] : null),
    findSummaryAtOrBefore: async () => null,
    findSummariesUpTo: async () => [],
    findTurnMessages: async (_taskId: string, asst: string) => {
      const t = turns[idxOf(asst)];
      return t ? [userMsg(`u-${asst}`, t.userText), asstMsg(asst)] : null;
    },
    findPrevAssistantId: async (_taskId: string, asst: string) => {
      const i = idxOf(asst);
      return i > 0 ? turns[i - 1].asst : null;
    },
    commitSummary: async (
      _taskId: string,
      params: { summary: { assistantId: string; payload: RollingSummaryPayload; fallbackTier: FallbackTier | null } },
    ) => {
      const summary: RollingSummary = {
        id: summaries.length + 1,
        taskId: "t1",
        assistantId: params.summary.assistantId,
        payload: params.summary.payload,
        fallbackTier: params.summary.fallbackTier,
        inputTokens: null,
        outputTokens: null,
        cachedInputTokens: null,
        modelId: null,
        createdAt: new Date(0),
      };
      summaries.push(summary);
      const job = jobs.get(params.summary.assistantId);
      if (job) job.status = "ready";
      return { summary };
    },
  } as unknown as CompactionRepository;

  const compactionJobRepo: CompactionJobRepository = {
    upsertJob: async (_taskId: string, asst: string) => {
      let row = jobs.get(asst);
      if (!row) {
        row = {
          taskId: "t1",
          assistantId: asst,
          status: "pending",
          fallbackTier: null,
          enqueuedAt: new Date(0),
          processingAt: null,
          completedAt: null,
          attemptCount: 0,
          error: null,
        };
        jobs.set(asst, row);
      }
      return row;
    },
    findJobByAssistantId: async (_taskId: string, asst: string) => jobs.get(asst) ?? null,
    markPending: async (row: CompactionJobRow) => {
      const j = jobs.get(row.assistantId);
      if (j) j.status = "pending";
    },
    markProcessing: async (row: CompactionJobRow) => {
      const j = jobs.get(row.assistantId);
      if (j) j.status = "processing";
      return true;
    },
    markReady: async (row: CompactionJobRow) => {
      const j = jobs.get(row.assistantId);
      if (j) j.status = "ready";
    },
    markFailed: async (row: CompactionJobRow) => {
      const j = jobs.get(row.assistantId);
      if (j) j.status = "failed";
    },
  } as unknown as CompactionJobRepository;

  return { summaries, compactionRepo, compactionJobRepo };
}

/**
 * Faithful echo fold: read the prior-summary block + the new turn's ask out of the
 * prompt, and emit prior + one appended request line — a capable model that re-emits
 * everything and adds the new turn (the exact behaviour rolling depends on).
 */
function installFaithfulEchoLLM() {
  mockedGenerate.mockImplementation(async (args: unknown) => {
    const prompt = (args as { prompt?: string } | undefined)?.prompt;
    if (typeof prompt !== "string") throw new Error("echo mock: aiGenerateText called without a prompt");
    const prevMatch = prompt.match(/# Current rolling summary\n\n([\s\S]*?)\n\n# Newly completed turn/);
    let prev = prevMatch ? prevMatch[1].trim() : "";
    if (prev.startsWith("(empty")) prev = "";
    const ask = prompt.match(/USER:\s*(ASK-[A-Z]+)/)?.[1] ?? "ASK-UNKNOWN";
    const line = `request | user-query | reported | ${ask}`;
    const acc = prev ? `${prev}\n${line}` : `## Facts\n${line}`;
    return { text: `<summary>${acc}</summary>`, usage: { inputTokens: 10, outputTokens: 5 } } as never;
  });
}

describe("runCompactionJob — rolling accumulation across turns", () => {
  // Block body — must NOT return mockReset()'s value (the mock fn), or vitest treats
  // it as a teardown and invokes the mock (argless) at cleanup.
  beforeEach(() => {
    mockedGenerate.mockReset();
  });

  it("each generation is the cumulative prior + the new turn (gen_n ⊇ gen_{n-1})", async () => {
    installFaithfulEchoLLM();
    const turns = [
      { asst: "a1", userText: "ASK-ONE" },
      { asst: "a2", userText: "ASK-TWO" },
      { asst: "a3", userText: "ASK-THREE" },
    ];
    const store = createStore(turns);
    const deps = makeDeps({ compactionRepo: store.compactionRepo, compactionJobRepo: store.compactionJobRepo });

    for (const t of turns) {
      await runCompactionJob({ taskId: "t1", assistantId: t.asst, deps });
    }

    expect(store.summaries).toHaveLength(3);
    const [g1, g2, g3] = store.summaries.map((s) => s.payload.summary);

    // gen1: only turn 1.
    expect(g1).toContain("ASK-ONE");
    expect(g1).not.toContain("ASK-TWO");

    // gen2: turn 1 carried forward + turn 2 (no turn 3 yet).
    expect(g2).toContain("ASK-ONE");
    expect(g2).toContain("ASK-TWO");
    expect(g2).not.toContain("ASK-THREE");

    // gen3 (latest): ALL three turns — prevSummary preserved end-to-end.
    expect(g3).toContain("ASK-ONE");
    expect(g3).toContain("ASK-TWO");
    expect(g3).toContain("ASK-THREE");

    // anchors track each turn; the chain is monotone (each gen ⊇ its predecessor).
    expect(store.summaries.map((s) => s.assistantId)).toEqual(["a1", "a2", "a3"]);
    expect(g3.length).toBeGreaterThan(g2.length);
    expect(g2.length).toBeGreaterThan(g1.length);
  });
});
