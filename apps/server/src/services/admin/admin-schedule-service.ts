/**
 * admin-schedule-service — read-mostly admin oversight for the platform-wide
 * schedule table.
 *
 * Capabilities:
 *   - listSchedules(query)        → paginated cross-user view with user + agent join
 *   - getScheduleStats()          → enabled / disabled / failing / stuck / continuation totals
 *   - getRunsByDay(daysBack)      → per-day per-status fire counts (zero-filled, UTC-bucketed)
 *   - forceDisableSchedule(id)    → emergency switch for a runaway/abusive schedule
 *
 * Privacy: prompts are returned in detail responses only, NEVER in list payloads
 * (lists carry name + cron + status metadata only).
 */

import { and, count, desc, eq, gt, gte, ilike, lt, sql } from "drizzle-orm";

import type { CronPreset, ScheduleKind, ScheduleLastStatus } from "@zapvol/common";
import { AppError } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { agent, schedule, scheduleRun, user } from "@/db/schemas";

const log = createLogger("admin-schedule");

const STUCK_THRESHOLD_MS = 60 * 60 * 1000; // 1h

interface AdminSchedulesQuery {
  page: number;
  pageSize: number;
  search?: string;
  enabled?: boolean;
  status?: ScheduleLastStatus;
  kind?: ScheduleKind;
  stuck?: boolean;
}

export interface AdminScheduleListItem {
  id: string;
  name: string;
  kind: ScheduleKind;
  cronExpr: string;
  cronPreset: CronPreset;
  timezone: string;
  enabled: boolean;
  nextRunAt: number;
  lastRunAt: number | null;
  lastStatus: ScheduleLastStatus | null;
  lastError: string | null;
  failureCount: number;
  failureThreshold: number | null;
  runsRemaining: number | null;
  createdAt: number;
  /** Joined user (owner) summary — null if user row was deleted. */
  user: { id: string; email: string; name: string | null } | null;
  /** Joined agent — null if agent row was deleted (cascade should prevent this). */
  agent: { id: string; name: string } | null;
}

export interface AdminScheduleStats {
  total: number;
  enabled: number;
  disabled: number;
  /** failureCount > 0 (currently in failure streak, not yet auto-disabled) */
  failing: number;
  /** enabled && nextRunAt < now − 1h — cron runner health indicator */
  stuck: number;
  /** kind=continuation count — wait_and_resume usage proxy */
  continuation: number;
}

/**
 * Per-day fire counts. `day` is UTC-bucketed YYYY-MM-DD; the array is dense
 * (zero-filled) so chart axes have no gaps.
 */
export interface AdminScheduleRunsByDay {
  day: string;
  success: number;
  failed: number;
  skipped_quota: number;
  skipped_disabled: number;
  total: number;
}

