import type { AdminTaskUsageOverview } from "@aibuddy/common";

import { computeAdminDayWindow } from "@/lib/admin-day-window";
import type { AdminTaskUsageRepository } from "@/repositories/admin-task-usage-repository";

export interface AdminTaskUsageService {
  getOverview(days: number): Promise<AdminTaskUsageOverview>;
}

export function createAdminTaskUsageService(repo: AdminTaskUsageRepository): AdminTaskUsageService {
  return {
    async getOverview(daysBack) {
      const { days, since, until } = computeAdminDayWindow(daysBack);
      const [daily, byModel] = await Promise.all([repo.getDailyUsage(since, until), repo.getModelUsage(since, until)]);
      const byDay = new Map(daily.map((row) => [row.day, row]));
      return {
        days,
        byModel,
        byDay: Array.from({ length: days }, (_, index) => {
          const day = new Date(since.getTime() + index * 86_400_000).toISOString().slice(0, 10);
          return byDay.get(day) ?? { day, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
        }),
      };
    },
  };
}
