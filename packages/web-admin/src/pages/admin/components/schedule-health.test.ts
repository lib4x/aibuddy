import assert from "node:assert/strict";
import { test } from "node:test";

import { computeScheduleHealth } from "./schedule-health";

test("success rate aggregates executions rather than averaging daily percentages and excludes skips", () => {
  const result = computeScheduleHealth([
    { day: "2026-10-29", success: 1, failed: 0, skipped_quota: 4, skipped_disabled: 2, total: 7 },
    { day: "2026-10-30", success: 1, failed: 8, skipped_quota: 3, skipped_disabled: 1, total: 13 },
  ]);
  assert.equal(result.successRate, 20);
  assert.equal(result.failed, 8);
  assert.equal(result.skippedQuota, 7);
  assert.equal(result.skippedDisabled, 3);
});

test("empty or skipped-only days have no success rate rather than zero or 100 percent", () => {
  assert.equal(computeScheduleHealth([]).successRate, null);
  assert.equal(
    computeScheduleHealth([
      { day: "2026-10-30", success: 0, failed: 0, skipped_quota: 5, skipped_disabled: 2, total: 7 },
    ]).successRate,
    null,
  );
  assert.equal(
    computeScheduleHealth([
      { day: "2026-10-30", success: 0, failed: 3, skipped_quota: 0, skipped_disabled: 0, total: 3 },
    ]).successRate,
    0,
  );
});
