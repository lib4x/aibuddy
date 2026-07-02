/**
 * Layer-1 shell output cap — bound the model-context copy of stdout/stderr at execution time
 * (head + tail window, drop the middle). Pure over the result string.
 */

import { describe, expect, it } from "vitest";

import { capShellOutput, SHELL_MAX_OUTPUT_CHARS } from "../shell.tool";

describe("capShellOutput", () => {
  it("passes small output through untouched", () => {
    const out = "line1\nline2\nexit 0";
    expect(capShellOutput(out)).toBe(out);
  });

  it("passes output exactly at the cap through untouched", () => {
    const out = "x".repeat(SHELL_MAX_OUTPUT_CHARS);
    expect(capShellOutput(out)).toBe(out);
  });

  it("truncates the middle of oversized output, keeping head + tail + a recovery marker", () => {
    const head = "H".repeat(50_000);
    const tail = "T".repeat(50_000);
    const capped = capShellOutput(head + tail);
    expect(capped.length).toBeLessThan(SHELL_MAX_OUTPUT_CHARS + 200); // ~cap + marker
    expect(capped.startsWith("H")).toBe(true); // head kept
    expect(capped.endsWith("T")).toBe(true); // tail kept (errors / exit summary live here)
    expect(capped).toContain("truncated to save context");
    expect(capped).toContain("re-run narrower");
  });

  it("reports the dropped char count", () => {
    const total = SHELL_MAX_OUTPUT_CHARS * 3;
    const capped = capShellOutput("a".repeat(total));
    const dropped = total - SHELL_MAX_OUTPUT_CHARS;
    expect(capped).toContain(`${dropped} chars truncated`);
  });
});
