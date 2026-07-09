/**
 * L6 — compact assembly: replay → anchor/anti-thrash gate → continue → project. The gate reads the
 * state's decision (real anchor + increment), NOT the replayed char size — so tests seed an anchor to
 * mean "over budget." Fake shrink + in-memory store keep it pure. The core `compact` takes already-
 * reconstructed parts; the two entrypoints (`compactPreflight` / `compactStep`) own reconstruction,
 * preferShrink, cross-turn seed, and exhaustion handling.
 */

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import type { BudgetPolicy } from "../../budget";
import { compact, compactPreflight, type CompactContext } from "../compact";
import { createCompactorState, type CompactorState } from "../compactor-state";
import { addressKey, toPartMessages } from "../part-message";
import type { ReduceDeps } from "../reducers";
import { ANCHOR_KEY, createSnapshotStore, type PartSnapshot, type SnapshotStore } from "../snapshot-store";

const neverShrink: ReduceDeps["shrink"] = async () => null;

// Only trigger / stop drive reduce; the rest are along for the BudgetPolicy shape.
const budget: BudgetPolicy = {
  wEff: 1538,
  overhead: { instructionsTokens: 0, toolsTokens: 0 },
  buffer: 500,
  trigger: 1000,
  stop: 500,
};

/** ctx for the core `compact` (reconstruct done by the caller). */
function mkCtx(
  store: SnapshotStore,
  state: CompactorState,
  shrink: ReduceDeps["shrink"] = neverShrink,
): CompactContext {
  return { store, state, shrink, budget };
}

/** A conversation whose single tool output is `size` chars — tune to sit over/under budget. */
function convo(size: number, id = "tc_1"): ModelMessage[] {
  return [
    { role: "user", content: "do the thing" },
    { role: "assistant", content: [{ type: "tool-call", toolCallId: id, toolName: "read", input: { path: "x" } }] },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: id,
          toolName: "read",
          output: { type: "json", value: { data: "x".repeat(size) } },
        },
      ],
    },
  ] as unknown as ModelMessage[];
}

/** Reconstruct model messages into the parts the core `compact` consumes. */
const parts = (messages: ModelMessage[]) => toPartMessages({ kind: "model", messages });

describe("compact — gating", () => {
  it("under trigger → replay-only, no reduction, no store writes", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const out = await compact(parts(convo(40)), mkCtx(store, createCompactorState()), false); // small
    expect(out.compacted).toBe(false);
    expect(out.exhausted).toBe(false);
    expect([...store.parts().keys()]).toEqual([]);
    expect(out.modelMessages.length).toBeGreaterThan(0);
  });

  it("over trigger → continue drops the tool, stores it, shrinks the projected output", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState();
    state.seedAnchor(5000, 0); // real anchor 5k, over the 1k trigger (the gate reads the anchor, not raw chars)
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), false);
    expect(out.compacted).toBe(true);
    const snap = store.get(addressKey({ by: "tool", toolCallId: "tc_1" })) as PartSnapshot;
    expect(snap?.method).toBe("drop");
  });

  it("anti-thrash: state with 2 prior ineffective results → skips continue even when over trigger", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState();
    state.seedAnchor(5000, 0); // over trigger → the thrash guard (not the threshold) is what gates it off
    state.recordResult(2000, 1990); // ineffective #1
    state.recordResult(2000, 1985); // ineffective #2 → thrash guard armed
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), false);
    expect(out.compacted).toBe(false); // gated off despite being over trigger
    expect([...store.parts().keys()]).toEqual([]);
  });
});

describe("compact — successive over-budget calls both fire (regression)", () => {
  it("a second over-budget compaction over the same state still fires (not stuck after the first)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState(); // shared across both calls, like an engine instance
    state.seedAnchor(5000, 0); // real anchor over trigger; stays over across both growths

    const r1 = await compact(parts(convo(20_000, "tc_1")), mkCtx(store, state), false);
    expect(r1.compacted).toBe(true);

    // Second over-budget growth (different tool) must still fire — the first (effective) compaction
    // reset the thrash guard, and the seeded anchor keeps the decision over trigger.
    const r2 = await compact(parts(convo(20_000, "tc_2")), mkCtx(store, state), false);
    expect(r2.compacted).toBe(true);
  });
});

describe("compact — always attempts the injected shrink", () => {
  it("shrinks via the reducer instead of dropping when shrink returns a form", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const shrink: ReduceDeps["shrink"] = async (pm) => {
      const part = { type: "text", text: "COMPACTED" } as never;
      return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: pm.tokens, reducedTokens: 20 } };
    };
    const state = createCompactorState();
    state.seedAnchor(5000, 0); // over the 1k trigger
    const out = await compact(parts(convo(20_000)), mkCtx(store, state, shrink), true);
    expect(out.compacted).toBe(true);
    const snap = store.get(addressKey({ by: "tool", toolCallId: "tc_1" })) as PartSnapshot;
    expect(snap?.method).toBe("llm");
  });
});

