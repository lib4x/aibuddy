import assert from "node:assert/strict";
import { test } from "node:test";

import { computeAdminDayWindow } from "../lib/admin-day-window";

test("daily run window includes today and begins at UTC midnight across month boundaries", () => {
  const { days, since, until } = computeAdminDayWindow(7, new Date("2026-03-01T15:30:00Z"));
  assert.equal(days, 7);
  assert.equal(since.toISOString(), "2026-02-23T00:00:00.000Z");
  assert.equal(until.toISOString(), "2026-03-02T00:00:00.000Z");
  assert.equal((until.getTime() - since.getTime()) / 86_400_000, 7);
});

test("one-day and clamped windows retain today's bucket at midnight", () => {
  const now = new Date("2026-10-30T00:00:00Z");
  assert.equal(computeAdminDayWindow(1, now).since.toISOString(), "2026-10-30T00:00:00.000Z");
  assert.equal(computeAdminDayWindow(0, now).days, 1);
  assert.equal(computeAdminDayWindow(100, now).days, 90);
});
