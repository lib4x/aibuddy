/** Generic date helpers shared across client + server. */

/** Strip the time-of-day — returns a new Date at 00:00:00.000 of the same calendar day. */
export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
