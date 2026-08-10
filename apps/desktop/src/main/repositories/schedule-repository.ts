import { and, asc, desc, eq, lte, sql } from "drizzle-orm";

import type {
  CronPreset,
  CronPresetData,
  PlanningMode,
  Schedule,
  ScheduleKind,
  ScheduleLastStatus,
  ScheduleRun,
} from "@aibuddy/common";
import type {
  MarkRunData,
  NewScheduleData,
  ScheduleRepository,
  UpdateRunData,
  UpdateScheduleData,
} from "@aibuddy/backend";

import type { DesktopDatabase } from "../db";
import { scheduleRun as scheduleRunTable, schedule as scheduleTable } from "../db/schemas";

function toScheduleRun(row: typeof scheduleRunTable.$inferSelect): ScheduleRun {
  return {
    id: row.id,
    scheduleId: row.scheduleId,
    ranAt: row.ranAt,
    status: row.status as ScheduleLastStatus,
    taskId: row.taskId ?? null,
    errorMessage: row.errorMessage ?? null,
  };
}

type Row = typeof scheduleTable.$inferSelect;

function toSchedule(row: Row): Schedule {
  return {
    id: row.id,
    userId: row.userId,
    projectId: row.projectId ?? null,
    name: row.name,
    kind: row.kind as ScheduleKind,
    prompt: row.prompt,
    modelSlug: row.modelSlug ?? null,
    modelProvider: row.modelProvider ?? null,
    planningMode: (row.planningMode as PlanningMode | null) ?? null,
    parentTaskId: row.parentTaskId ?? null,
    runsRemaining: row.runsRemaining ?? null,
    cronExpr: row.cronExpr,
    cronPreset: row.cronPreset as CronPreset,
    cronPresetData: row.cronPresetData ? (JSON.parse(row.cronPresetData) as CronPresetData) : null,
    timezone: row.timezone,
    enabled: row.enabled === 1,
    nextRunAt: row.nextRunAt,
    lastRunAt: row.lastRunAt ?? null,
    lastStatus: (row.lastStatus as ScheduleLastStatus | null) ?? null,
    lastTaskId: row.lastTaskId ?? null,
    lastError: row.lastError ?? null,
    failureCount: row.failureCount,
    failureThreshold: row.failureThreshold ?? null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function createScheduleRepository(db: DesktopDatabase): ScheduleRepository {
  return {
    async list(userId) {
      return db
        .select()
        .from(scheduleTable)
        .where(eq(scheduleTable.userId, userId))
        .orderBy(asc(scheduleTable.updatedAt))
        .all()
        .map(toSchedule);
    },

    async get(userId, id) {
      const row = db
        .select()
        .from(scheduleTable)
        .where(and(eq(scheduleTable.id, id), eq(scheduleTable.userId, userId)))
        .get();
      return row ? toSchedule(row) : null;
    },

    async findById(id) {
      const row = db.select().from(scheduleTable).where(eq(scheduleTable.id, id)).get();
      return row ? toSchedule(row) : null;
    },

    async findEnabled() {
      return db.select().from(scheduleTable).where(eq(scheduleTable.enabled, 1)).all().map(toSchedule);
    },

    async findDue(now, limit) {
      return db
        .select()
        .from(scheduleTable)
        .where(and(eq(scheduleTable.enabled, 1), lte(scheduleTable.nextRunAt, now)))
        .orderBy(asc(scheduleTable.nextRunAt))
        .limit(limit)
        .all()
        .map(toSchedule);
    },

    async create(data: NewScheduleData) {
      const id = crypto.randomUUID();
      const now = Date.now();
      db.insert(scheduleTable)
        .values({
          id,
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
          cronPresetData: data.cronPresetData ? JSON.stringify(data.cronPresetData) : null,
          timezone: data.timezone,
          enabled: data.enabled ? 1 : 0,
          nextRunAt: data.nextRunAt,
          failureThreshold: data.failureThreshold,
          createdAt: now,
          updatedAt: now,
          failureCount: 0,
        })
        .run();
      return toSchedule(db.select().from(scheduleTable).where(eq(scheduleTable.id, id)).get()!);
    },

    async update(id, data: UpdateScheduleData) {
      const updates: Record<string, unknown> = { updatedAt: Date.now() };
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
      if (data.cronPresetData !== undefined)
        updates.cronPresetData = data.cronPresetData ? JSON.stringify(data.cronPresetData) : null;
      if (data.timezone !== undefined) updates.timezone = data.timezone;
      if (data.enabled !== undefined) updates.enabled = data.enabled ? 1 : 0;
      if (data.nextRunAt !== undefined) updates.nextRunAt = data.nextRunAt;
      if (data.failureThreshold !== undefined) updates.failureThreshold = data.failureThreshold;

      db.update(scheduleTable)
        .set(updates as typeof scheduleTable.$inferInsert)
        .where(eq(scheduleTable.id, id))
        .run();
      return toSchedule(db.select().from(scheduleTable).where(eq(scheduleTable.id, id)).get()!);
    },

    async remove(id) {
      db.delete(scheduleTable).where(eq(scheduleTable.id, id)).run();
    },

    async markRun(id, data: MarkRunData) {
      const updates: Record<string, unknown> = {
        lastStatus: data.status,
        lastRunAt: data.ranAt,
        lastTaskId: data.taskId,
        lastError: data.errorMessage,
        nextRunAt: data.nextRunAt,
        updatedAt: Date.now(),
      };
      if (data.failureDelta === "reset") updates.failureCount = 0;
      else if (data.failureDelta === "increment") updates.failureCount = sql`${scheduleTable.failureCount} + 1`;

      const runId = crypto.randomUUID();
      // SQLite better-sqlite3 is synchronous; drizzle's tx callback runs inline.
      // Both writes happen or neither.
      await db.transaction(async (tx) => {
        tx.update(scheduleTable)
          .set(updates as typeof scheduleTable.$inferInsert)
          .where(eq(scheduleTable.id, id))
          .run();
        tx.insert(scheduleRunTable)
          .values({
            id: runId,
            scheduleId: id,
            ranAt: data.ranAt,
            status: data.status,
            taskId: data.taskId,
            errorMessage: data.errorMessage,
          })
          .run();
      });
      return { runId };
    },

    async updateRun(runId, data: UpdateRunData) {
      await db.transaction(async (tx) => {
        const run = tx
          .select({ scheduleId: scheduleRunTable.scheduleId, ranAt: scheduleRunTable.ranAt })
          .from(scheduleRunTable)
          .where(eq(scheduleRunTable.id, runId))
          .get();
        if (!run) return;

        tx.update(scheduleRunTable)
          .set({ status: data.status, errorMessage: data.errorMessage })
          .where(eq(scheduleRunTable.id, runId))
          .run();

        const snapUpdates: Record<string, unknown> = {
          updatedAt: Date.now(),
          lastStatus: data.status,
          lastError: data.errorMessage,
        };
        if (data.failureDelta === "reset") snapUpdates.failureCount = 0;
        else if (data.failureDelta === "increment") snapUpdates.failureCount = sql`${scheduleTable.failureCount} + 1`;

        tx.update(scheduleTable)
          .set(snapUpdates as typeof scheduleTable.$inferInsert)
          .where(and(eq(scheduleTable.id, run.scheduleId), eq(scheduleTable.lastRunAt, run.ranAt)))
          .run();
      });
    },

    async listRuns(scheduleId, options) {
      const limit = options?.limit ?? 50;
      const offset = options?.offset ?? 0;
      const rows = db
        .select()
        .from(scheduleRunTable)
        .where(eq(scheduleRunTable.scheduleId, scheduleId))
        .orderBy(desc(scheduleRunTable.ranAt))
        .limit(limit)
        .offset(offset)
        .all();
      return rows.map(toScheduleRun);
    },

    async findRunningRuns() {
      const rows = db.select().from(scheduleRunTable).where(eq(scheduleRunTable.status, "running")).all();
      return rows.map(toScheduleRun);
    },

    async countContinuations(parentTaskId, options) {
      const conditions = [eq(scheduleTable.kind, "continuation"), eq(scheduleTable.parentTaskId, parentTaskId)];
      if (options?.sinceMs !== undefined) {
        conditions.push(sql`${scheduleTable.createdAt} > ${options.sinceMs}`);
      }
      const rows = db
        .select({ count: sql<number>`count(*)` })
        .from(scheduleTable)
        .where(and(...conditions))
        .all();
      return Number(rows[0]?.count ?? 0);
    },
  };
}
