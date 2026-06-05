/**
 * formatDecisionContext unit tests.
 *
 * Invariants:
 *   1. Empty input → empty output (caller skips the whole section).
 *   2. Section order is fixed: Goal → State → Knowledge → Approaches → Resources.
 *   3. Every entry mention includes its `view_turn(assistantId)` anchor.
 *   4. approach_failure block carries "do NOT retry" framing.
 *   5. resource_touched block carries "do NOT re-read / re-grep" framing.
 *   6. Latest goal_update wins; earlier ones don't render even when not superseded.
 */

import { describe, expect, it } from "vitest";

import type { CompactionEntry, EntryType } from "@zapvol/common";

import { formatDecisionContext } from "../format-context";

// ---------------------------------------------------------------------------
// Fixture builder
// ---------------------------------------------------------------------------

function makeEntry<T extends EntryType>(
  entryType: T,
  content: object,
  opts: { assistantId?: string; id?: number } = {},
): CompactionEntry {
  return {
    id: opts.id ?? 1,
    taskId: "t1",
    entryType,
    content: content as never,
    confidence: "high",
    assistantId: opts.assistantId ?? "a1",
    addedAt: new Date(),
    supersededByEntryId: null,
    supersededAt: null,
    supersededReason: null,
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("formatDecisionContext", () => {
  it("empty input → empty string", () => {
    expect(formatDecisionContext([])).toBe("");
  });

  it("single fact → Knowledge section only", () => {
    const out = formatDecisionContext([
      makeEntry("fact", { statement: "Auth lives in /src/auth.ts" }, { assistantId: "a1" }),
    ]);
    expect(out).toContain("## Decision Context");
    expect(out).toContain("### Knowledge");
    expect(out).toContain("Fact: Auth lives in /src/auth.ts");
    expect(out).toContain("view_turn(a1)");
    expect(out).not.toContain("### Goal");
    expect(out).not.toContain("### Resources Already Examined");
  });

  it("section order is fixed: Goal → State → Knowledge → Approaches → Resources", () => {
    const out = formatDecisionContext([
      makeEntry("resource_touched", {
        resourceType: "file",
        identifier: "/x.ts",
        lastReadTurn: "a1",
        toolCallIds: ["tc1"],
      }),
      makeEntry("fact", { statement: "x" }),
      makeEntry("goal_update", { goal: "build feature Y", status: "active" }),
      makeEntry("approach_success", { did: "wrote tests", outcome: "all pass", filesAffected: [] }),
      makeEntry("state_change", { what: "tests", to: "passing" }),
    ]);

    const idxGoal = out.indexOf("### Goal");
    const idxState = out.indexOf("### Current State");
    const idxKnowledge = out.indexOf("### Knowledge");
    const idxApproaches = out.indexOf("### Approaches");
    const idxResources = out.indexOf("### Resources Already Examined");

    expect(idxGoal).toBeGreaterThan(-1);
    expect(idxState).toBeGreaterThan(idxGoal);
    expect(idxKnowledge).toBeGreaterThan(idxState);
    expect(idxApproaches).toBeGreaterThan(idxKnowledge);
    expect(idxResources).toBeGreaterThan(idxApproaches);
  });

  it("latest goal_update wins (only last one rendered)", () => {
    const out = formatDecisionContext([
      makeEntry("goal_update", { goal: "old goal", status: "active" }, { id: 1, assistantId: "a1" }),
      makeEntry("goal_update", { goal: "new goal", status: "active" }, { id: 5, assistantId: "a5" }),
    ]);
    expect(out).toContain("new goal");
    expect(out).not.toContain("old goal");
  });

  it("goal status badge: active / achieved / abandoned", () => {
    const active = formatDecisionContext([makeEntry("goal_update", { goal: "g", status: "active" })]);
    const done = formatDecisionContext([makeEntry("goal_update", { goal: "g", status: "achieved" })]);
    const abandoned = formatDecisionContext([makeEntry("goal_update", { goal: "g", status: "abandoned" })]);
    expect(active).toContain("[active]");
    expect(done).toContain("[done]");
    expect(abandoned).toContain("[abandoned]");
  });

  it("approach_failure emits 'Do NOT retry' framing", () => {
    const out = formatDecisionContext([
      makeEntry("approach_failure", {
        tried: "middleware approach",
        failureReason: "CORS preflight blocked",
        evidence: { toolCallIds: ["tc1"] },
      }),
    ]);
    expect(out).toContain("Do NOT retry");
    expect(out).toContain("tried middleware approach");
    expect(out).toContain("failed because CORS preflight blocked");
  });

  it("resource_touched emits 'Do NOT re-read' framing + anchor", () => {
    const out = formatDecisionContext([
      makeEntry("resource_touched", {
        resourceType: "file",
        identifier: "/src/auth.ts",
        lastReadTurn: "a3",
        toolCallIds: ["tc1"],
      }),
    ]);
    expect(out).toContain("Do NOT re-read");
    expect(out).toContain("file:/src/auth.ts");
    expect(out).toContain("last turn a3");
  });

  it("constraint includes source tag", () => {
    const out = formatDecisionContext([
      makeEntry("constraint", { statement: "rate limit 100/min", source: "user" }),
    ]);
    expect(out).toContain("Constraint [user]");
    expect(out).toContain("rate limit 100/min");
  });

  it("approach_success with filesAffected lists files inline", () => {
    const out = formatDecisionContext([
      makeEntry("approach_success", {
        did: "implemented limiter",
        outcome: "tests green",
        filesAffected: ["/src/limiter.ts", "/src/limiter.test.ts"],
      }),
    ]);
    expect(out).toContain("implemented limiter");
    expect(out).toContain("tests green");
    expect(out).toContain("/src/limiter.ts, /src/limiter.test.ts");
  });

  it("every section includes view_turn anchors for traceability", () => {
    const out = formatDecisionContext([
      makeEntry("goal_update", { goal: "g", status: "active" }, { assistantId: "g_anchor" }),
      makeEntry("state_change", { what: "x", to: "y" }, { assistantId: "s_anchor" }),
      makeEntry("fact", { statement: "f" }, { assistantId: "f_anchor" }),
      makeEntry("approach_success", { did: "d", outcome: "o", filesAffected: [] }, { assistantId: "as_anchor" }),
      makeEntry(
        "approach_failure",
        { tried: "t", failureReason: "r", evidence: { toolCallIds: [] } },
        { assistantId: "af_anchor" },
      ),
      makeEntry(
        "resource_touched",
        { resourceType: "file", identifier: "/x", lastReadTurn: "rt", toolCallIds: ["tc"] },
        { assistantId: "rt_anchor" },
      ),
    ]);

    expect(out).toContain("view_turn(g_anchor)");
    expect(out).toContain("view_turn(s_anchor)");
    expect(out).toContain("view_turn(f_anchor)");
    expect(out).toContain("view_turn(as_anchor)");
    expect(out).toContain("view_turn(af_anchor)");
    expect(out).toContain("view_turn(rt_anchor)");
  });
});
