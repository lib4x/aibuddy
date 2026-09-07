import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { markPrefixCacheBoundary, markSummaryBoundary, markToolBoundary } from "@aibuddy/ai";

const ANTHROPIC = "anthropic/claude-haiku-4-5";
const OPENAI = "openai/gpt-4o";

/** message-level ephemeral cacheControl present? */
function hasMessageCache(msg: ModelMessage): boolean {
  const a = (msg.providerOptions as Record<string, Record<string, unknown>> | undefined)?.anthropic;
  return (a?.cacheControl as { type?: string } | undefined)?.type === "ephemeral";
}

/** block-level ephemeral cacheControl on the message's LAST content part? */
function hasBlockCache(msg: ModelMessage): boolean {
  if (!Array.isArray(msg.content) || msg.content.length === 0) return false;
  const last = msg.content[msg.content.length - 1] as { providerOptions?: Record<string, Record<string, unknown>> };
  return (last.providerOptions?.anthropic?.cacheControl as { type?: string } | undefined)?.type === "ephemeral";
}

const asst = (text: string): ModelMessage => ({ role: "assistant", content: [{ type: "text", text }] });

describe("markPrefixCacheBoundary", () => {
  it("non-Anthropic model → returns input untouched (no breakpoints)", () => {
    const msgs: ModelMessage[] = [{ role: "user", content: "hi" }, asst("ok")];
    const out = markPrefixCacheBoundary(msgs, OPENAI);
    expect(out).toBe(msgs);
    expect(out.some((m) => hasMessageCache(m) || hasBlockCache(m))).toBe(false);
  });

  it("empty messages → no-op", () => {
    expect(markPrefixCacheBoundary([], ANTHROPIC)).toEqual([]);
  });

  it("single user turn (cold start) → only the tail (block-level), no inner anchors", () => {
    const msgs: ModelMessage[] = [{ role: "user", content: "do a thing" }];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    // tail = index 0; string content promoted to a text block carrying the breakpoint.
    expect(hasBlockCache(out[0])).toBe(true);
  });

  /** A tool-result message (③ tool-reduce boundary lands here — marked by compaction). */
  const toolResult = (toolCallId: string): ModelMessage =>
    ({
      role: "tool",
      content: [{ type: "tool-result", toolCallId, toolName: "t", output: { type: "json", value: { ok: 1 } } }],
    }) as unknown as ModelMessage;

  it("② fold boundary + ③ tool boundary + ④ tail → ② (user, block), ③ (tool, block), ④ (block)", () => {
    const msgs: ModelMessage[] = [
      markSummaryBoundary({ role: "user", content: "Task Context: summary…" }), // 0  ② fold boundary
      asst("some old step"), // 1
      markToolBoundary(toolResult("tc_1")), // 2  ③ tool-reduce boundary
      { role: "user", content: "current" }, // 3
      asst("tail output"), // 4  ④ tail
    ];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);

    // ② user message located by aibuddy.summaryBoundary → block-level (message-level reserved for system).
    expect(hasBlockCache(out[0])).toBe(true);
    expect(hasMessageCache(out[0])).toBe(false);
    // ③ tool message located by aibuddy.toolBoundary → MUST be block-level (message-level would be
    // dropped/migrated when the adapter folds the tool message into the adjacent user block).
    expect(hasBlockCache(out[2])).toBe(true);
    expect(hasMessageCache(out[2])).toBe(false);
    expect(hasBlockCache(out[4])).toBe(true); // ④ tail

    // Unmarked middles (old step, current user) are NOT breakpoints.
    expect(hasMessageCache(out[1]) || hasBlockCache(out[1])).toBe(false);
    expect(hasMessageCache(out[3]) || hasBlockCache(out[3])).toBe(false);
  });

  it("no Task Context (no ② marker) but a tool boundary → ③ + ④, ② skipped", () => {
    const msgs: ModelMessage[] = [
      { role: "user", content: "task" }, // 0
      markToolBoundary(toolResult("tc_1")), // 1  ③
      asst("tail"), // 2  ④
    ];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    expect(hasBlockCache(out[1])).toBe(true); // ③ block-level (tool)
    expect(hasBlockCache(out[2])).toBe(true); // ④
    expect(hasMessageCache(out[0]) || hasBlockCache(out[0])).toBe(false); // no ② (no marker)
  });

  it("Task Context but no reduced tool → ② + ④ only, ③ skipped", () => {
    const msgs: ModelMessage[] = [
      markSummaryBoundary({ role: "user", content: "Task Context" }), // 0 ②
      { role: "user", content: "only turn (current)" }, // 1
      asst("reply"), // 2 ④ tail
    ];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    expect(hasBlockCache(out[0])).toBe(true); // ②
    expect(hasBlockCache(out[2])).toBe(true); // ④
    // index 1 carries nothing — no tool-boundary marker → ③ not placed.
    expect(hasMessageCache(out[1]) || hasBlockCache(out[1])).toBe(false);
  });

  it("does not mutate the input array", () => {
    const msgs: ModelMessage[] = [{ role: "system", content: "ctx" }, { role: "user", content: "u" }, asst("a")];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    expect(out).not.toBe(msgs);
    expect(hasMessageCache(msgs[0])).toBe(false); // original untouched
  });
});
