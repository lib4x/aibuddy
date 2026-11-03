/** UTC calendar days, including today, matching the daily chart buckets. */
export function computeAdminDayWindow(daysBack: number, now = new Date()) {
  const days = Math.max(1, Math.min(Math.trunc(daysBack), 90));
  const until = new Date(now);
  until.setUTCHours(0, 0, 0, 0);
  until.setUTCDate(until.getUTCDate() + 1);
  const since = new Date(until.getTime() - days * 86_400_000);
  return { days, since, until };
}
