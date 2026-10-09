/** Display formatters shared by the evaluation overview and its drill-down drawer. */

const MINUS = "−";

export const signOf = (d: number): string => (d > 0 ? "+" : d < 0 ? MINUS : "±");

export const formatPct = (v: number): string => `${v.toFixed(1)}%`;
export const formatUsd = (v: number): string => `$${v < 0.1 ? v.toFixed(3) : v.toFixed(2)}`;
export const formatDuration = (ms: number): string =>
  ms >= 60_000 ? `${(ms / 60_000).toFixed(1)}min` : `${(ms / 1000).toFixed(1)}s`;
export const formatCount = (v: number): string => v.toLocaleString();
export const orDash = (v: number | null, format: (v: number) => string): string => (v == null ? "—" : format(v));

/**
 * Wilson score interval (95%) for `successes / n`, in percent. Honest at small n — where the
 * plain ratio swings by several points per task — and never leaves [0, 100].
 */
export function wilsonInterval(successes: number, n: number): [number, number] | null {
  if (n <= 0) return null;
  const z = 1.96;
  const p = successes / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return [Math.max(0, center - half) * 100, Math.min(1, center + half) * 100];
}
