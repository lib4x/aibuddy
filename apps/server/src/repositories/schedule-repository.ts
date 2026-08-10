import { and, asc, desc, eq, lte, sql } from "drizzle-orm";

import type {
  MarkRunData,
  NewScheduleData,
  ScheduleRepository,
  UpdateRunData,
  UpdateScheduleData,
} from "@aibuddy/backend";

import type { Database } from "@/db";
import { schedule, scheduleRun } from "@/db/schemas";
import { toSchedule } from "@/mappers/schedule-mapper";
import { toScheduleRun } from "@/mappers/schedule-run-mapper";

export function createScheduleRepository(db: Database): ScheduleRepository {
  return {
    async list(userId) {
      const rows = await db.query.schedule.findMany({
        where: eq(schedule.userId, userId),
        orderBy: (s, { desc }) => desc(s.updatedAt),
      });
      return rows.map(toSchedule);
    },

    async get(userId, id) {
      const row = await db.query.schedule.findFirst({
        where: and(eq(schedule.id, id), eq(schedule.userId, userId)),
      });
      return row ? toSchedule(row) : null;
    },

    async findById(id) {
      const row = await db.query.schedule.findFirst({ where: eq(schedule.id, id) });
      return row ? toSchedule(row) : null;
    },

    async findEnabled() {
      const rows = await db.query.schedule.findMany({
        where: eq(schedule.enabled, true),
      });
      return rows.map(toSchedule);
    },

    async findDue(now, limit) {
      const rows = await db.query.schedule.findMany({
        where: and(eq(schedule.enabled, true), lte(schedule.nextRunAt, new Date(now))),
        orderBy: asc(schedule.nextRunAt),
        limit,
      });
      return rows.map(toSchedule);
    },

    async create(data: NewScheduleData) {
      const [row] = await db
        .insert(schedule)
        .values({
          userId: data.userId,
          projectId: data.projectId,
          name: data.name,
          kind: data.kind,
          prompt: data.prompt,
          modelSlug: data.modelSlug,
          modelProvider: data.modelProvider,
          planningMode: data.planningMode,
          parentTaskId: data.parentTaskId,
          runsRemaining: data.runsRemaining,
          cronExpr: data.cronExpr,
          cronPreset: data.cronPreset,
          cronPresetData: data.cronPresetData,
          timezone: data.timezone,
          enabled: data.enabled,
          nextRunAt: new Date(data.nextRunAt),
          failureThreshold: data.failureThreshold,
        })
        .returning();
      return toSchedule(row);
    },

    async update(id, data: UpdateScheduleData) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.name !== undefined) updates.name = data.name;
      if (data.prompt !== undefined) updates.prompt = data.prompt;
      if (data.modelSlug !== undefined) updates.modelSlug = data.modelSlug;
      if (data.modelProvider !== undefined) updates.modelProvider = data.modelProvider;
      if (data.planningMode !== undefined) updates.planningMode = data.planningMode;
      if (data.projectId !== undefined) updates.projectId = data.projectId;
      if (data.parentTaskId !== undefined) updates.parentTaskId = data.parentTaskId;
      if (data.runsRemaining !== undefined) updates.runsRemaining = data.runsRemaining;
      if (data.cronExpr !== undefined) updates.cronExpr = data.cronExpr;
      if (data.cronPreset !== undefined) updates.cronPreset = data.cronPreset;
      if (data.cronPresetData !== undefined) updates.cronPresetData = data.cronPresetData;
      if (data.timezone !== undefined) updates.timezone = data.timezone;
      if (data.enabled !== undefined) updates.enabled = data.enabled;
      if (data.nextRunAt !== undefined) updates.nextRunAt = new Date(data.nextRunAt);
      if (data.failureThreshold !== undefined) updates.failureThreshold = data.failureThreshold;

      const [row] = await db.update(schedule).set(updates).where(eq(schedule.id, id)).returning();
      return toSchedule(row);
    },

    async remove(id) {
      await db.delete(schedule).where(eq(schedule.id, id));
    },

    async markRun(id, data: MarkRunData) {
      const updates: Record<string, unknown> = {
        lastStatus: data.status,
        lastRunAt: new Date(data.ranAt),
        lastTaskId: data.taskId,
        lastError: data.errorMessage,
        nextRunAt: new Date(data.nextRunAt),
        updatedAt: new Date(),
      };
      if (data.failureDelta === "reset") updates.failureCount = 0;
      else if (data.failureDelta === "increment") updates.failureCount = sql`${schedule.failureCount} + 1`;

      // Atomic: update schedule snapshot + append immutable audit row.
      // PG transaction guarantees both happen or neither — important for
      // run-history correctness vs. lastStatus/lastRunAt consistency.
      const runId = await db.transaction(async (tx) => {
        await tx.update(schedule).set(updates).where(eq(schedule.id, id));
        const [inserted] = await tx
          .insert(scheduleRun)
          .values({
            scheduleId: id,
            ranAt: new Date(data.ranAt),
            status: data.status,
            taskId: data.taskId,
            errorMessage: data.errorMessage,
          })
          .returning({ id: scheduleRun.id });
        return inserted.id;
      });
      return { runId };
    },

    async updateRun(runId, data: UpdateRunData) {
      // Snapshot only updated when this run is still the latest — older
      // drains finishing late mustn't clobber a fresh fire's status.
      await db.transaction(async (tx) => {
        const [run] = await tx
          .update(scheduleRun)
          .set({ status: data.status, errorMessage: data.errorMessage })
          .where(eq(scheduleRun.id, runId))
          .returning({ scheduleId: scheduleRun.scheduleId, ranAt: scheduleRun.ranAt });
        if (!run) return;

        const snapUpdates: Record<string, unknown> = {
          updatedAt: new Date(),
        };
        if (data.failureDelta === "reset") snapUpdates.failureCount = 0;
        else if (data.failureDelta === "increment") snapUpdates.failureCount = sql`${schedule.failureCount} + 1`;

        await tx
          .update(schedule)
          .set({
            ...snapUpdates,
            lastStatus: data.status,
            lastError: data.errorMessage,
          })
          .where(and(eq(schedule.id, run.scheduleId), eq(schedule.lastRunAt, run.ranAt)));
      });
    },

    async listRuns(scheduleId, options) {
      const limit = options?.limit ?? 50;
      const offset = options?.offset ?? 0;
      const rows = await db.query.scheduleRun.findMany({
        where: eq(scheduleRun.scheduleId, scheduleId),
        orderBy: desc(scheduleRun.ranAt),
        limit,
        offset,
      });
      return rows.map(toScheduleRun);
    },

    async findRunningRuns() {
      const rows = await db.query.scheduleRun.findMany({
        where: eq(scheduleRun.status, "running"),
      });
      return rows.map(toScheduleRun);
    },

    async countContinuations(parentTaskId, options) {
      const conditions = [eq(schedule.kind, "continuation"), eq(schedule.parentTaskId, parentTaskId)];
      if (options?.sinceMs !== undefined) {
        conditions.push(sql`${schedule.createdAt} > ${new Date(options.sinceMs)}`);
      }
      const rows = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(schedule)
        .where(and(...conditions));
      return rows[0]?.count ?? 0;
    },
  };
}
