/**
 * The v3 FLOOR summarizer — reuses the rolling constitution + a primary→fallback chain, and (the
 * point of the floor) NEVER throws: empty output escalates to the next tier, total failure yields a
 * deterministic static fallback. `aiGenerateText` is mocked so no real model is called.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CompactionDeps } from "../../types";
import { TASK_CONTEXT_HEADER } from "../levers";
import type { PartMessage, UIPart } from "../part-message";
import { createSummarizer } from "../summarizer";

// agent/ai — the summarizer's "../../ai" resolves here; this path resolves to the same module.
// `vi.hoisted` so the fn exists before the hoisted `vi.mock` factory references it.
const { aiGenerateText } = vi.hoisted(() => ({ aiGenerateText: vi.fn() }));
vi.mock("../../../ai", () => ({ aiGenerateText }));

const textPart = (text: string): UIPart => ({ type: "text", text }) as UIPart;

const pm = (role: "user" | "assistant", text: string, by: PartMessage["address"]["by"] = "content"): PartMessage => ({
  address: by === "tool" ? { by: "tool", toolCallId: "tc_1" } : { by: "content", hash: "h" },
  role,
  turnId: "a1",
  tokens: Math.ceil(text.length / 4), // ~estimateTokens for text — matches how reconstruct stamps .tokens
  part: textPart(text),
});

const covered: PartMessage[] = [pm("user", "research the EU market"), pm("assistant", "gathered the figures")];

function createDeps(overrides: Partial<CompactionDeps> = {}): CompactionDeps {
  return {
    taskId: "t1",
    storage: { read: async () => null, write: async () => {} },
    toolDataStore: { write: async () => null, read: async () => null },
    createModel: () => ({}) as never,
    contextWindow: 200_000,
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
    ...overrides,
  } as CompactionDeps;
}

beforeEach(() => aiGenerateText.mockReset());

describe("v3 summarizer (advanceSummary floor)", () => {
  it("does not resolve the model at construction (lazy)", () => {
    const createModel = vi.fn(() => ({}) as never);
    createSummarizer(createDeps({ createModel }));
    expect(createModel).not.toHaveBeenCalled();
  });

  it("primary success → returns the extracted <summary> block", async () => {
    aiGenerateText.mockResolvedValueOnce({
      text: "<analysis>scratch</analysis><summary>## Findings\nmarket ~€2.4B</summary>",
      usage: {},
    });
    const out = await createSummarizer(createDeps())!(covered);
    expect(out.content).toBe("## Findings\nmarket ~€2.4B");
    expect(out.reducedTokens).toBeGreaterThan(0);
    expect(aiGenerateText).toHaveBeenCalledTimes(1);
  });

  it("primary throws → falls back to the secondary model", async () => {
    aiGenerateText
      .mockRejectedValueOnce(new Error("primary down"))
      .mockResolvedValueOnce({ text: "<summary>fallback summary</summary>", usage: {} });
    const out = await createSummarizer(createDeps({ compactionFallbackModelId: "fallback-model" }))!(covered);
    expect(out.content).toBe("fallback summary");
    expect(aiGenerateText).toHaveBeenCalledTimes(2);
  });

  it("empty output is a failure → escalates to the fallback tier", async () => {
    aiGenerateText
      .mockResolvedValueOnce({ text: "<summary>   </summary>", usage: {} })
      .mockResolvedValueOnce({ text: "<summary>real</summary>", usage: {} });
    const out = await createSummarizer(createDeps({ compactionFallbackModelId: "fallback-model" }))!(covered);
    expect(out.content).toBe("real");
    expect(aiGenerateText).toHaveBeenCalledTimes(2);
  });

  it("all tiers fail → static fallback, NEVER throws, keeps the continuation anchor", async () => {
    aiGenerateText.mockRejectedValueOnce(new Error("down")).mockRejectedValueOnce(new Error("down"));
    const out = await createSummarizer(createDeps({ compactionFallbackModelId: "fallback-model" }))!(covered);
    expect(out.content).toContain("fallback — LLM summarizer unavailable");
    expect(out.content).toContain("research the EU market"); // most recent user ask preserved
    expect(out.reducedTokens).toBeGreaterThan(0);
  });
});

describe("v3 summarizer — Σ-cap (bounded summary growth)", () => {
  const promptOf = (): string => aiGenerateText.mock.calls[0][0].prompt as string;

  it("engages the demotion ladder when the carried prior summary is over budget", async () => {
    aiGenerateText.mockResolvedValueOnce({ text: "<summary>ok</summary>", usage: {} });
    // covered[0] = a prior checkpoint (has the Task Context header) well over SUMMARY_BUDGET_TOKENS.
    const bigSummary = `${TASK_CONTEXT_HEADER}\n\n${"fact ".repeat(4000)}`; // ~5k tokens > 2500
    await createSummarizer(createDeps())!([pm("user", bigSummary), pm("assistant", "recent work")]);
    expect(promptOf()).toContain("DEMOTE, never DELETE"); // the Σ-cap note is present
  });

  it("does NOT add the note when the head is a small prior summary", async () => {
    aiGenerateText.mockResolvedValueOnce({ text: "<summary>ok</summary>", usage: {} });
    const smallSummary = `${TASK_CONTEXT_HEADER}\n\nshort summary`;
    await createSummarizer(createDeps())!([pm("user", smallSummary), pm("assistant", "work")]);
    expect(promptOf()).not.toContain("DEMOTE, never DELETE");
  });

  it("does NOT add the note when the head is not a prior summary (no header)", async () => {
    aiGenerateText.mockResolvedValueOnce({ text: "<summary>ok</summary>", usage: {} });
    // A huge NON-summary head (plain user text) must not trigger the ladder — only a carried summary does.
    await createSummarizer(createDeps())!([pm("user", "x".repeat(20_000)), pm("assistant", "work")]);
    expect(promptOf()).not.toContain("DEMOTE, never DELETE");
  });
});
