import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useUsageSummary } from "@/hooks/queries/use-credit";

/** One cell of the divided stats strip. */
function StatCell({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex-1 px-4 py-3 text-center">
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      <p className="text-muted-foreground mt-0.5 text-xs">{label}</p>
    </div>
  );
}

/** Five divided headline metrics (tokens, active days, streaks) from real usage. */
export function ProfileStats() {
  const { t, i18n } = useTranslation("settings");
  const { data } = useUsageSummary();

  const numberFmt = useMemo(
    () => new Intl.NumberFormat(i18n.language, { notation: "compact", maximumFractionDigits: 1 }),
    [i18n.language],
  );

  const activeDays = data?.daily.filter((d) => d.tokens > 0).length ?? 0;

  const stats = [
    { label: t("profile.stats.tokensTotal", "Total tokens"), value: numberFmt.format(data?.totalTokens ?? 0) },
    { label: t("profile.stats.tokensPeak", "Peak tokens"), value: numberFmt.format(data?.peakDayTokens ?? 0) },
    { label: t("profile.stats.activeDays", "Active days"), value: t("profile.dayCount", { count: activeDays }) },
    {
      label: t("profile.stats.currentStreak", "Current streak"),
      value: t("profile.dayCount", { count: data?.currentStreak ?? 0 }),
    },
    {
      label: t("profile.stats.longestStreak", "Longest streak"),
      value: t("profile.dayCount", { count: data?.longestStreak ?? 0 }),
    },
  ];

  return (
    <div className="card flex flex-col divide-y rounded-xl sm:flex-row sm:divide-x sm:divide-y-0">
      {stats.map((s) => (
        <StatCell key={s.label} value={s.value} label={s.label} />
      ))}
    </div>
  );
}
