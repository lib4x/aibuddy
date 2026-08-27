/** Résumé period parsing — shared by the talent-pool card and the résumé detail timeline. */

/** Best-effort "YYYY.MM - YYYY.MM" / "… - 至今" → total months of tenure; null if unparseable. */
export function periodMonths(period: string): number | null {
  const m = period.match(/(\d{4})\.(\d{1,2})\s*[-–—~]\s*(?:(\d{4})\.(\d{1,2})|至今|now|present)/i);
  if (!m) return null;
  const startY = Number(m[1]);
  const startM = Number(m[2]);
  let endY: number;
  let endM: number;
  if (m[3]) {
    endY = Number(m[3]);
    endM = Number(m[4]);
  } else {
    const now = new Date();
    endY = now.getFullYear();
    endM = now.getMonth() + 1;
  }
  const months = (endY - startY) * 12 + (endM - startM);
  return months > 0 ? months : null;
}

/** Localized tenure label, e.g. "1年4个月" / "1y 4m" (workbench `talents.dur.*` keys). Empty when unparseable. */
export function durationLabel(period: string, t: (k: string, o?: Record<string, unknown>) => string): string {
  const total = periodMonths(period);
  if (total === null) return "";
  const years = Math.floor(total / 12);
  const months = total % 12;
  if (years && months) return t("talents.dur.ym", { y: years, m: months });
  if (years) return t("talents.dur.y", { y: years });
  return t("talents.dur.m", { m: months });
}
