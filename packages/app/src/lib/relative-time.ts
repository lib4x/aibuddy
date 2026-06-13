const formatterCache = new Map<string, Intl.RelativeTimeFormat>();

function getFormatter(lang: string): Intl.RelativeTimeFormat {
  let f = formatterCache.get(lang);
  if (!f) {
    f = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
    formatterCache.set(lang, f);
  }
  return f;
}

/**
 * Format `target` ms-since-epoch as a relative phrase from now ("in 14 hours",
 * "tomorrow", "in 3 days" / "5 minutes ago", "yesterday") using
 * `Intl.RelativeTimeFormat`. Picks the largest unit where |delta| stays within
 * natural human bounds. Locale-driven — the phrasing ("5分钟前" / "5 minutes
 * ago") comes from the runtime, so no hardcoded i18n strings are needed.
 */
export function formatRelativeTime(target: number, lang: string): string {
  const diffMs = target - Date.now();
  const rtf = getFormatter(lang);

  const minutes = Math.round(diffMs / 60_000);
  if (Math.abs(minutes) < 60) return rtf.format(minutes, "minute");

  const hours = Math.round(diffMs / 3_600_000);
  if (Math.abs(hours) < 24) return rtf.format(hours, "hour");

  const days = Math.round(diffMs / 86_400_000);
  if (Math.abs(days) < 14) return rtf.format(days, "day");

  const weeks = Math.round(diffMs / (86_400_000 * 7));
  if (Math.abs(weeks) < 5) return rtf.format(weeks, "week");

  const months = Math.round(diffMs / (86_400_000 * 30));
  return rtf.format(months, "month");
}
