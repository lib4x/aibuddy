import { and, count, countDistinct, desc, eq, gte, isNotNull, lt, sql, sum } from "drizzle-orm";

import type { Database } from "@/db";
import { agentExecution, modelUsage, task, user } from "@/db/schemas";

export type AnalyticsPeriod = "today" | "7d" | "30d";

export interface AnalyticsSummary {
  totalTasks: number;
  totalTasksDelta: number;
  activeUsers: number;
  activeUsersDelta: number;
  totalTokens: number;
  totalTokensDelta: number;
  avgTokensPerTask: number;
  avgTokensPerTaskDelta: number;
}

export interface AnalyticsTokenPoint {
  hour: string;
  input: number;
  output: number;
}

export interface AnalyticsModelDistribution {
  model: string;
  tokens: number;
  tasks: number;
}

export interface AnalyticsTopUser {
  name: string;
  email: string;
  tasks: number;
  tokens: number;
}

export interface AnalyticsDailyTrend {
  date: string;
  tasks: number;
  users: number;
}

export interface AnalyticsAgentUsage {
  agentType: string;
  executions: number;
  tokens: number;
}

function periodMs(period: AnalyticsPeriod): number {
  if (period === "today") return 24 * 60 * 60 * 1000;
  if (period === "7d") return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

function periodBounds(period: AnalyticsPeriod): { start: Date; prevStart: Date } {
  const now = new Date();
  const ms = periodMs(period);
  const start = new Date(now.getTime() - ms);
  const prevStart = new Date(start.getTime() - ms);
  return { start, prevStart };
}

function deltaPercent(current: number, prev: number): number {
  if (prev === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - prev) / prev) * 1000) / 10;
}

export function createAdminAnalyticsService(db: Database) {
  return {
    async getAnalyticsSummary(period: AnalyticsPeriod): Promise<AnalyticsSummary> {
      const { start, prevStart } = periodBounds(period);

      const [[curr], [prev], [currTok], [prevTok]] = await Promise.all([
        db
          .select({ tasks: count(), users: countDistinct(task.userId) })
          .from(task)
          .where(gte(task.createdAt, start)),
        db
          .select({ tasks: count(), users: countDistinct(task.userId) })
          .from(task)
          .where(and(gte(task.createdAt, prevStart), lt(task.createdAt, start))),
        db
          .select({ tokens: sql<string>`coalesce(sum(${modelUsage.totalTokens}), 0)` })
          .from(modelUsage)
          .where(gte(modelUsage.createdAt, start)),
        db
          .select({ tokens: sql<string>`coalesce(sum(${modelUsage.totalTokens}), 0)` })
          .from(modelUsage)
          .where(and(gte(modelUsage.createdAt, prevStart), lt(modelUsage.createdAt, start))),
      ]);

      const ct = curr.tasks;
      const cu = curr.users;
      const pt = prev.tasks;
      const pu = prev.users;
      const ctok = Number(currTok.tokens);
      const ptok = Number(prevTok.tokens);
      const avgCurr = ct > 0 ? Math.round(ctok / ct) : 0;
      const avgPrev = pt > 0 ? Math.round(ptok / pt) : 0;

      return {
        totalTasks: ct,
        totalTasksDelta: deltaPercent(ct, pt),
        activeUsers: cu,
        activeUsersDelta: deltaPercent(cu, pu),
        totalTokens: ctok,
        totalTokensDelta: deltaPercent(ctok, ptok),
        avgTokensPerTask: avgCurr,
        avgTokensPerTaskDelta: deltaPercent(avgCurr, avgPrev),
      };
    },

    async getAnalyticsTokenTrend(period: AnalyticsPeriod): Promise<AnalyticsTokenPoint[]> {
      const { start } = periodBounds(period);
      const fmt = period === "today" ? "HH24:00" : "MM/DD";
      const trunc = period === "today" ? "hour" : "day";

      const rows = await db
        .select({
          hour: sql<string>`to_char(date_trunc(${trunc}, ${modelUsage.createdAt}), ${fmt})`,
          input: sql<string>`coalesce(sum(${modelUsage.inputTokens}), 0)`,
          output: sql<string>`coalesce(sum(${modelUsage.outputTokens}), 0)`,
        })
        .from(modelUsage)
        .where(gte(modelUsage.createdAt, start))
        .groupBy(sql`1`)
        .orderBy(sql`1`);

      return rows.map((r) => ({ hour: r.hour, input: Number(r.input), output: Number(r.output) }));
    },

    async getAnalyticsModelDistribution(period: AnalyticsPeriod): Promise<AnalyticsModelDistribution[]> {
      const { start } = periodBounds(period);

      const rows = await db
        .select({
          model: modelUsage.modelId,
          tokens: sql<string>`coalesce(sum(${modelUsage.totalTokens}), 0)`,
          tasks: countDistinct(modelUsage.taskId),
        })
        .from(modelUsage)
        .where(gte(modelUsage.createdAt, start))
        .groupBy(modelUsage.modelId)
        .orderBy(desc(sum(modelUsage.totalTokens)))
        .limit(8);

      return rows.map((r) => ({ model: r.model, tokens: Number(r.tokens), tasks: r.tasks }));
    },

    async getAnalyticsTopUsers(period: AnalyticsPeriod): Promise<AnalyticsTopUser[]> {
      const { start } = periodBounds(period);

      const rows = await db
        .select({
          name: user.name,
          email: user.email,
          tasks: countDistinct(modelUsage.taskId),
          tokens: sql<string>`coalesce(sum(${modelUsage.totalTokens}), 0)`,
        })
        .from(modelUsage)
        .innerJoin(user, eq(modelUsage.userId, user.id))
        .where(and(gte(modelUsage.createdAt, start), isNotNull(modelUsage.userId)))
        .groupBy(user.id, user.name, user.email)
        .orderBy(desc(sum(modelUsage.totalTokens)))
        .limit(8);

      return rows.map((r) => ({
        name: r.name ?? r.email,
        email: r.email,
        tasks: r.tasks,
        tokens: Number(r.tokens),
      }));
    },

    async getAnalyticsDailyTrend(period: AnalyticsPeriod): Promise<AnalyticsDailyTrend[]> {
      const { start } = periodBounds(period);

      const rows = await db
        .select({
          date: sql<string>`to_char(date_trunc('day', ${task.createdAt}), 'MM/DD')`,
          tasks: count(),
          users: countDistinct(task.userId),
        })
        .from(task)
        .where(gte(task.createdAt, start))
        .groupBy(sql`1`)
        .orderBy(sql`1`);

      return rows.map((r) => ({ date: r.date, tasks: r.tasks, users: r.users }));
    },

    async getAnalyticsAgentUsage(period: AnalyticsPeriod): Promise<AnalyticsAgentUsage[]> {
      const { start } = periodBounds(period);

      const rows = await db
        .select({
          agentType: agentExecution.agentType,
          executions: count(),
          tokens: sql<string>`coalesce(sum(${agentExecution.totalTokens}), 0)`,
        })
        .from(agentExecution)
        .where(gte(agentExecution.createdAt, start))
        .groupBy(agentExecution.agentType)
        .orderBy(desc(count()))
        .limit(8);

      return rows.map((r) => ({ agentType: r.agentType, executions: r.executions, tokens: Number(r.tokens) }));
    },
  };
}
