import type { AdminScheduleRunsByDay } from "@aibuddy/web-admin/contracts/admin.contract";

/** Skips are not attempted executions; a day with no attempts has no success rate. */
export function computeScheduleHealth(days: AdminScheduleRunsByDay[]) {
  const totals = days.reduce(
    (sum, day) => ({
      success: sum.success + day.success,
      failed: sum.failed + day.failed,
      skippedQuota: sum.skippedQuota + day.skipped_quota,
      skippedDisabled: sum.skippedDisabled + day.skipped_disabled,
    }),
    { success: 0, failed: 0, skippedQuota: 0, skippedDisabled: 0 },
  );
  const attempts = totals.success + totals.failed;
  return { ...totals, successRate: attempts ? (totals.success / attempts) * 100 : null };
}