export function createAdminScheduleService(db: Database) {
  return {
    async listSchedules(query: AdminSchedulesQuery): Promise<{
      items: AdminScheduleListItem[];
      total: number;
      page: number;
      pageSize: number;
    }> {
      const { page, pageSize, search, enabled, status, kind, stuck } = query;
      const offset = (page - 1) * pageSize;

      const conds = [];
      if (search) conds.push(ilike(schedule.name, `%${search}%`));
      if (enabled !== undefined) conds.push(eq(schedule.enabled, enabled));
      if (status) conds.push(eq(schedule.lastStatus, status));
      if (kind) conds.push(eq(schedule.kind, kind));
      if (stuck) {
        conds.push(eq(schedule.enabled, true));
        conds.push(lt(schedule.nextRunAt, new Date(Date.now() - STUCK_THRESHOLD_MS)));
      }
      const where = conds.length ? and(...conds) : undefined;

      // List + total are independent — fire in parallel to halve PG round-trips.
      const [rows, [{ total }]] = await Promise.all([
        db
          .select({
            schedule,
            userId: user.id,
            userEmail: user.email,
            userName: user.name,
            agentId: agent.id,
            agentName: agent.name,
          })
          .from(schedule)
          .leftJoin(user, eq(schedule.userId, user.id))
          .leftJoin(agent, eq(schedule.agentId, agent.id))
          .where(where)
          .orderBy(desc(schedule.createdAt))
          .limit(pageSize)
          .offset(offset),
        db
          .select({ total: sql<number>`count(*)::int` })
          .from(schedule)
          .where(where),
      ]);

      return {
        items: rows.map((r) => toAdminScheduleListItem(r)),
        total,
        page,
        pageSize,
      };
    },

    async getScheduleStats(): Promise<AdminScheduleStats> {
      const now = new Date();
      const stuckCutoff = new Date(now.getTime() - STUCK_THRESHOLD_MS);

      // Five independent counts — run in parallel; polled every 30s by the admin
      // dashboard so the round-trip savings compound.
      const [[totalRow], [enabledRow], [failingRow], [stuckRow], [contRow]] = await Promise.all([
        db.select({ c: count() }).from(schedule),
        db.select({ c: count() }).from(schedule).where(eq(schedule.enabled, true)),
        db.select({ c: count() }).from(schedule).where(gt(schedule.failureCount, 0)),
        db
          .select({ c: count() })
          .from(schedule)
          .where(and(eq(schedule.enabled, true), lt(schedule.nextRunAt, stuckCutoff))),
        db.select({ c: count() }).from(schedule).where(eq(schedule.kind, "continuation")),
      ]);

      return {
        total: totalRow.c,
        enabled: enabledRow.c,
        disabled: totalRow.c - enabledRow.c,
        failing: failingRow.c,
        stuck: stuckRow.c,
        continuation: contRow.c,
      };
    },

    async getRunsByDay(daysBack: number): Promise<AdminScheduleRunsByDay[]> {
      const days = Math.max(1, Math.min(daysBack, 90));
      const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

      const dayCol = sql<string>`to_char(${scheduleRun.ranAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`;

      const rows = await db
        .select({
          day: dayCol,
          status: scheduleRun.status,
          cnt: count(),
        })
        .from(scheduleRun)
        .where(gte(scheduleRun.ranAt, since))
        .groupBy(dayCol, scheduleRun.status);

      // Pivot rows → { [day]: { [status]: count } }
      const byDay = new Map<string, Record<string, number>>();
      for (const r of rows) {
        const bucket = byDay.get(r.day) ?? {};
        bucket[r.status] = r.cnt;
        byDay.set(r.day, bucket);
      }

      // Zero-fill: emit exactly `days` rows covering the requested window.
      const result: AdminScheduleRunsByDay[] = [];
      for (let i = 0; i < days; i++) {
        const d = new Date(since.getTime() + i * 24 * 60 * 60 * 1000);
        const dayKey = d.toISOString().slice(0, 10); // YYYY-MM-DD UTC
        const bucket = byDay.get(dayKey) ?? {};
        const success = bucket.success ?? 0;
        const failed = bucket.failed ?? 0;
        const skipped_quota = bucket.skipped_quota ?? 0;
        const skipped_disabled = bucket.skipped_disabled ?? 0;
        result.push({
          day: dayKey,
          success,
          failed,
          skipped_quota,
          skipped_disabled,
          total: success + failed + skipped_quota + skipped_disabled,
        });
      }
      return result;
    },

    async forceDisableSchedule(id: string, reason?: string): Promise<void> {
      const [existing] = await db.select().from(schedule).where(eq(schedule.id, id)).limit(1);
      if (!existing) {
        log.error("admin.schedule.notFound", { scheduleId: id });
        throw AppError.notFound("Schedule not found");
      }
      if (!existing.enabled) {
        // Idempotent — already off.
        log.info("admin.schedule.forceDisable.alreadyDisabled", { scheduleId: id });
        return;
      }
      await db
        .update(schedule)
        .set({
          enabled: false,
          lastError: reason ? `[admin] ${reason}` : "[admin] force-disabled",
          updatedAt: new Date(),
        })
        .where(eq(schedule.id, id));
      log.warn("admin.schedule.forceDisabled", { scheduleId: id, userId: existing.userId, reason });
    },
  };
}

// ============================================================================
// Mapper — admin list row (joins schedule + user + agent)
// ============================================================================

interface JoinedRow {
  schedule: typeof schedule.$inferSelect;
  userId: string | null;
  userEmail: string | null;
  userName: string | null;
  agentId: string | null;
  agentName: string | null;
}

function toAdminScheduleListItem(r: JoinedRow): AdminScheduleListItem {
  const s = r.schedule;
  return {
    id: s.id,
    name: s.name,
    kind: s.kind as ScheduleKind,
    cronExpr: s.cronExpr,
    cronPreset: s.cronPreset as CronPreset,
    timezone: s.timezone,
    enabled: s.enabled,
    nextRunAt: s.nextRunAt.getTime(),
    lastRunAt: s.lastRunAt?.getTime() ?? null,
    lastStatus: (s.lastStatus as ScheduleLastStatus | null) ?? null,
    lastError: s.lastError ?? null,
    failureCount: s.failureCount,
    failureThreshold: s.failureThreshold ?? null,
    runsRemaining: s.runsRemaining ?? null,
    createdAt: s.createdAt.getTime(),
    user: r.userId ? { id: r.userId, email: r.userEmail ?? "", name: r.userName ?? null } : null,
    agent: r.agentId ? { id: r.agentId, name: r.agentName ?? "" } : null,
  };
}
