import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { markPrefixCacheBoundary, markTaskContextAnchor } from "@aibuddy/ai";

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

  it("Task Context + completed turn + current turn → ② (marked user, block), ③ prior-turn end, ④ tail", () => {
    const msgs: ModelMessage[] = [
      markTaskContextAnchor({ role: "user", content: "Task Context: summary…" }), // 0  ② turn-summary anchor
      { role: "user", content: "turn 1" }, // 1
      asst("turn 1 reply"), // 2  ③ end of completed turns
      { role: "user", content: "turn 2 (current)" }, // 3  last user
      asst("turn 2 step output"), // 4  ④ tail
    ];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);

    // ② is now a user message located by the aibuddy.taskContext marker → block-level
    // (NOT message-level — that's reserved for the defensive system branch).
    expect(hasBlockCache(out[0])).toBe(true); // ② block-level on the Task Context summary
    expect(hasMessageCache(out[0])).toBe(false);
    expect(hasBlockCache(out[2])).toBe(true); // ③ block-level on the prior turn's (assistant) end
    expect(hasBlockCache(out[4])).toBe(true); // ④ block-level on the tail's last block

    // The volatile middle (current user trigger) is NOT a breakpoint.
    expect(hasMessageCache(out[3]) || hasBlockCache(out[3])).toBe(false);
    // The unmarked completed-turn user (turn 1) is NOT ② — only the marked one is.
    expect(hasMessageCache(out[1]) || hasBlockCache(out[1])).toBe(false);
  });

  it("no Task Context (no marker) → ③ + ④ only, ② skipped", () => {
    const msgs: ModelMessage[] = [
      { role: "user", content: "turn 1" }, // 0
      asst("reply 1"), // 1  ③
      { role: "user", content: "turn 2" }, // 2 last user
      asst("reply 2"), // 3  ④ tail
    ];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    expect(hasBlockCache(out[1])).toBe(true); // ③ block-level (assistant)
    expect(hasBlockCache(out[3])).toBe(true); // ④
  });

  it("③ on a tool-role message → BLOCK-level (survives the adapter's tool/user merge)", () => {
    // A prior turn that ended on a tool result (e.g. abort / HITL), so ③ lands on `tool`.
    const toolMsg = {
      role: "tool",
      content: [{ type: "tool-result", toolCallId: "tc_0", toolName: "t", output: { type: "json", value: { ok: 1 } } }],
    } as unknown as ModelMessage;
    const msgs: ModelMessage[] = [
      { role: "user", content: "turn 1" }, // 0
      toolMsg, // 1  ③ — prior turn ended on a tool result
      { role: "user", content: "turn 2 (current)" }, // 2  last user
      asst("turn 2 output"), // 3  ④ tail
    ];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    // Must be block-level (on the tool-result part), NOT message-level — message-level would be
    // dropped/migrated when the adapter folds the tool message into the adjacent user block.
    expect(hasBlockCache(out[1])).toBe(true);
    expect(hasMessageCache(out[1])).toBe(false);
    expect(hasBlockCache(out[3])).toBe(true); // ④
  });

  it("Task Context but no completed prior turn → ③ collapses into ②, not double-marked", () => {
    const msgs: ModelMessage[] = [
      markTaskContextAnchor({ role: "user", content: "Task Context" }), // 0 ② (priorIdx would be 0 too → skipped)
      { role: "user", content: "only turn (current)" }, // 1 last user
      asst("reply"), // 2 ④ tail
    ];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    expect(hasBlockCache(out[0])).toBe(true); // ② (marked user → block-level)
    expect(hasBlockCache(out[2])).toBe(true); // ④
    // index 1 (current user) carries nothing — ③ guard (priorIdx > summaryIdx) prevented a redundant mark.
    expect(hasMessageCache(out[1]) || hasBlockCache(out[1])).toBe(false);
  });

  it("does not mutate the input array", () => {
    const msgs: ModelMessage[] = [{ role: "system", content: "ctx" }, { role: "user", content: "u" }, asst("a")];
    const out = markPrefixCacheBoundary(msgs, ANTHROPIC);
    expect(out).not.toBe(msgs);
    expect(hasMessageCache(msgs[0])).toBe(false); // original untouched
  });
});
