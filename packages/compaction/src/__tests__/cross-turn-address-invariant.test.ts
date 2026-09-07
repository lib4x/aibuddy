/**
 * Phase-0 GUARDRAIL — cross-turn address invariant.
 *
 * Locks THE property the incremental-compaction redesign must not break:
 *
 *   addressFrom( a snapshot written during a STEP, ModelMessage source )
 *     ===
 *   addressFrom( the same logical part, re-derived by NEXT-TURN preflight from RAW AppMessage history )
 *
 * Why it matters: the durable store (task_message) is always RAW; compaction NEVER persists its
 * compacted form there. Cross-turn continuity relies on next-turn `runPreflight` reconstructing the
 * SAME addresses from raw so it can look up the persisted snapshots (part reductions + summary
 * coverage). If a step-derived address drifts from a preflight-derived one, the lookup misses →
 * `summary_coverage_miss` → the folded prefix returns to context (bloat) — the occasional bug this
 * suite pins down.
 *
 * The redesign (engine holds authoritative PartMessage state; step ingests only the responseMessages
 * delta; summary stays a retained part instead of being re-recognized by text) must keep every case
 * here green. tool anchors are trivially stable (toolCallId); the fragile axis is CONTENT (content
 * hash across a UI↔Model round-trip) and the in-turn carry-forward RE-ENTRY (isSummaryAlreadyApplied).
 */

import { afterEach, describe, expect, it } from "vitest";

import { asUIMessages, type AppMessage } from "@aibuddy/common";
import { noopLogger, setLogger, type Logger } from "@aibuddy/logger";

import type { BudgetPolicy } from "../budget";
import { compact, runPreflight, type CompactContext } from "../compact";
import { createCompactionState } from "../compaction-state";
import { addressKey, hashText, toModelMessages, toPartMessages, type PartMessage } from "../part-message";
import { createSnapshotStore, summaryKey, type SnapshotStore } from "../snapshot/snapshot-store";
import { toModelMessages as uiMessagesToModelMessages } from "../utils/messages";

const COVERAGE_MISS = "compaction.summary_coverage_miss";

/** Capture warn events so a case can assert the coverage-miss warn does (miss) or does NOT (invariant holds) fire. */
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

// Only trigger / stop drive reduce; the rest are along for the BudgetPolicy shape.
const budget: BudgetPolicy = {
  wEff: 1538,
  overhead: { instructionsTokens: 0, toolsTokens: 0 },
  buffer: 500,
  trigger: 1000,
  stop: 500,
};

const neverShrink = async () => null;
const uselessFloor = async () => ({ content: "", reducedTokens: Number.MAX_SAFE_INTEGER });

function mkCtx(store: SnapshotStore): CompactContext {
  return {
    store,
    state: createCompactionState(),
    partReducer: neverShrink,
    summaryReducer: uselessFloor,
    budget,
    assistantId: "a1",
    normalizers: {},
  };
}

// A text ≥ ADDRESS_CANDIDATE_MIN_TOKENS (300) so it is CONTENT-addressed (hash), not ephemeral.
const bigText = (marker: string) => marker.repeat(8000);

// UI-shaped (durable) fixtures — the raw form `runPreflight` reconstructs each turn.
const userAppMsg = (id: string, text: string): AppMessage =>
  ({ id, role: "user", parts: [{ type: "text", text }] }) as unknown as AppMessage;
const toolAppMsg = (id: string, toolCallId: string, outputSize: number): AppMessage =>
  ({
    id,
    role: "assistant",
    parts: [
      {
        type: "tool-read",
        toolCallId,
        state: "output-available",
        input: { path: "x" },
        output: { data: "x".repeat(outputSize) },
      },
    ],
  }) as unknown as AppMessage;

/** Stable (persistable) address keys — excludes ephemeral (positional, never persisted / never an anchor). */
const stableKeys = (parts: PartMessage[]): string[] =>
  parts.filter((p) => p.address.by !== "ephemeral").map((p) => addressKey(p.address));

afterEach(() => setLogger(noopLogger));

describe("cross-turn address invariant — stable addresses survive the ModelMessage round-trip", () => {
  it("tool + content addresses are identical whether derived from raw-preflight or from a step re-entry", async () => {
    // Raw durable history with both a CONTENT-addressed text block and a TOOL-addressed part.
    const raw: AppMessage[] = [
      userAppMsg("u1", bigText("A")),
      toolAppMsg("a1", "tc_old", 8000),
      userAppMsg("u2", bigText("B")),
    ];

    // Source 1 — preflight reconstruction (raw AppMessage → Model → parts).
    const preflightModels = await uiMessagesToModelMessages(asUIMessages(raw));
    const partsPreflight = toPartMessages(preflightModels);

    // Source 2 — step re-entry: project those parts back to Model (what the engine returns to the SDK,
    // which v7 carries forward) and re-derive parts, exactly as `compactStep` does each step today.
    const carriedModels = await toModelMessages(partsPreflight);
    const partsStep = toPartMessages(carriedModels);

    const pre = stableKeys(partsPreflight);
    expect(pre.length).toBeGreaterThan(0); // guard: the fixture actually has stable-addressed parts
    expect(stableKeys(partsStep)).toEqual(pre); // the crux: no drift across the round-trip
  });
});