/**
 * Collect tool-call / tool-result ids + the role sequence from a ModelMessage[]. The provider
 * contract: every tool-result has a matching tool-call (no orphan either way), and no two adjacent
 * messages share a role. This is the invariant a DROP must not break (dropping a tool must remove
 * its call AND result together, since they are one atomic UIMessage part).
 */
function structure(messages: ModelMessage[]): { calls: string[]; results: string[]; roles: string[] } {
  const calls: string[] = [];
  const results: string[] = [];
  const roles: string[] = [];
  for (const msg of messages) {
    roles.push(msg.role);
    const content = msg.content;
    if (typeof content === "string") continue;
    for (const part of content as Array<Record<string, unknown>>) {
      if (part.type === "tool-call") calls.push(String(part.toolCallId));
      if (part.type === "tool-result") results.push(String(part.toolCallId));
    }
  }
  return { calls, results, roles };
}

/** Two tool turns, tunable output size each — lets a drop hit only the oldest. */
function twoToolConvo(size1: number, size2: number): ModelMessage[] {
  return [
    { role: "user", content: "start" },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "tc_old", toolName: "read", input: { path: "a" } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "tc_old",
          toolName: "read",
          output: { type: "json", value: { d: "x".repeat(size1) } },
        },
      ],
    },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "tc_new", toolName: "read", input: { path: "b" } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "tc_new",
          toolName: "read",
          output: { type: "json", value: { d: "x".repeat(size2) } },
        },
      ],
    },
  ] as unknown as ModelMessage[];
}

describe("compact — projected output stays structurally valid after a drop (no orphan tool pairing)", () => {
  it("dropping the sole tool removes BOTH its call and result — no orphan", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState();
    state.seedAnchor(5000, 0); // over the 1k trigger
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), false);
    expect(out.compacted).toBe(true);
    const { calls, results, roles } = structure(out.modelMessages);
    expect(calls).not.toContain("tc_1"); // call gone
    expect(results).not.toContain("tc_1"); // result gone too (atomic) — not orphaned
    // every surviving result still has its call, and vice versa
    expect(new Set(results)).toEqual(new Set(calls));
    // no two adjacent messages share a role (provider alternation)
    expect(roles.every((r, i) => i === 0 || r !== roles[i - 1])).toBe(true);
  });

  it("dropping the OLDEST of two tools keeps the newest pair intact", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState();
    state.seedAnchor(5000, 0); // over the 1k trigger
    // oldest tool huge, newest small → oldest-first drop hits tc_old, stops before tc_new.
    const out = await compact(parts(twoToolConvo(20_000, 20)), mkCtx(store, state), false);
    const { calls, results } = structure(out.modelMessages);
    expect(calls).toContain("tc_new"); // newest pair survives
    expect(results).toContain("tc_new");
    expect(calls).not.toContain("tc_old"); // oldest dropped, both sides gone
    expect(results).not.toContain("tc_old");
    expect(new Set(results)).toEqual(new Set(calls)); // no orphan
  });
});

describe("compact — anchor affects the gate (real anchor + increment)", () => {
  it("a seeded anchor pushes a raw-under-trigger context over trigger → compacts", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState();
    state.seedAnchor(5000, 0); // seeded real anchor 5k (well over the 1k trigger), no increment
    const out = await compact(parts(convo(40)), mkCtx(store, state), false); // raw estimate well under trigger
    // raw is tiny but the seeded anchor puts the decision (anchor + increment) over trigger → it acts (drops the tool)
    expect(out.compacted).toBe(true);
    expect(store.get(addressKey({ by: "tool", toolCallId: "tc_1" }))).toMatchObject({ method: "drop" });
  });

  it("no anchor → the same tiny context stays under trigger (replay-only)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const out = await compact(parts(convo(40)), mkCtx(store, createCompactorState()), false);
    expect(out.compacted).toBe(false);
  });
});

describe("compactPreflight — cross-turn anchor seed", () => {
  it("seeds the persisted anchor from the store into the shared state", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(ANCHOR_KEY, { kind: "anchor", prevRealTokens: 5000 });
    const state = createCompactorState();
    await compactPreflight([], { store, state, shrink: neverShrink, budget });
    expect(state.anchor()).toBe(5000); // seeded from the persisted real anchor
  });
});

describe("compact — replay applies stored forms to the projection (independent of the anchor gate)", () => {
  it("a pre-stored tiny form is swapped into the output; anchor under trigger → replay-only", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(addressKey({ by: "tool", toolCallId: "tc_1" }), {
      kind: "part",
      method: "llm",
      part: { type: "text", text: "tiny" } as never,
      rawTokens: 5000,
      reducedTokens: 20,
    });
    const state = createCompactorState();
    state.seedAnchor(300, 0); // anchor reflects the already-reduced reality → under the 1k trigger
    const out = await compact(parts(convo(20_000)), mkCtx(store, state), false);
    expect(out.compacted).toBe(false); // gate is anchor-based and under trigger → no new reduction
    expect(JSON.stringify(out.modelMessages)).not.toContain("x".repeat(1000)); // raw swapped out by replay
  });
});
