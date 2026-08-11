/**
 * cron-preset (in @aibuddy/common) — bidirectional preset ↔ cron conversion.
 */

import { describe, expect, it } from "vitest";

import { cronToPreset, isValidIntervalMinutes, presetToCron, type CronPresetData } from "@aibuddy/common";

describe("presetToCron", () => {
  it("hourly with default minute=0", () => {
    expect(presetToCron("hourly", {})).toBe("0 * * * *");
  });

  it("hourly with explicit minute", () => {
    expect(presetToCron("hourly", { minute: 17 })).toBe("17 * * * *");
  });

  it("daily default 09:00", () => {
    expect(presetToCron("daily", {})).toBe("0 9 * * *");
  });

  it("daily 23:45", () => {
    expect(presetToCron("daily", { time: "23:45" })).toBe("45 23 * * *");
  });

  it("weekly Monday 09:00 (default)", () => {
    expect(presetToCron("weekly", {})).toBe("0 9 * * 1");
  });

  it("weekly Sunday 18:30", () => {
    expect(presetToCron("weekly", { dayOfWeek: 0, time: "18:30" })).toBe("30 18 * * 0");
  });

  it("monthly day 1 default 09:00", () => {
    expect(presetToCron("monthly", {})).toBe("0 9 1 * *");
  });

  it("monthly day 28 at 06:15", () => {
    expect(presetToCron("monthly", { dayOfMonth: 28, time: "06:15" })).toBe("15 6 28 * *");
  });

  it("interval default 30 minutes", () => {
    expect(presetToCron("interval", {})).toBe("*/30 * * * *");
  });

  it("interval 5 minutes", () => {
    expect(presetToCron("interval", { intervalMinutes: 5 })).toBe("*/5 * * * *");
  });

  it("interval rejects non-divisor", () => {
    expect(() => presetToCron("interval", { intervalMinutes: 7 })).toThrow();
    expect(() => presetToCron("interval", { intervalMinutes: 45 })).toThrow();
  });

  it("custom throws — caller must supply cronExpr directly", () => {
    expect(() => presetToCron("custom", {})).toThrow();
  });

  it("daily rejects out-of-range time (HH > 23, MM > 59)", () => {
    // Strict HH:MM 2-digit format is enforced at the Zod schema layer; presetToCron
    // is more lenient — it accepts "9:00" but rejects out-of-range values.
    expect(() => presetToCron("daily", { time: "24:00" })).toThrow();
    expect(() => presetToCron("daily", { time: "12:60" })).toThrow();
  });
});

describe("cronToPreset — round-trip with presetToCron", () => {
  function roundTrip(preset: Parameters<typeof presetToCron>[0], data: CronPresetData) {
    const expr = presetToCron(preset, data);
    return cronToPreset(expr);
  }

  it("hourly", () => {
    expect(roundTrip("hourly", { minute: 23 })).toEqual({ preset: "hourly", data: { minute: 23 } });
  });

  it("daily", () => {
    expect(roundTrip("daily", { time: "07:30" })).toEqual({ preset: "daily", data: { time: "07:30" } });
  });

  it("weekly", () => {
    expect(roundTrip("weekly", { dayOfWeek: 3, time: "10:00" })).toEqual({
      preset: "weekly",
      data: { time: "10:00", dayOfWeek: 3 },
    });
  });

  it("monthly", () => {
    expect(roundTrip("monthly", { dayOfMonth: 15, time: "12:00" })).toEqual({
      preset: "monthly",
      data: { time: "12:00", dayOfMonth: 15 },
    });
  });

  it("interval", () => {
    expect(roundTrip("interval", { intervalMinutes: 15 })).toEqual({
      preset: "interval",
      data: { intervalMinutes: 15 },
    });
  });
});

describe("cronToPreset — direct expressions", () => {
  it("falls back to custom for non-5-field input", () => {
    expect(cronToPreset("not a cron").preset).toBe("custom");
    expect(cronToPreset("0 9 * *").preset).toBe("custom"); // 4 fields
    expect(cronToPreset("0 9 * * * *").preset).toBe("custom"); // 6 fields
  });

  it("falls back to custom for unsupported step (e.g. */7 doesn't divide 60)", () => {
    expect(cronToPreset("*/7 * * * *").preset).toBe("custom");
  });

  it("falls back to custom for ranges / lists not supported by presets", () => {
    expect(cronToPreset("0 9-17 * * *").preset).toBe("custom");
    expect(cronToPreset("0 9 * * 1,3,5").preset).toBe("custom");
  });
});

describe("isValidIntervalMinutes", () => {
  it("accepts divisors of 60", () => {
    for (const n of [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30]) {
      expect(isValidIntervalMinutes(n)).toBe(true);
    }
  });

  it("rejects non-divisors", () => {
    for (const n of [0, 7, 8, 9, 11, 25, 45, 60, 90]) {
      expect(isValidIntervalMinutes(n)).toBe(false);
    }
  });
});
