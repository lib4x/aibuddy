/**
 * The summary floor — reuses the summary constitution + a primary→fallback chain, and (the
 * point of the floor) NEVER throws: empty output escalates to the next tier, total failure yields a
 * deterministic static fallback. `aiGenerateText` is mocked so no real model is called.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { CompactionDeps } from "../contracts";
import type { PartMessage, UIPart } from "../part-message";
import { createSummaryReducer, TASK_CONTEXT_HEADER } from "../reducers";
import { SUMMARY_INSTRUCTIONS, SUMMARY_MAX_TOKENS, SUMMARY_TARGET_TOKENS } from "../summary-instructions";
import { extractSummaryBlock } from "../utils/text";

// agent/ai — the fold's "../ai" resolves here; this path resolves to the same module.
// `vi.hoisted` so the fn exists before the hoisted `vi.mock` factory references it.
const { aiGenerateText } = vi.hoisted(() => ({ aiGenerateText: vi.fn() }));
vi.mock("@aibuddy/ai", () => ({ aiGenerateText }));

const textPart = (text: string): UIPart => ({ type: "text", text }) as UIPart;

const pm = (role: "user" | "assistant", text: string, by: PartMessage["address"]["by"] = "content"): PartMessage => ({
  address: by === "tool" ? { by: "tool", toolCallId: "tc_1" } : { by: "content", hash: "h" },
  role,
  tokens: Math.ceil(text.length / 4), // ~estimateTokens for text — matches how reconstruct stamps .tokens
  part: textPart(text),
});

const covered: PartMessage[] = [pm("user", "research the EU market"), pm("assistant", "gathered the figures")];

function createDeps(overrides: Partial<CompactionDeps> = {}): CompactionDeps {
  return {
    taskId: "t1",
    storage: { write: async () => {} },
    compactionModel: {} as never,
    contextWindow: 200_000,
    ...overrides,
  } as CompactionDeps;
}

beforeEach(() => aiGenerateText.mockReset());

describe("summary reducer", () => {
  it("primary success → returns the extracted <summary> block", async () => {
    aiGenerateText.mockResolvedValueOnce({
      text: "<analysis>scratch</analysis><summary>## Findings\nmarket ~€2.4B</summary>",
      usage: {},
    });
    const out = await createSummaryReducer(createDeps())(covered);
    expect(out.content).toBe("## Findings\nmarket ~€2.4B");
    expect(out.reducedTokens).toBeGreaterThan(0);
    expect(aiGenerateText).toHaveBeenCalledTimes(1);
    expect(aiGenerateText.mock.calls[0][0].maxOutputTokens).toBe(SUMMARY_MAX_TOKENS);
  });

  it("empty output is a failure → static fallback (never persists an empty summary)", async () => {
    aiGenerateText.mockResolvedValueOnce({ text: "<summary>   </summary>", usage: {} });
    const out = await createSummaryReducer(createDeps())(covered);
    expect(out.content).toContain("fallback — LLM summary unavailable");
    expect(aiGenerateText).toHaveBeenCalledTimes(1);
  });

  it("model fails → static fallback, NEVER throws, keeps the continuation anchor", async () => {
    aiGenerateText.mockRejectedValueOnce(new Error("down"));
    const out = await createSummaryReducer(createDeps())(covered);
    expect(out.content).toContain("fallback — LLM summary unavailable");
    expect(out.content).toContain("research the EU market"); // most recent user ask preserved
    expect(out.reducedTokens).toBeGreaterThan(0);
  });
});

describe("summary reducer — Σ-cap (bounded growth)", () => {
  const promptOf = (): string => aiGenerateText.mock.calls[0][0].prompt as string;

  it("engages the demotion ladder when the carried prior summary is over budget", async () => {
    aiGenerateText.mockResolvedValueOnce({ text: "<summary>ok</summary>", usage: {} });
    // covered[0] = a prior checkpoint (has the Task Context header) well over SUMMARY_MAX_TOKENS.
    const bigSummary = `${TASK_CONTEXT_HEADER}\n\n${"fact ".repeat(4000)}`; // ~5k tokens > 2500
    await createSummaryReducer(createDeps())([pm("user", bigSummary), pm("assistant", "recent work")]);
    expect(promptOf()).toContain(`at most ${SUMMARY_TARGET_TOKENS} estimated tokens`);
  });

  it("does NOT add the note when the head is a small prior summary", async () => {
    aiGenerateText.mockResolvedValueOnce({ text: "<summary>ok</summary>", usage: {} });
    const smallSummary = `${TASK_CONTEXT_HEADER}\n\nshort summary`;
    await createSummaryReducer(createDeps())([pm("user", smallSummary), pm("assistant", "work")]);
    expect(promptOf()).not.toContain("The prior summary exceeds the hard budget");
  });

  it("does NOT add the note when the head is not a prior summary (no header)", async () => {
    aiGenerateText.mockResolvedValueOnce({ text: "<summary>ok</summary>", usage: {} });
    // A huge NON-summary head (plain user text) must not trigger the ladder — only a carried summary does.
    await createSummaryReducer(createDeps())([pm("user", "x".repeat(20_000)), pm("assistant", "work")]);
    expect(promptOf()).not.toContain("The prior summary exceeds the hard budget");
  });
});

describe("summary instructions", () => {
  it("requests summary-only output without impossible file operations", () => {
    expect(SUMMARY_INSTRUCTIONS).toContain("Return only one <summary>...</summary> block");
    expect(SUMMARY_INSTRUCTIONS).toContain("{stable-key}: {real file path or chat deliverable} — {short description}");
    expect(SUMMARY_INSTRUCTIONS).not.toMatch(/<(?:stable|real|short|current|delivered|blocker|immediate)/);
    expect(SUMMARY_INSTRUCTIONS).not.toContain("<analysis>");
    expect(SUMMARY_INSTRUCTIONS).not.toContain("write them to a manifest");
  });

  it("keeps braces as content while extracting only the summary tags", () => {
    expect(extractSummaryBlock("<summary>deliverable: {real path}</summary>")).toBe("deliverable: {real path}");
  });
});
