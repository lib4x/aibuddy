/**
 * cron-parser v5 wrapper — compute next run time + validate expression with timezone.
 */

import { CronExpressionParser } from "cron-parser";

export function computeNextRun(cronExpr: string, timezone: string, from: Date = new Date()): Date {
  const interval = CronExpressionParser.parse(cronExpr, { currentDate: from, tz: timezone });
  return interval.next().toDate();
}

export function previewNextRuns(cronExpr: string, timezone: string, count: number, from: Date = new Date()): Date[] {
  const interval = CronExpressionParser.parse(cronExpr, { currentDate: from, tz: timezone });
  const out: Date[] = [];
  for (let i = 0; i < count; i++) out.push(interval.next().toDate());
  return out;
}

export function validateCron(cronExpr: string, timezone: string): { valid: true } | { valid: false; error: string } {
  // cron-parser silently accepts unknown timezones (treats them as UTC), so
  // pre-validate the tz via Intl which throws on garbage like "Mars/Olympus".
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
  } catch {
    return { valid: false, error: `Unknown timezone: ${timezone}` };
  }
  try {
    CronExpressionParser.parse(cronExpr, { tz: timezone });
    return { valid: true };
  } catch (e) {
    return { valid: false, error: e instanceof Error ? e.message : String(e) };
  }
}
