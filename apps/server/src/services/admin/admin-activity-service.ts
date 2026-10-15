import { and, count, desc, eq, sql } from "drizzle-orm";

import { AppError } from "@aibuddy/core";

import type { Database } from "@/db";
import { chatConversation, schedule, task, user } from "@/db/schemas";
import { deriveAdminTaskStatus, type AdminTaskStatus } from "@/mappers/admin-task-status";

export interface AdminActivityCounts {
  tasks: number;
  activeTasks: number;
  schedules: number;
  enabledSchedules: number;
  chatsCreated: number;
}

export interface AdminRecentTask {
  id: string;
  title: string | null;
  isActive: boolean;
  status: AdminTaskStatus;
  messageCount: number;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface AdminActivitySummary {
  counts: AdminActivityCounts;
  tasks: {
    items: AdminRecentTask[];
    total: number;
    page: number;
    pageSize: number;
  };
}

function toRecentTask(row: typeof task.$inferSelect): AdminRecentTask {
  return {
    id: row.id,
    title: row.title,
    isActive: row.isActive,
    status: deriveAdminTaskStatus(row),
    messageCount: row.messageCount,
    createdAt: row.createdAt.toISOString(),
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
  };
}

export function createAdminActivityService(db: Database) {
  return {
    async getUserActivitySummary(
      userId: string,
      params: { page: number; pageSize: number },
    ): Promise<AdminActivitySummary> {
      const existing = await db.query.user.findFirst({ where: eq(user.id, userId) });
      if (!existing) throw AppError.notFound("User not found");

      const { page, pageSize } = params;

      const [
        [{ count: taskTotal }],
        [{ count: taskActive }],
        [{ count: scheduleTotal }],
        [{ count: scheduleEnabled }],
        [{ count: chatTotal }],
        [{ total: taskCount }],
        taskRows,
      ] = await Promise.all([
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(task)
          .where(eq(task.userId, userId)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(task)
          .where(and(eq(task.userId, userId), eq(task.isActive, true))),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(schedule)
          .where(eq(schedule.userId, userId)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(schedule)
          .where(and(eq(schedule.userId, userId), eq(schedule.enabled, true))),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(chatConversation)
          .where(eq(chatConversation.createdBy, userId)),
        db.select({ total: count() }).from(task).where(eq(task.userId, userId)),
        db.query.task.findMany({
          where: eq(task.userId, userId),
          orderBy: [sql`coalesce(${task.lastMessageAt}, ${task.createdAt}) desc`, desc(task.id)],
          limit: pageSize,
          offset: (page - 1) * pageSize,
        }),
      ]);

      return {
        counts: {
          tasks: taskTotal,
          activeTasks: taskActive,
          schedules: scheduleTotal,
          enabledSchedules: scheduleEnabled,
          chatsCreated: chatTotal,
        },
        tasks: {
          items: taskRows.map(toRecentTask),
          total: taskCount,
          page,
          pageSize,
        },
      };
    },
  };
}
