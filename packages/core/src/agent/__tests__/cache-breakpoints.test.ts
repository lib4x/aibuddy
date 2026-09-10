import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { markSummaryBoundary, markToolBoundary, placeCacheBreakpoints } from "@aibuddy/ai";

// `placeCacheBreakpoints` runs at the provider boundary on the WIRE prompt (LanguageModelV2Prompt), so
// tests build wire-format messages. Deriving the input type off the fn keeps them in lockstep with it.
type WirePrompt = Parameters<typeof placeCacheBreakpoints>[0];
type WireMsg = WirePrompt[number];
type Anchored = { providerOptions?: { aibuddy?: Record<string, unknown> } };

const userText = (text: string, anchor?: "summaryBoundary"): WireMsg => ({
  role: "user",
  content: [{ type: "text", text, ...(anchor ? { providerOptions: { aibuddy: { [anchor]: true } } } : {}) }],
});

const asstText = (text: string): WireMsg => ({ role: "assistant", content: [{ type: "text", text }] });

const toolRes = (toolCallId: string, anchor?: "toolBoundary"): WireMsg => ({
  role: "tool",
  content: [
    {
      type: "tool-result",
      toolCallId,
      toolName: "t",
      output: { type: "json", value: { ok: 1 } },
      ...(anchor ? { providerOptions: { aibuddy: { [anchor]: true } } } : {}),
    },
  ],
});

/** Ephemeral anthropic cacheControl on a given wire content part? */
function partCached(part: unknown): boolean {
  const po = (part as { providerOptions?: Record<string, Record<string, { type?: string }>> }).providerOptions;
  return po?.anthropic?.cacheControl?.type === "ephemeral";
}

/** cacheControl on the message's LAST content block? */
function tailCached(msg: WireMsg): boolean {
  if (typeof msg.content === "string" || msg.content.length === 0) return false;
  return partCached(msg.content[msg.content.length - 1]);
}

/** Total number of content blocks carrying a cacheControl breakpoint across the whole prompt. */
function countBreakpoints(prompt: WirePrompt): number {
  let n = 0;
  for (const msg of prompt) {
    if (typeof msg.content === "string") continue;
    for (const part of msg.content) if (partCached(part)) n++;
  }
  return n;
}