describe("cross-turn address invariant — next-turn preflight finds a prior turn's summary (zero miss)", () => {
  it("TOOL-anchored coverage: raw reconstruction re-derives the toolCallId → folds, no coverage-miss", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const coverage = addressKey({ by: "tool", toolCallId: "tc_old" });
    await store.put(summaryKey(coverage), {
      kind: "summary",
      content: "folded older history",
      coverage,
      prevKey: null,
      seq: 0,
      reducedTokens: 20,
    });

    // Same RAW history a later turn reloads from the durable store (unchanged — compaction never wrote to it).
    const raw: AppMessage[] = [
      userAppMsg("u1", "do the old thing"),
      toolAppMsg("a1", "tc_old", 40_000),
      userAppMsg("u2", "do the recent thing"),
      toolAppMsg("a2", "tc_recent", 40),
    ];

    const { warnings } = captureWarnings();
    const m0 = await runPreflight(raw, mkCtx(store));
    const serialized = JSON.stringify(m0);

    expect(warnings).not.toContain(COVERAGE_MISS); // coverage re-derived from raw → hit
    expect(serialized).toContain("## Task Context"); // summary materialized at the head
    expect(serialized).toContain("folded older history");
    expect(serialized).not.toContain("x".repeat(1000)); // the 40k-char old tool output folded away → bounded
  });

  it("CONTENT-anchored coverage (the fragile axis): raw reconstruction re-derives the same hash → folds, no miss", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const anchorText = bigText("A");
    // Coverage keyed by the CONTENT hash — the address that can drift if a UI↔Model round-trip perturbs text.
    const coverage = addressKey({ by: "content", hash: hashText(anchorText) });
    await store.put(summaryKey(coverage), {
      kind: "summary",
      content: "folded older history",
      coverage,
      prevKey: null,
      seq: 0,
      reducedTokens: 20,
    });

    const raw: AppMessage[] = [
      userAppMsg("u1", anchorText), // must re-hash to the SAME coverage key next turn
      userAppMsg("u2", "do the recent thing"),
    ];

    const { warnings } = captureWarnings();
    const m0 = await runPreflight(raw, mkCtx(store));
    const serialized = JSON.stringify(m0);

    expect(warnings).not.toContain(COVERAGE_MISS); // content hash stable across raw→model → coverage hit
    expect(serialized).toContain("## Task Context");
    expect(serialized).not.toContain(anchorText); // the anchored prefix folded away
  });
});

describe("cross-turn address invariant — in-turn carry-forward re-entry stays folded (locks isSummaryAlreadyApplied)", () => {
  it("re-compacting an already-folded M0 is an idempotent no-op: still one summary at the head, no coverage-miss", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const coverage = addressKey({ by: "tool", toolCallId: "tc_old" });
    await store.put(summaryKey(coverage), {
      kind: "summary",
      content: "folded older history",
      coverage,
      prevKey: null,
      seq: 0,
      reducedTokens: 20,
    });
    const raw: AppMessage[] = [
      userAppMsg("u1", "old"),
      toolAppMsg("a1", "tc_old", 40_000),
      userAppMsg("u2", "recent"),
    ];

    // Turn's preflight folds → M0. The coverage anchor (tc_old) is now folded AWAY; the head is the
    // materialized "## Task Context" block. Re-entry can no longer find coverage by id — it must
    // recognize the head as already-applied. This is the exact path the redesign replaces.
    const m0 = await runPreflight(raw, mkCtx(store));

    const { warnings } = captureWarnings();
    const reentry = await compact(toPartMessages(m0), mkCtx(store), () => {});
    const serialized = JSON.stringify(reentry.modelMessages);

    expect(warnings).not.toContain(COVERAGE_MISS); // recognized as already-applied → no spurious miss
    const headerCount = serialized.split("## Task Context").length - 1;
    expect(headerCount).toBe(1); // not double-folded
    expect(serialized).not.toContain("x".repeat(1000)); // stays bounded
  });

  it("re-entry recognizes an already-applied summary even when the content has round-trip-jittery whitespace", async () => {
    const store = createSnapshotStore({ taskId: "t1" });
    const coverage = addressKey({ by: "tool", toolCallId: "tc_old" });
    // Multi-line content with a trailing newline — the kind of whitespace a UI↔Model round-trip can trim.
    // `isSummaryAlreadyApplied` must survive it (the rest of the address system canonicalizes; this site
    // must too), otherwise re-entry spuriously coverage-misses and the folded prefix bloats back.
    await store.put(summaryKey(coverage), {
      kind: "summary",
      content: "first synthesized line\nsecond synthesized line\n",
      coverage,
      prevKey: null,
      seq: 0,
      reducedTokens: 20,
    });
    const raw: AppMessage[] = [
      userAppMsg("u1", "old"),
      toolAppMsg("a1", "tc_old", 40_000),
      userAppMsg("u2", "recent"),
    ];

    const m0 = await runPreflight(raw, mkCtx(store));
    const { warnings } = captureWarnings();
    const reentry = await compact(toPartMessages(m0), mkCtx(store), () => {});
    const serialized = JSON.stringify(reentry.modelMessages);

    expect(warnings).not.toContain(COVERAGE_MISS); // canonicalized recognition → no spurious miss on whitespace jitter
    expect(serialized.split("## Task Context").length - 1).toBe(1); // still exactly one summary, not re-folded
  });
});
