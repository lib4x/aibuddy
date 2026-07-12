/**
 * L3 — pure reducers: drop (recovery-pointer placeholders) + replay (Phase-1 projection:
 * summary collapse + per-part swap). Both pure over their inputs.
 */

import { afterEach, describe, expect, it } from "vitest";

import { noopLogger, setLogger, type Logger } from "../../../logger";
import { addressKey, type PartAddress, type PartMessage, type UIPart } from "../part-message";
import { drop, replay } from "../reducers";
import { createSnapshotStore, summaryKey, type PartSnapshot, type SummarySnapshot } from "../snapshot-store";

const textPart = (text: string): UIPart => ({ type: "text", text }) as UIPart;

/** Capture warn events so tests can assert the coverage-miss warn fires (genuine miss) or not (checkpoint no-op). */
function captureWarnings(): { warnings: string[] } {
  const warnings: string[] = [];
  const logger: Logger = {
    debug() {},
    info() {},
    warn(event: string) {
      warnings.push(event);
    },
    error() {},
    child() {
      return logger;
    },
  };
  setLogger(logger);
  return { warnings };
}

const pm = (address: PartAddress, opts: Partial<PartMessage> = {}): PartMessage => ({
  address,
  role: "assistant",
  tokens: opts.tokens ?? 500,
  part: opts.part ?? textPart("raw content"),
});

describe("drop", () => {
  it("tool part → placeholder recovers via view_tool_call, method 'drop'", () => {
    const r = drop(pm({ by: "tool", toolCallId: "tc_1" }));
    expect((r.part as { text: string }).text).toContain('view_tool_call("tc_1")');
    expect(r.snapshot).toMatchObject({ kind: "part", method: "drop", rawTokens: 500 });
  });

  it("reduced part is much smaller than the raw", () => {
    const r = drop(pm({ by: "tool", toolCallId: "tc_1" }, { tokens: 5000 }));
    const snap = r.snapshot as PartSnapshot;
    expect(snap.reducedTokens).toBeLessThan(snap.rawTokens);
  });
});

describe("replay — per-part swap", () => {
  it("swaps in a stored reduced form by addressKey; leaves un-stored parts untouched", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const toolAddr: PartAddress = { by: "tool", toolCallId: "tc_1" };
    await store.put(addressKey(toolAddr), {
      kind: "part",
      method: "llm",
      part: textPart("COMPACTED"),
      rawTokens: 1000,
      reducedTokens: 20,
    });

    const parts = [
      pm(toolAddr, { part: textPart("raw tool output") }),
      pm({ by: "content", hash: "h9" }, { part: textPart("kept raw") }),
    ];
    const out = replay(parts, store);

    expect((out[0].part as { text: string }).text).toBe("COMPACTED");
    expect(out[0].tokens).toBe(20);
    expect((out[1].part as { text: string }).text).toBe("kept raw"); // un-stored → unchanged
  });

  it("identity when store is empty", () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const parts = [pm({ by: "tool", toolCallId: "tc_1" }), pm({ by: "content", hash: "h1" })];
    expect(replay(parts, store)).toEqual(parts);
  });
});

describe("replay — advancing-summary collapse", () => {
  afterEach(() => setLogger(noopLogger));

  it("replaces the covered prefix (through coverage boundary) with one summary part", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const boundary: PartAddress = { by: "tool", toolCallId: "tc_2" };
    const summary: SummarySnapshot = {
      kind: "summary",
      content: "SUMMARY of turns 1-2",
      coverage: addressKey(boundary), // through tc_2
      prevKey: null,
      seq: 0,
      reducedTokens: 40,
    };
    await store.put(summaryKey(addressKey(boundary)), summary);

    const parts = [
      pm({ by: "tool", toolCallId: "tc_1" }, { part: textPart("old 1") }),
      pm(boundary, { part: textPart("old 2 (boundary)") }),
      pm({ by: "content", hash: "h_new" }, { part: textPart("recent, kept") }),
    ];
    const out = replay(parts, store);

    expect(out).toHaveLength(2); // [summary, recent]
    expect((out[0].part as { text: string }).text).toContain("SUMMARY of turns 1-2");
    expect((out[0].part as { text: string }).text).toContain("## Task Context"); // framing header
    expect(out[0].role).toBe("user");
    expect((out[1].part as { text: string }).text).toBe("recent, kept");
  });

  it("genuine coverage-miss (boundary absent, no leading summary) → skips defensively AND warns", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    await store.put(summaryKey("t:missing"), {
      kind: "summary",
      content: "S",
      coverage: "t:missing",
      prevKey: null,
      seq: 0,
      reducedTokens: 10,
    });
    const { warnings } = captureWarnings();
    const parts = [pm({ by: "tool", toolCallId: "tc_1" })];
    expect(replay(parts, store)).toHaveLength(1); // unchanged, no crash
    expect(warnings).toContain("compaction.summary_coverage_miss"); // real miss → visible
  });

  it("checkpoint-aware: parts already led by a Task Context block → summary is an idempotent no-op", async () => {
    // Simulates step re-replaying preflight's already-folded M0: the coverage boundary is gone (folded
    // into the summary), but the materialized Task Context block leads the parts. Must NOT re-fold or
    // drop the tail — just pass through (and not fire the coverage-miss warn).
    const store = createSnapshotStore({ taskId: "t1" });
    const coverage = addressKey({ by: "tool", toolCallId: "tc_folded" });
    await store.put(summaryKey(coverage), {
      kind: "summary",
      content: "SUMMARY of turns 1-2",
      coverage, // boundary already folded away — absent from the parts below
      prevKey: null,
      seq: 0,
      reducedTokens: 40,
    });
    const { warnings } = captureWarnings();
    const parts = [
      pm({ by: "ephemeral", at: "0:0" }, { part: textPart("## Task Context\n\nSUMMARY of turns 1-2") }),
      pm({ by: "content", hash: "h_new" }, { part: textPart("recent, kept") }),
    ];
    const out = replay(parts, store);

    expect(out).toHaveLength(2); // not re-folded, not dropped
    expect((out[0].part as { text: string }).text).toContain("## Task Context");
    expect((out[1].part as { text: string }).text).toBe("recent, kept");
    expect(warnings).not.toContain("compaction.summary_coverage_miss"); // checkpoint no-op → silent
  });
});
