/**
 * pickStableReadAnchor — read-side hysteresis for the V2 segmented engine.
 *
 * Core invariant: the boundary HOLDS byte-stable across appended turns (same
 * assistantId returned) until the raw window crosses the HIGH watermark, then
 * SNAPS forward in one chunk down to the LOW watermark. This is what keeps the
 * front Task Context block cacheable across turns (vs. plain pickReadAnchor, which
 * advances ~1 turn every turn).
 */

import { describe, expect, it } from "vitest";

import type { ZapvolMessage } from "@zapvol/common";

import { pickStableReadAnchor } from "../read-window";

// Each user+assistant pair is one turn. The text drives estimateTokens (~chars/4),
// so we size turns by repeating a token-ish word.
function turn(n: number, weight: number): ZapvolMessage[] {
  const body = "word ".repeat(weight); // ~ (5*weight)/4 tokens
  return [
    { id: `u${n}`, role: "user", parts: [{ type: "text", text: `q${n} ${body}` }] } as unknown as ZapvolMessage,
    { id: `a${n}`, role: "assistant", parts: [{ type: "text", text: `r${n} ${body}` }] } as unknown as ZapvolMessage,
  ];
}

/** Build a conversation of `count` completed turns, each ~`weight`. */
function convo(count: number, weight: number): ZapvolMessage[] {
  const out: ZapvolMessage[] = [];
  for (let i = 1; i <= count; i++) out.push(...turn(i, weight));
  return out;
}

const OPTS = { keepRawTurns: 1, rawBudgetHigh: 1000, rawBudgetLow: 500 };

describe("pickStableReadAnchor", () => {
  it("all turns fit under HIGH → null (everything raw)", () => {
    // 3 tiny turns, well under rawBudgetHigh.
    expect(pickStableReadAnchor(convo(3, 5), OPTS)).toBeNull();
  });

  it("no completed turns → null", () => {
    const onlyUser = [{ id: "u1", role: "user", parts: [{ type: "text", text: "hi" }] } as unknown as ZapvolMessage];
    expect(pickStableReadAnchor(onlyUser, OPTS)).toBeNull();
  });

  it("holds the same anchor across appended turns until a high-water crossing", () => {
    // Size turns so a few of them sit between LOW and HIGH. ~150 tokens/turn.
    const weight = 120; // ~150 tokens per (user|assistant) message, ~300/turn

    const anchors: (string | null)[] = [];
    for (let count = 1; count <= 8; count++) {
      anchors.push(pickStableReadAnchor(convo(count, weight), OPTS));
    }

    // Once it engages, consecutive turns must repeat the SAME anchor for a stretch
    // (the "hold"), with only occasional changes (the "snap"). Count distinct
    // non-null values and the number of changes.
    const engaged = anchors.filter((a): a is string => a !== null);
    expect(engaged.length).toBeGreaterThan(0);

    let changes = 0;
    for (let i = 1; i < anchors.length; i++) {
      if (anchors[i] !== anchors[i - 1]) changes++;
    }
    // Plain (non-sticky) selection would change almost every turn (~7 changes over
    // 8 samples). Hysteresis must hold across multiple turns → far fewer changes.
    expect(changes).toBeLessThan(anchors.length - 1);

    // And there must be at least one true "hold" (two consecutive identical non-null).
    const heldSomewhere = engaged.some((a, i) => i > 0 && a === engaged[i - 1]);
    expect(heldSomewhere).toBe(true);
  });

  it("respects the keepRawTurns floor — never summarizes the newest turn", () => {
    // One oversized newest turn alone exceeds HIGH; floor keeps it raw.
    const msgs = convo(1, 2000); // single huge turn
    expect(pickStableReadAnchor(msgs, OPTS)).toBeNull(); // can't summarize the only/newest turn
  });

  it("snaps forward (anchor advances) once enough old turns accumulate", () => {
    const weight = 200; // ~250 tokens/msg
    const few = pickStableReadAnchor(convo(3, weight), OPTS);
    const many = pickStableReadAnchor(convo(12, weight), OPTS);
    // With many turns the boundary must have advanced past where it was with few.
    expect(many).not.toBeNull();
    if (few !== null && many !== null) {
      // anchors are aN ids; the "many" anchor must be a strictly later turn.
      const fewN = Number(few.slice(1));
      const manyN = Number(many.slice(1));
      expect(manyN).toBeGreaterThan(fewN);
    }
  });
});
