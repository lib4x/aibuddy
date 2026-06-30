/**
 * renderRollingSummary unit tests.
 *
 * Invariants:
 *   1. Empty / blank summary → empty string (no bare header echo).
 *   2. Summary narrative renders under `## Task Context`.
 *
 * (Rolling carries its facts — decisions / ruled-out / examined resources — inside the
 * narrative itself; there is no separate structured block to render.)
 */

import { describe, expect, it } from "vitest";

import type { RollingSummaryPayload } from "@zapvol/common";

import { renderRollingSummary } from "../format-context";

function payload(over: Partial<RollingSummaryPayload> = {}): RollingSummaryPayload {
  return { summary: "", ...over };
}

describe("renderRollingSummary", () => {
  it("empty payload → empty string", () => {
    expect(renderRollingSummary(payload())).toBe("");
  });

  it("blank summary string is treated as absent (no bare header echo)", () => {
    expect(renderRollingSummary(payload({ summary: "   " }))).toBe("");
  });

  it("summary renders under ## Task Context", () => {
    const out = renderRollingSummary(payload({ summary: "1. Intent: build the limiter\n2. Files: /src/limiter.ts" }));
    expect(out).toContain("## Task Context");
    expect(out).toContain("build the limiter");
    expect(out).toContain("/src/limiter.ts");
  });
});
