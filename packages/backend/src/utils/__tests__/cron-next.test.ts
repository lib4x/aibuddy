/**
 * cron-next — cron-parser v5 wrapper. Critical to verify timezone correctness
 * because the fire handler relies on these for nextRunAt computation.
 */

import { describe, expect, it } from "vitest";

import { computeNextRun, previewNextRuns, validateCron } from "../cron-next";

describe("validateCron", () => {
  it("accepts standard 5-field expressions", () => {
    expect(validateCron("0 9 * * *", "UTC").valid).toBe(true);
    expect(validateCron("*/5 * * * *", "UTC").valid).toBe(true);
    expect(validateCron("0 9 * * 1-5", "UTC").valid).toBe(true);
  });

  it("rejects malformed expressions", () => {
    // cron-parser is lenient about field count (some 4-field forms autofill to 5),
    // so we test only what's clearly bad: out-of-range values and non-cron text.
    expect(validateCron("not a cron", "UTC").valid).toBe(false);
    expect(validateCron("60 * * * *", "UTC").valid).toBe(false);
    expect(validateCron("* * * * 9", "UTC").valid).toBe(false); // weekday > 7
  });

  it("rejects unknown timezones", () => {
    expect(validateCron("0 9 * * *", "Mars/Olympus").valid).toBe(false);
  });
});

describe("computeNextRun — timezone correctness", () => {
  it("UTC daily at 09:00 — picks next 09:00 UTC", () => {
    const from = new Date("2025-06-15T08:00:00Z");
    const next = computeNextRun("0 9 * * *", "UTC", from);
    expect(next.toISOString()).toBe("2025-06-15T09:00:00.000Z");
  });

  it("Asia/Shanghai daily at 09:00 — converts to 01:00 UTC", () => {
    const from = new Date("2025-06-15T00:00:00Z");
    const next = computeNextRun("0 9 * * *", "Asia/Shanghai", from);
    // 09:00 CST (UTC+8) = 01:00 UTC
    expect(next.toISOString()).toBe("2025-06-15T01:00:00.000Z");
  });

  it("if already past today's run, returns tomorrow's", () => {
    const from = new Date("2025-06-15T10:00:00Z"); // past 09:00 UTC
    const next = computeNextRun("0 9 * * *", "UTC", from);
    expect(next.toISOString()).toBe("2025-06-16T09:00:00.000Z");
  });

  it("interval pattern */15 produces next quarter-hour", () => {
    const from = new Date("2025-06-15T10:07:30Z");
    const next = computeNextRun("*/15 * * * *", "UTC", from);
    expect(next.toISOString()).toBe("2025-06-15T10:15:00.000Z");
  });

  it("DST stability — next run is always 09:00 in target timezone", () => {
    // Across DST transitions, the cron schedule should land at 09:00 LOCAL
    // regardless of what UTC offset that translates to. We verify by formatting
    // back into the target tz, which is what the user actually cares about.
    const formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

    // Before spring-forward 2025-03-09 (DST starts at 02:00 EST)
    const beforeDst = new Date("2025-03-08T14:30:00Z");
    expect(formatter.format(computeNextRun("0 9 * * *", "America/New_York", beforeDst))).toMatch(/09:00/);

    // After fall-back 2025-11-02 (DST ends at 02:00 EDT)
    const beforeFallBack = new Date("2025-11-02T14:30:00Z");
    expect(formatter.format(computeNextRun("0 9 * * *", "America/New_York", beforeFallBack))).toMatch(/09:00/);
  });
});

describe("previewNextRuns", () => {
  it("returns N consecutive future runs", () => {
    const from = new Date("2025-06-15T08:00:00Z");
    const runs = previewNextRuns("0 9 * * *", "UTC", 3, from);
    expect(runs).toHaveLength(3);
    expect(runs.map((d) => d.toISOString())).toEqual([
      "2025-06-15T09:00:00.000Z",
      "2025-06-16T09:00:00.000Z",
      "2025-06-17T09:00:00.000Z",
    ]);
  });

  it("count=0 returns empty array", () => {
    expect(previewNextRuns("0 9 * * *", "UTC", 0)).toEqual([]);
  });
});
