/**
 * Date bound helpers for kanban date fields.
 *
 * A date field's `minDate` / `maxDate` is stored in the template / board
 * schema as a string. Two forms are accepted:
 *   - The literal `"today"` — resolved to the current moment at evaluation time
 *   - Any ISO 8601 datetime / date string — `"2026-12-31"`, `"2026-05-08T00:00:00Z"`
 *
 * "today" is the most useful generic value for HR / CRM contexts (last_call
 * can't be in the future; next-followup can't be in the past). Absolute ISO
 * strings cover quarter / sprint windows.
 */

/**
 * Resolve a bound expression to a `Date`. Returns `undefined` for unset /
 * malformed input — callers should treat undefined as "no constraint".
 */
export function resolveDateBound(bound: string | undefined): Date | undefined {
  if (!bound) return undefined;
  if (bound === "today") return new Date();
  const d = new Date(bound);
  return isNaN(d.getTime()) ? undefined : d;
}

/** Strip the time-of-day. Used when comparing constraints at calendar-day granularity. */
export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
