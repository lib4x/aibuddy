/**
 * L6 — compact assembly: reconstruct → restore → sentinel/anti-thrash gate → continue → project.
 * Fake shrink + in-memory store + fresh state keep it pure. Verifies both sources, the gate, and
 * that reductions land in the store + shrink the output.
 */

import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";

import { compact } from "../compact";
import { createCompactorState } from "../compactor-state";
import type { DeriveDeps } from "../derive";
import { addressKey } from "../part-message";
import { CALIBRATION_KEY, createSnapshotStore, type PartSnapshot } from "../snapshot-store";

const neverShrink: DeriveDeps["shrink"] = async () => null;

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

const budget = { trigger: 1000, stop: 500 };

describe("compact — gating", () => {
  it("under trigger → restore-only, no reduction, no store writes", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const out = await compact({
      source: { kind: "model", messages: convo(40) }, // small
      store,
      state: createCompactorState(),
      shrink: neverShrink,
      budget,
      preferShrink: false,
    });
    expect(out.compacted).toBe(false);
    expect(out.exhausted).toBe(false);
    expect([...store.parts().keys()]).toEqual([]);
    expect(out.modelMessages.length).toBeGreaterThan(0);
  });

  it("over trigger → continue drops the tool, stores it, shrinks the projected output", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const out = await compact({
      source: { kind: "model", messages: convo(20_000) }, // ~5k tokens tool output
      store,
      state: createCompactorState(),
      shrink: neverShrink, // preferShrink false anyway
      budget,
      preferShrink: false,
    });
    expect(out.compacted).toBe(true);
    const snap = store.get(addressKey({ by: "tool", toolCallId: "tc_1" })) as PartSnapshot;
    expect(snap?.method).toBe("drop");
  });

  it("anti-thrash: state with 2 prior ineffective results → skips continue even when over trigger", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState();
    state.recordResult(2000, 1990); // ineffective #1
    state.recordResult(2000, 1985); // ineffective #2 → thrash guard armed
    const out = await compact({
      source: { kind: "model", messages: convo(20_000) },
      store,
      state,
      shrink: neverShrink,
      budget,
      preferShrink: false,
    });
    expect(out.compacted).toBe(false); // gated off despite being over trigger
    expect([...store.parts().keys()]).toEqual([]);
  });
});

describe("compact — successive over-budget calls both fire (regression)", () => {
  it("a second over-budget compaction over the same state still fires (not stuck after the first)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const state = createCompactorState(); // shared across both calls, like an engine instance

    const r1 = await compact({
      source: { kind: "model", messages: convo(20_000, "tc_1") },
      store,
      state,
      shrink: neverShrink,
      budget,
      preferShrink: false,
    });
    expect(r1.compacted).toBe(true);

    // New growth (different tool) also over budget → must still compact. Without a real-usage
    // observation the calibration offset stays 0, so the decision is the raw (over-trigger) estimate.
    const r2 = await compact({
      source: { kind: "model", messages: convo(20_000, "tc_2") },
      store,
      state,
      shrink: neverShrink,
      budget,
      preferShrink: false,
    });
    expect(r2.compacted).toBe(true);
  });
});

describe("compact — preferShrink uses the injected shrink", () => {
  it("preflight (preferShrink) shrinks via the lever instead of dropping", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const shrink: DeriveDeps["shrink"] = async (pm) => {
      const part = { type: "text", text: "COMPACTED" } as never;
      return { part, snapshot: { kind: "part", method: "llm", part, rawTokens: pm.tokens, reducedTokens: 20 } };
    };
    const out = await compact({
      source: { kind: "model", messages: convo(20_000) },
      store,
      state: createCompactorState(),
      shrink,
      budget,
      preferShrink: true,
    });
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
    const out = await compact({
      source: { kind: "model", messages: convo(20_000) },
      store,
      state: createCompactorState(),
      shrink: neverShrink,
      budget,
      preferShrink: false,
    });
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
    // oldest tool huge, newest small → oldest-first drop hits tc_old, stops before tc_new.
    const out = await compact({
      source: { kind: "model", messages: twoToolConvo(20_000, 20) },
      store,
      state: createCompactorState(),
      shrink: neverShrink,
      budget,
      preferShrink: false,
    });
    const { calls, results } = structure(out.modelMessages);
    expect(calls).toContain("tc_new"); // newest pair survives
    expect(results).toContain("tc_new");
    expect(calls).not.toContain("tc_old"); // oldest dropped, both sides gone
    expect(results).not.toContain("tc_old");
    expect(new Set(results)).toEqual(new Set(calls)); // no orphan
  });
});

describe("compact — cross-turn calibration seeding (real anchor + delta)", () => {
  it("preflight seeds the persisted offset → a raw-under-trigger context compacts on the real anchor", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(CALIBRATION_KEY, { kind: "calibration", offset: 5000 }); // prior turn under-estimated by 5k
    const out = await compact({
      source: { kind: "model", messages: convo(40) }, // raw estimate well under trigger (1000)
      store,
      state: createCompactorState(),
      shrink: neverShrink,
      budget,
      preferShrink: false,
      seedCalibration: true,
    });
    // raw is tiny but seeded offset pushes the CALIBRATED size over trigger → it acts (drops the tool)
    expect(out.compacted).toBe(true);
    expect(store.get(addressKey({ by: "tool", toolCallId: "tc_1" }))).toMatchObject({ method: "drop" });
  });

  it("without seedCalibration the same context stays under trigger (restore-only)", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(CALIBRATION_KEY, { kind: "calibration", offset: 5000 });
    const out = await compact({
      source: { kind: "model", messages: convo(40) },
      store,
      state: createCompactorState(),
      shrink: neverShrink,
      budget,
      preferShrink: false,
      // seedCalibration omitted → offset stays 0 → raw estimate governs → under trigger
    });
    expect(out.compacted).toBe(false);
  });
});

describe("compact — restore-first uses stored forms before measuring", () => {
  it("a pre-stored tiny form keeps a huge convo under budget without any new reduction", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(addressKey({ by: "tool", toolCallId: "tc_1" }), {
      kind: "part",
      method: "llm",
      part: { type: "text", text: "tiny" } as never,
      rawTokens: 5000,
      reducedTokens: 20,
    });
    const out = await compact({
      source: { kind: "model", messages: convo(20_000) },
      store,
      state: createCompactorState(),
      shrink: neverShrink,
      budget,
      preferShrink: false,
    });
    expect(out.compacted).toBe(false); // restore alone brought it under trigger
  });
});