describe("placeCacheBreakpoints", () => {
  it("empty prompt → no-op", () => {
    expect(placeCacheBreakpoints([])).toEqual([]);
  });

  it("single user turn (cold start) → only the tail block", () => {
    const out = placeCacheBreakpoints([userText("do a thing")]);
    expect(tailCached(out[0])).toBe(true);
    expect(countBreakpoints(out)).toBe(1);
  });

  it("no anchors, multi-message → only the tail block", () => {
    const out = placeCacheBreakpoints([userText("u"), asstText("a")]);
    expect(countBreakpoints(out)).toBe(1);
    expect(tailCached(out[1])).toBe(true);
    expect(tailCached(out[0])).toBe(false);
  });

  it("② summary + ③ tool + ④ tail → exactly those three blocks", () => {
    const prompt: WirePrompt = [
      userText("Task Context: summary…", "summaryBoundary"), // 0 ②
      asstText("some old step"), // 1
      toolRes("tc_1", "toolBoundary"), // 2 ③
      userText("current"), // 3
      asstText("tail output"), // 4 ④
    ];
    const out = placeCacheBreakpoints(prompt);
    expect(tailCached(out[0])).toBe(true); // ② summary block
    expect(tailCached(out[2])).toBe(true); // ③ tool-result block
    expect(tailCached(out[4])).toBe(true); // ④ tail
    expect(tailCached(out[1])).toBe(false); // unmarked middles
    expect(tailCached(out[3])).toBe(false);
    expect(countBreakpoints(out)).toBe(3);
  });

  it("does not mutate the input prompt", () => {
    const prompt: WirePrompt = [userText("u"), asstText("a")];
    const out = placeCacheBreakpoints(prompt);
    expect(out).not.toBe(prompt);
    expect(tailCached(prompt[1])).toBe(false); // original untouched
  });

  // --- No accumulation --------------------------------------------------------------------------
  // cacheControl is placed here (provider boundary) and NEVER written back to the message stream —
  // prepareStep returns clean compacted messages carrying only the durable `aibuddy` anchors. So a
  // moving tail can't accumulate breakpoints across steps. These pin that property.

  it("idempotent: re-running on its own output does not add breakpoints", () => {
    const prompt: WirePrompt = [userText("s", "summaryBoundary"), toolRes("tc", "toolBoundary"), asstText("tail")];
    const once = placeCacheBreakpoints(prompt);
    const twice = placeCacheBreakpoints(once);
    expect(countBreakpoints(once)).toBe(3);
    expect(countBreakpoints(twice)).toBe(3);
  });

  it("caps at ②③④ even if the stream carries DUPLICATE anchors (defends the zero-margin 4-cap)", () => {
    // Should never happen today (the compaction roundtrip strips these markers), but a stray/duplicate
    // anchor must NOT push total breakpoints past Anthropic's 4-cap. First-summary + last-tool selection.
    const prompt: WirePrompt = [
      userText("summary A", "summaryBoundary"), // 0 ② (first summary — chosen)
      userText("summary B", "summaryBoundary"), // 1 duplicate summary — ignored
      toolRes("tc_1", "toolBoundary"), // 2 duplicate tool — ignored
      toolRes("tc_2", "toolBoundary"), // 3 ③ (last tool before tail — chosen)
      asstText("tail"), // 4 ④
    ];
    const out = placeCacheBreakpoints(prompt);
    expect(countBreakpoints(out)).toBe(3); // exactly ②③④, never 5
    expect(tailCached(out[0])).toBe(true); // first summary
    expect(tailCached(out[1])).toBe(false); // duplicate summary skipped
    expect(tailCached(out[2])).toBe(false); // earlier tool skipped
    expect(tailCached(out[3])).toBe(true); // last tool
    expect(tailCached(out[4])).toBe(true); // tail
  });

  it("N steps with a growing tail never exceed ②③④", () => {
    // The durable stream carries the anchors but no cacheControl (prepareStep returns clean messages),
    // so each step re-derives breakpoints from a clean, tail-extended prompt.
    let prompt: WirePrompt = [userText("s", "summaryBoundary"), toolRes("tc", "toolBoundary"), asstText("t0")];
    for (let step = 0; step < 10; step++) {
      expect(countBreakpoints(placeCacheBreakpoints(prompt))).toBeLessThanOrEqual(3);
      prompt = [...prompt, asstText(`t${step + 1}`)]; // simulate the SDK appending this step's response
    }
  });
});

describe("anchor placement (compaction-facing)", () => {
  // The anchors MUST live on a content block (part-level), not the message envelope: the adapter's
  // tool-message merge in convertToLanguageModelPrompt drops message-level providerOptions but carries
  // part-level ones through — otherwise the ③ anchor would vanish before reaching placeCacheBreakpoints.

  it("markToolBoundary → marks the last block, leaves the message envelope clean", () => {
    const msg = {
      role: "tool",
      content: [{ type: "tool-result", toolCallId: "tc", toolName: "t", output: { type: "json", value: {} } }],
    } as unknown as ModelMessage;
    const out = markToolBoundary(msg);
    expect((out as Anchored).providerOptions?.aibuddy).toBeUndefined(); // envelope clean
    const parts = out.content as Anchored[];
    expect(parts[parts.length - 1].providerOptions?.aibuddy?.toolBoundary).toBe(true); // block carries it
  });

  it("markSummaryBoundary → promotes string content to a block and marks it", () => {
    const msg: ModelMessage = { role: "user", content: "## Task Context …" };
    const out = markSummaryBoundary(msg);
    expect((out as Anchored).providerOptions?.aibuddy).toBeUndefined();
    const parts = out.content as Array<{ type: string } & Anchored>;
    expect(parts[0].type).toBe("text");
    expect(parts[0].providerOptions?.aibuddy?.summaryBoundary).toBe(true);
  });
});
