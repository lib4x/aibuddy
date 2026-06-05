/**
 * Worker helper unit tests.
 *
 * Both helpers are pure — easy to get silently wrong (e.g. anchor picks the
 * last entry instead of the first; pickTurn returns truthy on malformed
 * input). These tests pin behavior.
 */

import { describe, expect, it } from "vitest";

import type {
  CompactionEntry,
  RawSupersession,
  ZapvolMessage,
} from "@zapvol/common";

import { pickTurnUserAndAssistant, resolveSupersessions } from "../worker-helpers";

// ---------------------------------------------------------------------------
// pickTurnUserAndAssistant
// ---------------------------------------------------------------------------

describe("pickTurnUserAndAssistant", () => {
  it("returns {user, assistant} for a well-formed [user, assistant] array", () => {
    const user = { id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] } as unknown as ZapvolMessage;
    const asst = { id: "a1", role: "assistant", parts: [{ type: "text", text: "hello" }] } as unknown as ZapvolMessage;

    const turn = pickTurnUserAndAssistant([user, asst]);
    expect(turn).not.toBeNull();
    expect(turn!.user.id).toBe("u1");
    expect(turn!.assistant.id).toBe("a1");
  });

  it("positional contract — assistant MUST be last; [assistant, user] is malformed → null", () => {
    // findTurnMessages always returns [prev?, target_assistant]; reversed
    // order is never produced. The helper is position-strict on purpose so a
    // chained `[prev_assistant, target_assistant]` array doesn't silently
    // bind the wrong assistant as the turn anchor.
    const user = { id: "u1", role: "user", parts: [] } as unknown as ZapvolMessage;
    const asst = { id: "a1", role: "assistant", parts: [] } as unknown as ZapvolMessage;

    expect(pickTurnUserAndAssistant([asst, user])).toBeNull();
  });

  it("returns null when assistant present but user missing (first-turn edge case)", () => {
    const asst = { id: "a1", role: "assistant", parts: [] } as unknown as ZapvolMessage;
    expect(pickTurnUserAndAssistant([asst])).toBeNull();
  });

  it("returns null when user present but assistant missing", () => {
    const user = { id: "u1", role: "user", parts: [] } as unknown as ZapvolMessage;
    expect(pickTurnUserAndAssistant([user])).toBeNull();
  });

  it("returns null for empty array", () => {
    expect(pickTurnUserAndAssistant([])).toBeNull();
  });

  it("rejects chained-assistant: [prev_assistant, target_assistant] → null (no user anchor)", () => {
    // Real-world case findTurnMessages can produce when the message before
    // target_assistant is itself an assistant (chained turn from a previous
    // V2-style replace or subagent inline). Must be rejected — there's no
    // user prompt anchoring the extraction.
    const prevAsst = { id: "a0", role: "assistant", parts: [] } as unknown as ZapvolMessage;
    const targetAsst = { id: "a1", role: "assistant", parts: [] } as unknown as ZapvolMessage;
    expect(pickTurnUserAndAssistant([prevAsst, targetAsst])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// resolveSupersessions
// ---------------------------------------------------------------------------

function makeEntry(id: number): CompactionEntry {
  return {
    id,
    taskId: "t1",
    entryType: "fact",
    content: { statement: `entry ${id}` },
    confidence: "high",
    assistantId: "a1",
    addedAt: new Date(),
    supersededByEntryId: null,
    supersededAt: null,
    supersededReason: null,
  };
}

describe("resolveSupersessions", () => {
  it("empty raw input → empty output", () => {
    expect(resolveSupersessions([], [makeEntry(100)])).toEqual([]);
  });

  it("anchors all supersessions to the first inserted entry's ID", () => {
    const raw: RawSupersession[] = [
      { entryId: 10, reason: "user changed goal" },
      { entryId: 20, reason: "fact corrected" },
    ];
    const inserted = [makeEntry(100), makeEntry(101), makeEntry(102)];

    const resolved = resolveSupersessions(raw, inserted);
    expect(resolved).toHaveLength(2);
    expect(resolved[0]).toEqual({ entryId: 10, byEntryId: 100, reason: "user changed goal" });
    expect(resolved[1]).toEqual({ entryId: 20, byEntryId: 100, reason: "fact corrected" });
  });

  it("no new entries + supersessions exist → byEntryId stays null (goal abandonment)", () => {
    const raw: RawSupersession[] = [{ entryId: 5, reason: "abandoned" }];
    const resolved = resolveSupersessions(raw, []);
    expect(resolved).toHaveLength(1);
    expect(resolved[0].byEntryId).toBeNull();
    expect(resolved[0].reason).toBe("abandoned");
  });

  it("preserves the original entryId — never confuses 'what to supersede' with 'who supersedes'", () => {
    const raw: RawSupersession[] = [{ entryId: 42 }];
    const inserted = [makeEntry(999)];
    const resolved = resolveSupersessions(raw, inserted);
    expect(resolved[0].entryId).toBe(42); // unchanged
    expect(resolved[0].byEntryId).toBe(999); // anchored
  });

  it("propagates the reason field when present, omits when absent", () => {
    const raw: RawSupersession[] = [{ entryId: 1, reason: "x" }, { entryId: 2 }];
    const resolved = resolveSupersessions(raw, [makeEntry(50)]);
    expect(resolved[0].reason).toBe("x");
    expect(resolved[1].reason).toBeUndefined();
  });
});
