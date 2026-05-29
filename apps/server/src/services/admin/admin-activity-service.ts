import { and, desc, eq, sql } from "drizzle-orm";

import { AppError } from "@zapvol/backend";

import type { Database } from "@/db";
import { chatConversation, schedule, task, user } from "@/db/schemas";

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
  messageCount: number;
  createdAt: string;
  lastMessageAt: string | null;
}

export interface AdminActivitySummary {
  counts: AdminActivityCounts;
  recentTasks: AdminRecentTask[];
}

const RECENT_TASK_LIMIT = 10;

function toRecentTask(row: typeof task.$inferSelect): AdminRecentTask {
  return {
    id: row.id,
    title: row.title,
    isActive: row.isActive,
    messageCount: row.messageCount,
    createdAt: row.createdAt.toISOString(),
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
  };
}

export function createAdminActivityService(db: Database) {
  return {
    async getUserActivitySummary(userId: string): Promise<AdminActivitySummary> {
      const existing = await db.query.user.findFirst({ where: eq(user.id, userId) });
      if (!existing) throw AppError.notFound("User not found");

      const [
        [{ count: taskTotal }],
        [{ count: taskActive }],
        [{ count: scheduleTotal }],
        [{ count: scheduleEnabled }],
        [{ count: chatTotal }],
        recentTaskRows,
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
        db.query.task.findMany({
          where: eq(task.userId, userId),
          orderBy: desc(task.updatedAt),
          limit: RECENT_TASK_LIMIT,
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
        recentTasks: recentTaskRows.map(toRecentTask),
      };
    },
  };
}
