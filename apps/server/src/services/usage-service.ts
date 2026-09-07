import type { UsageSummary } from "@aibuddy/common";

import type { ModelUsageRepository } from "@/repositories/model-usage-repository";

// 53 weeks — fills the profile heatmap grid (53 columns × 7 rows) exactly.
const DEFAULT_DAYS = 371;
const DAY_MS = 86_400_000;

export interface UsageService {
  /** Token-activity summary for the profile views (heatmap + stats). */
  getSummary(userId: string, opts?: { days?: number; tz?: string }): Promise<UsageSummary>;
}

/** `YYYY-MM-DD` for `d` in `tz` (en-CA formats as ISO date). */
function ymdInTz(d: Date, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    d,
  );
}

export function createUsageService(repo: ModelUsageRepository): UsageService {
  return {
    async getSummary(userId, opts): Promise<UsageSummary> {
      const days = opts?.days ?? DEFAULT_DAYS;
      const tz = opts?.tz || "UTC";
      const now = Date.now();
      const since = new Date(now - (days - 1) * DAY_MS);

      const rows = await repo.dailyTokens(userId, since, tz);
      const byDay = new Map(rows.map((r) => [r.day, r.tokens]));

      // Full ascending window with gaps filled — the heatmap needs one cell per day.
      const daily = Array.from({ length: days }, (_, i) => {
        const date = ymdInTz(new Date(now - (days - 1 - i) * DAY_MS), tz);
        return { date, tokens: byDay.get(date) ?? 0 };
      });

      const totalTokens = daily.reduce((sum, d) => sum + d.tokens, 0);
      const peakDayTokens = daily.reduce((max, d) => Math.max(max, d.tokens), 0);

      let longestStreak = 0;
      let run = 0;
      for (const d of daily) {
        run = d.tokens > 0 ? run + 1 : 0;
        if (run > longestStreak) longestStreak = run;
      }

      // Current streak = trailing run of active days ending today.
      let currentStreak = 0;
      for (let i = daily.length - 1; i >= 0 && daily[i].tokens > 0; i--) currentStreak++;

      return { totalTokens, peakDayTokens, currentStreak, longestStreak, daily };
    },
  };
}
