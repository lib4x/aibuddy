import { afterEach, describe, expect, it } from "vitest";

import { getCompactionContextWindow } from "../context-window";

describe("resolveCompactionContextWindow", () => {
  const original = process.env.COMPACTION_CONTEXT_WINDOW;
  afterEach(() => {
    if (original === undefined) delete process.env.COMPACTION_CONTEXT_WINDOW;
    else process.env.COMPACTION_CONTEXT_WINDOW = original;
  });

  it("returns the configured value when unset", () => {
    delete process.env.COMPACTION_CONTEXT_WINDOW;
    expect(getCompactionContextWindow(200_000)).toBe(200_000);
  });

  it("overrides with a positive numeric env value", () => {
    process.env.COMPACTION_CONTEXT_WINDOW = "40000";
    expect(getCompactionContextWindow(200_000)).toBe(40_000);
  });

  it("ignores non-numeric / non-positive values", () => {
    process.env.COMPACTION_CONTEXT_WINDOW = "abc";
    expect(getCompactionContextWindow(200_000)).toBe(200_000);
    process.env.COMPACTION_CONTEXT_WINDOW = "0";
    expect(getCompactionContextWindow(200_000)).toBe(200_000);
    process.env.COMPACTION_CONTEXT_WINDOW = "-5";
    expect(getCompactionContextWindow(200_000)).toBe(200_000);
  });
});
