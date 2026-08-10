import type { TFunction } from "i18next";

import type { CronPreset, CronPresetData } from "@aibuddy/common";

/**
 * Human-readable phrase for a cron preset + data combination.
 * Returns localized strings like "Every Monday at 9:00 AM" or "每周一上午 9:00".
 *
 * Falls back to `t("cron.summary.invalid")` when required fields are missing
 * or for `custom` mode where we can't infer semantics from raw cron alone.
 */
export function getCronSummary(preset: CronPreset, data: CronPresetData, t: TFunction): string {
  switch (preset) {
    case "hourly": {
      const minute = data.minute ?? 0;
      return t("cron.summary.hourly", { minute });
    }
    case "daily": {
      const time = data.time ?? "09:00";
      return t("cron.summary.daily", { time });
    }
    case "weekly": {
      const day = t(`weekday.${(data.dayOfWeek ?? 1) as 0 | 1 | 2 | 3 | 4 | 5 | 6}`);
      const time = data.time ?? "09:00";
      return t("cron.summary.weekly", { day, time });
    }
    case "monthly": {
      const day = data.dayOfMonth ?? 1;
      const time = data.time ?? "09:00";
      return t("cron.summary.monthly", { day, time });
    }
    case "interval": {
      const n = data.intervalMinutes ?? 30;
      return t("cron.summary.interval", { n });
    }
    case "custom":
      return t("cron.summary.custom");
  }
}
