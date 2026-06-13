/**
 * renderRollingSummary unit tests (V6).
 *
 * Invariants:
 *   1. Empty payload (no summary, no touched) → empty string.
 *   2. Summary narrative renders under `## Task Context`.
 *   3. Touched resources render under `### Resources Already Examined` with a
 *      `view_turn(assistantId)` recovery anchor + "do NOT re-read" framing.
 *   4. Summary precedes the resources section.
 */

import { describe, expect, it } from "vitest";

import type { RollingSummaryPayload, TouchedResource } from "@zapvol/common";

import { renderRollingSummary } from "../format-context";

function touched(kind: TouchedResource["kind"], identifier: string, assistantId: string): TouchedResource {
  return { kind, identifier, toolCallIds: ["tc1"], assistantId };
}

function payload(over: Partial<RollingSummaryPayload> = {}): RollingSummaryPayload {
  return { summary: "", touched: [], ...over };
}

describe("renderRollingSummary", () => {
  it("empty payload → empty string", () => {
    expect(renderRollingSummary(payload())).toBe("");
  });

  it("summary only → ## Task Context + the narrative, no Resources section", () => {
    const out = renderRollingSummary(payload({ summary: "1. Intent: build the limiter\n2. Files: /src/limiter.ts" }));
    expect(out).toContain("## Task Context");
    expect(out).toContain("build the limiter");
    expect(out).toContain("/src/limiter.ts");
    expect(out).not.toContain("### Resources Already Examined");
  });

  it("touched only → Resources section with view_turn anchor + do-NOT-re-read framing", () => {
    const out = renderRollingSummary(
      payload({ touched: [touched("file", "/src/auth.ts", "a3"), touched("grep", "authToken", "a5")] }),
    );
    expect(out).toContain("## Task Context");
    expect(out).toContain("### Resources Already Examined");
    expect(out).toContain("Do NOT re-read");
    expect(out).toContain("file:/src/auth.ts (view_turn(a3))");
    expect(out).toContain("grep:authToken (view_turn(a5))");
  });

  it("both → summary precedes Resources Already Examined", () => {
    const out = renderRollingSummary(
      payload({ summary: "the narrative digest", touched: [touched("file", "/x.ts", "a1")] }),
    );
    const idxSummary = out.indexOf("the narrative digest");
    const idxResources = out.indexOf("### Resources Already Examined");
    expect(idxSummary).toBeGreaterThan(-1);
    expect(idxResources).toBeGreaterThan(idxSummary);
  });

  it("blank summary string is treated as absent (no bare header echo)", () => {
    // Only whitespace summary + no touched → empty (header not emitted alone).
    expect(renderRollingSummary(payload({ summary: "   " }))).toBe("");
  });
});
