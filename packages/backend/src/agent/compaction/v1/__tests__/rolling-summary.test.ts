/**
 * Rolling compaction — extraction + fold correctness (unit level).
 *
 *   1. `extractSummaryBlock` — the extraction primitive: pull <summary>, drop <analysis>,
 *      degrade gracefully. Pure, no mocks.
 *   2. `summarizeTurn` (rolling) — the fold unit: prevSummary REACHES the LLM prompt
 *      (cumulative input), the extracted block becomes the payload, rolling leaves the
 *      structured facts[] empty, and a total LLM failure falls to the heuristic floor
 *      (carry the prior summary forward). `aiGenerateText` mocked.
 *
 * The end-to-end multi-turn ACCUMULATION (runCompactionJob across turns) lives in a
 * sibling file (`rolling-accumulation.test.ts`) so it gets its own module-mock instance.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import { aiGenerateText } from "../../../ai";
import { summarizeTurn } from "../../turn";
import type { CompactionDeps, Turn } from "../../types";
import { extractSummaryBlock } from "../../utils/transcript";

vi.mock("../../../ai", () => ({ aiGenerateText: vi.fn() }));
const mockedGenerate = vi.mocked(aiGenerateText);

// ───────────────────────── helpers ─────────────────────────

function userMsg(id: string, text: string): ZapvolMessage {
  return { id, role: "user", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}
function asstMsg(id: string, text = "reply"): ZapvolMessage {
  return { id, role: "assistant", parts: [{ type: "text", text }] } as unknown as ZapvolMessage;
}
function turn(userText: string, asstText = "reply"): Turn {
  return {
    user: userMsg("u", userText) as Turn["user"],
    assistant: asstMsg("a", asstText) as Turn["assistant"],
  };
}

function makeDeps(over: Partial<CompactionDeps> = {}): CompactionDeps {
  return {
    taskId: "t1",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async (id) => `mock://${id}`, read: async () => null },
    createModel: () => ({}) as never,
    contextWindow: 100_000,
    compactionModel: { id: "primary-model", contextWindow: 200_000 },
    logger: { debug() {}, info() {}, warn() {}, error() {}, child() { return this; } },
    ...over,
  } as CompactionDeps;
}

// ════════════════════════ 1. extraction primitive ════════════════════════

describe("extractSummaryBlock", () => {
  it("pulls the <summary> block, trimmed, discarding <analysis>", () => {
    const text = "<analysis>scratch — DISCARD me</analysis>\n<summary>\n## Facts\nrequest | x | reported | hi\n</summary>";
    const out = extractSummaryBlock(text);
    expect(out).toBe("## Facts\nrequest | x | reported | hi");
    expect(out).not.toContain("DISCARD");
  });

  it("is case-insensitive and multiline", () => {
    expect(extractSummaryBlock("<SUMMARY>line1\nline2</SUMMARY>")).toBe("line1\nline2");
  });

  it("no <summary> tag → strips <analysis>, returns the rest", () => {
    expect(extractSummaryBlock("<analysis>notes</analysis>\nbare summary text")).toBe("bare summary text");
  });

  it("no tags at all → returns the whole text trimmed (graceful, never empty)", () => {
    expect(extractSummaryBlock("  just text  ")).toBe("just text");
  });
});

// ════════════════════════ 2. summarizeTurn (rolling fold) ════════════════════════

describe("summarizeTurn — rolling fold + extraction", () => {
  // Block body — must NOT return mockReset()'s value (the mock fn), or vitest treats
  // it as a teardown and invokes the mock (argless) at cleanup.
  beforeEach(() => { mockedGenerate.mockReset(); });

  it("CUMULATIVE INPUT: the prior summary reaches the LLM prompt verbatim", async () => {
    mockedGenerate.mockResolvedValue({ text: "<summary>updated</summary>", usage: { inputTokens: 10, outputTokens: 5 } } as never);
    const prevPayload = {
      summary: "## Facts\nrequest | user-query | reported | PRIOR-ASK-SENTINEL\n## Current state\n- Goal: g",
      facts: [],
    };

    await summarizeTurn({ deps: makeDeps(), assistantId: "a2", prevPayload, newTurn: turn("NEW-ASK") });

    expect(mockedGenerate).toHaveBeenCalledTimes(1);
    const prompt = (mockedGenerate.mock.calls[0][0] as { prompt: string }).prompt;
    // The fold IS cumulative: prevSummary is carried into the prompt, not dropped.
    expect(prompt).toContain("PRIOR-ASK-SENTINEL");
    // And the new turn's content is there too.
    expect(prompt).toContain("NEW-ASK");
  });

  it("first fold (prev=null): prompt marks the empty prior; extracted block becomes the payload", async () => {
    mockedGenerate.mockResolvedValue({ text: "<summary>## Facts\nrequest | user-query | reported | FIRST</summary>", usage: { inputTokens: 10, outputTokens: 5 } } as never);

    const res = await summarizeTurn({ deps: makeDeps(), assistantId: "a1", prevPayload: null, newTurn: turn("FIRST") });

    const prompt = (mockedGenerate.mock.calls[0][0] as { prompt: string }).prompt;
    expect(prompt).toContain("(empty — this is the first summarize)");
    expect(res.payload.summary).toBe("## Facts\nrequest | user-query | reported | FIRST");
    expect(res.fallbackTier).toBe("primary");
  });

  it("rolling does NOT populate the structured facts[] array (facts live in summary text)", async () => {
    mockedGenerate.mockResolvedValue({ text: "<summary>x</summary>", usage: { inputTokens: 10, outputTokens: 5 } } as never);
    const res = await summarizeTurn({ deps: makeDeps(), assistantId: "a1", prevPayload: null, newTurn: turn("q") });
    expect(res.payload.facts).toEqual([]);
  });

  it("HEURISTIC FLOOR: both tiers fail → carry the prior summary forward unchanged", async () => {
    // reject-once per tier (primary + fallback) — both caught inside tryLlmSummarize.
    mockedGenerate
      .mockRejectedValueOnce(new Error("model down"))
      .mockRejectedValueOnce(new Error("model down"));
    const prevPayload = { summary: "## Facts\nrequest | user-query | reported | KEEP-ME", facts: [] };

    const res = await summarizeTurn({
      deps: makeDeps({ compactionFallbackModelId: "fallback-model" }),
      assistantId: "a2",
      prevPayload,
      newTurn: turn("LOST-THIS-TURN"),
    });

    expect(mockedGenerate).toHaveBeenCalledTimes(2);
    expect(res.payload.summary).toBe(prevPayload.summary);
    expect(res.fallbackTier).toBe("heuristic");
  });

  it("falls back to the secondary model when the primary throws", async () => {
    mockedGenerate
      .mockRejectedValueOnce(new Error("primary down"))
      .mockResolvedValueOnce({ text: "<summary>from fallback</summary>", usage: { inputTokens: 10, outputTokens: 5 } } as never);

    const res = await summarizeTurn({
      deps: makeDeps({ compactionFallbackModelId: "fallback-model" }),
      assistantId: "a1",
      prevPayload: null,
      newTurn: turn("q"),
    });

    expect(res.payload.summary).toBe("from fallback");
    expect(res.fallbackTier).toBe("fallback");
    expect(res.modelId).toBe("fallback-model"); // usage attributed to the model that actually produced it
  });

  it("records compaction-model usage + modelId on success; all null on the heuristic floor", async () => {
    mockedGenerate.mockResolvedValue({
      text: "<summary>x</summary>",
      usage: { inputTokens: 42, outputTokens: 7, inputTokenDetails: { cacheReadTokens: 3 } },
    } as never);
    const ok = await summarizeTurn({ deps: makeDeps(), assistantId: "a1", prevPayload: null, newTurn: turn("q") });
    expect(ok.inputTokens).toBe(42);
    expect(ok.outputTokens).toBe(7);
    expect(ok.cachedInputTokens).toBe(3);
    expect(ok.modelId).toBe("primary-model");

    mockedGenerate.mockReset();
    mockedGenerate.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down"));
    const floor = await summarizeTurn({
      deps: makeDeps({ compactionFallbackModelId: "fallback-model" }),
      assistantId: "a2",
      prevPayload: { summary: "prior", facts: [] },
      newTurn: turn("q"),
    });
    expect(floor.fallbackTier).toBe("heuristic");
    expect(floor.modelId).toBeNull();
    expect(floor.inputTokens).toBeNull();
    expect(floor.cachedInputTokens).toBeNull();
  });
});
