import { and, asc, desc, eq, gt, ne, sql } from "drizzle-orm";

import type {
  CreateTaskInput,
  MessageData,
  PlanningMode,
  Task,
  TaskApprovalMode,
  TaskDetail,
  TaskFinishReason,
} from "@zapvol/common";
import type { TaskExecutionData, TaskRepository } from "@zapvol/backend";

import type { DesktopDatabase } from "../db";
import { task, taskMessage } from "../db/schemas";

function extractText(parts: unknown[]): string {
  return (parts as Array<{ type: string; text?: string }>)
    .filter((p) => p.type === "text" && typeof p.text === "string")
    .map((p) => p.text!)
    .join(" ")
    .trim();
}

function parseJson(v: string | null | undefined): unknown {
  return v ? JSON.parse(v) : null;
}

function toTask(row: typeof task.$inferSelect): Task {
  return {
    id: row.id,
    title: row.title ?? "",
    messageCount: row.messageCount,
    // 真正"compute 在跑"才算 running —— HITL 等待时 isActive=1 但不应转圈,
    // 由 awaitingUserInputAt 自己的徽章承担可视化。
    isRunning: row.isActive === 1 && row.awaitingUserInputAt == null,
    isPinned: row.isPinned === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    scheduleId: row.scheduleId ?? null,
    awaitingUserInputAt: row.awaitingUserInputAt ?? null,
    modelSlug: row.modelSlug ?? null,
    approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
    planningMode: (row.planningMode as PlanningMode | null) ?? null,
  };
}

function toTaskDetail(row: typeof task.$inferSelect): TaskDetail {
  return {
    id: row.id,
    userId: "local-user",
    projectId: row.projectId,
    title: row.title ?? "",
    messageCount: row.messageCount,
    isActive: row.isActive === 1,
    isPinned: row.isPinned === 1,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastMessageAt: row.lastMessageAt ?? undefined,
    scheduleId: row.scheduleId ?? null,
    awaitingUserInputAt: row.awaitingUserInputAt ?? null,
    modelSlug: row.modelSlug ?? null,
    modelProvider: row.modelProvider ?? null,
    approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
    planningMode: (row.planningMode as PlanningMode | null) ?? null,
    lastFinishReason: (row.lastFinishReason as TaskFinishReason | null) ?? null,
  };
}

function toMessage(row: typeof taskMessage.$inferSelect): MessageData {
  return {
    id: row.id,
    taskId: row.taskId,
    role: row.role as MessageData["role"],
    parts: parseJson(row.parts) as MessageData["parts"],
    metadata: (parseJson(row.metadata) as MessageData["metadata"]) ?? undefined,
    totalUsage: (parseJson(row.totalUsage) as MessageData["totalUsage"]) ?? null,
    feedback: (row.feedback as MessageData["feedback"]) ?? null,
    sequenceNumber: row.sequenceNumber,
    createdAt: row.createdAt,
  };
}

export function createTaskRepository(db: DesktopDatabase): TaskRepository {
  return {
    async list(_userId, options) {
      const { limit, offset } = options ?? {};
      // Pinned-first so pinned tasks never fall out of a limited sidebar window.
      const rows =
        limit != null
          ? db
              .select()
              .from(task)
              .orderBy(desc(task.isPinned), desc(task.updatedAt))
              .limit(limit)
              .offset(offset ?? 0)
              .all()
          : db.select().from(task).orderBy(desc(task.isPinned), desc(task.updatedAt)).all();
      const countRows = db
        .select({ value: sql<number>`count(*)` })
        .from(task)
        .all();
      const total = Number(countRows[0]?.value ?? rows.length);
      return { items: rows.map(toTask), total };
    },

    async get(_userId, taskId) {
      const row = db.select().from(task).where(eq(task.id, taskId)).get();
      if (!row) return null;
      return toTaskDetail(row);
    },

    async listActive() {
      // Desktop 单实例,无 Redis,reconciler 在 server 端启用;此方法理论上桌面端
      // 不会被调用,但实现要补全以满足接口约束。
      const rows = db.select({ id: task.id, updatedAt: task.updatedAt }).from(task).where(eq(task.isActive, 1)).all();
      return rows.map((r) => ({ id: r.id, userId: "local-user", updatedAt: r.updatedAt }));
    },

    async create(_userId, data: CreateTaskInput, extras) {
      const now = Date.now();
      const taskId = crypto.randomUUID();
      const title = extractText(data.message.parts).slice(0, 100) || "New Task";
      db.insert(task)
        .values({
          id: taskId,
          title,
          messageCount: 1,
          isActive: 1,
          isPinned: 0,
          createdAt: now,
          updatedAt: now,
          lastMessageAt: now,
          projectId: data.projectId ?? null,
          scheduleId: extras?.scheduleId ?? null,
          // Model bound at create from the explicit create params (not message content).
          modelSlug: data.modelSlug ?? null,
          modelProvider: data.modelProvider ?? null,
          // Approval mode bound at create, same immutability contract as model.
          approvalMode: data.approvalMode ?? null,
          // Planning mode bound at create, same immutability contract.
          planningMode: data.planningMode ?? null,
        })
        .run();

      db.insert(taskMessage)
        .values({
          id: data.message.id,
          taskId,
          role: data.message.role,
          parts: JSON.stringify(data.message.parts),
          metadata: data.message.metadata ? JSON.stringify(data.message.metadata) : null,
          sequenceNumber: 1,
          createdAt: now,
        })
        .run();

      return {
        task: { id: taskId, title, createdAt: now, updatedAt: now, messageCount: 1 },
        message: { id: data.message.id, role: data.message.role, sequenceNumber: 1, createdAt: now },
      };
    },

    async update(taskId, data) {
      const now = Date.now();
      const updates: Record<string, unknown> = { updatedAt: now };

      if (data.title !== undefined) updates.title = data.title;
      if (data.isPinned !== undefined) updates.isPinned = data.isPinned ? 1 : 0;
      if (data.projectId !== undefined) updates.projectId = data.projectId;
      if (data.isActive !== undefined) updates.isActive = data.isActive ? 1 : 0;
      if (data.awaitingUserInputAt !== undefined) {
        updates.awaitingUserInputAt =
          data.awaitingUserInputAt === null
            ? null
            : data.awaitingUserInputAt instanceof Date
              ? data.awaitingUserInputAt.getTime()
              : data.awaitingUserInputAt;
      }
      if (data.lastFinishReason !== undefined) updates.lastFinishReason = data.lastFinishReason;

      db.update(task)
        .set(updates as typeof task.$inferInsert)
        .where(eq(task.id, taskId))
        .run();

      const row = db.select().from(task).where(eq(task.id, taskId)).get()!;
      return toTaskDetail(row);
    },

    async remove(taskId) {
      db.delete(taskMessage).where(eq(taskMessage.taskId, taskId)).run();
      db.delete(task).where(eq(task.id, taskId)).run();
    },

    async getMessages(taskId, options) {
      // UI 路径:过滤 meta message(压缩标记等内部记账,不展示给用户)。
      // backend agent loop 走 loadAllMessages 拿全量(含压缩标记)。
      const conditions = [eq(taskMessage.taskId, taskId), ne(taskMessage.role, "meta")];
      if (options?.afterSequence !== undefined) {
        conditions.push(gt(taskMessage.sequenceNumber, options.afterSequence));
      }

      let query = db
        .select()
        .from(taskMessage)
        .where(and(...conditions))
        .orderBy(asc(taskMessage.sequenceNumber));

      if (options?.limit) {
        query = query.limit(options.limit) as typeof query;
      }

      return query.all().map(toMessage);
    },

    async setMessageFeedback(taskId, messageId, feedback) {
      db.update(taskMessage)
        .set({ feedback })
        .where(and(eq(taskMessage.id, messageId), eq(taskMessage.taskId, taskId)))
        .run();
    },

    async insertUserMessage(taskId, content, currentMessageCount) {
      const now = Date.now();
      const sequenceNumber = currentMessageCount + 1;

      db.insert(taskMessage)
        .values({
          id: crypto.randomUUID(),
          taskId,
          role: "user",
          parts: JSON.stringify([{ type: "text", text: content }]),
          metadata: null,
          sequenceNumber,
          createdAt: now,
        })
        .run();

      // 新一轮开始 → 清掉 HITL 等待标记
      db.update(task)
        .set({
          messageCount: sequenceNumber,
          isActive: 1,
          awaitingUserInputAt: null,
          lastMessageAt: now,
          updatedAt: now,
        })
        .where(eq(task.id, taskId))
        .run();

      return { sequenceNumber };
    },

    async persistAssistantMessage(taskId, messageId, text, currentMessageCount) {
      const now = Date.now();
      const sequenceNumber = currentMessageCount + 1;

      db.insert(taskMessage)
        .values({
          id: messageId,
          taskId,
          role: "assistant",
          parts: JSON.stringify([{ type: "text", text }]),
          metadata: null,
          sequenceNumber,
          createdAt: now,
        })
        .run();

      db.update(task)
        .set({ messageCount: sequenceNumber, lastMessageAt: now, updatedAt: now })
        .where(eq(task.id, taskId))
        .run();
    },

    async updateTitle(taskId, title) {
      const now = Date.now();
      db.update(task).set({ title, updatedAt: now }).where(eq(task.id, taskId)).run();
    },

    // ── Execution ──

    async getTaskForExecution(_userId, taskId): Promise<TaskExecutionData | null> {
      const row = db.select().from(task).where(eq(task.id, taskId)).get();
      if (!row) return null;
      return {
        taskId: row.id,
        userId: "local-user",
        messageCount: row.messageCount,
        metadata: row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
        modelSlug: row.modelSlug ?? null,
        modelProvider: row.modelProvider ?? null,
        approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
        planningMode: (row.planningMode as PlanningMode | null) ?? null,
        // Knowledge-base attachment is not offered on desktop yet — always null.
        knowledgeIds: null,
      };
    },

    async getTaskById(taskId): Promise<TaskExecutionData | null> {
      const row = db.select().from(task).where(eq(task.id, taskId)).get();
      if (!row) return null;
      return {
        taskId: row.id,
        userId: "local-user",
        messageCount: row.messageCount,
        metadata: row.metadata ? (JSON.parse(row.metadata) as Record<string, unknown>) : null,
        modelSlug: row.modelSlug ?? null,
        modelProvider: row.modelProvider ?? null,
        approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
        planningMode: (row.planningMode as PlanningMode | null) ?? null,
        // Knowledge-base attachment is not offered on desktop yet — always null.
        knowledgeIds: null,
      };
    },

    async loadAllMessages(taskId) {
      const rows = db
        .select()
        .from(taskMessage)
        .where(eq(taskMessage.taskId, taskId))
        .orderBy(asc(taskMessage.sequenceNumber))
        .all();
      return rows.map(toMessage);
    },

    async saveUserMessage(taskId, msg, currentMessageCount) {
      const now = Date.now();
      const nextSeq = currentMessageCount + 1;

      // Upsert: insert or update if message ID already exists (e.g. refresh re-send)
      const existing = db.select().from(taskMessage).where(eq(taskMessage.id, msg.id)).get();
      if (existing) {
        db.update(taskMessage)
          .set({ parts: JSON.stringify(msg.parts), metadata: msg.metadata ? JSON.stringify(msg.metadata) : null })
          .where(eq(taskMessage.id, msg.id))
          .run();
        // 原地更新 → 不推进 sequence / messageCount,回报 isNew:false。
        return { isNew: false, messageCount: currentMessageCount };
      }

      db.insert(taskMessage)
        .values({
          id: msg.id,
          taskId,
          role: msg.role,
          parts: JSON.stringify(msg.parts),
          metadata: msg.metadata ? JSON.stringify(msg.metadata) : null,
          sequenceNumber: nextSeq,
          createdAt: now,
        })
        .run();
      // 新一轮开始 → 清掉 HITL 等待标记
      db.update(task)
        .set({
          messageCount: nextSeq,
          isActive: 1,
          awaitingUserInputAt: null,
          lastMessageAt: now,
          updatedAt: now,
        })
        .where(eq(task.id, taskId))
        .run();
      return { isNew: true, messageCount: nextSeq };
    },

    async updateToolInvocations(taskId, messageId, toolInvocations) {
      const existing = db
        .select()
        .from(taskMessage)
        .where(and(eq(taskMessage.id, messageId), eq(taskMessage.taskId, taskId)))
        .get();
      if (!existing || !existing.parts) return;

      const parts = JSON.parse(existing.parts) as Array<{ toolCallId?: string }>;
      const toolMap = new Map(toolInvocations.map((t) => [t.toolCallId, t]));
      const updatedParts = parts.map((part) => {
        const matching = part.toolCallId ? toolMap.get(part.toolCallId) : undefined;
        return matching ? { ...part, ...matching } : part;
      });
      db.update(taskMessage)
        .set({ parts: JSON.stringify(updatedParts) })
        .where(eq(taskMessage.id, messageId))
        .run();
      // 用户提交了 HITL 工具结果 → 清掉等待标记
      const now = Date.now();
      db.update(task).set({ isActive: 1, awaitingUserInputAt: null, updatedAt: now }).where(eq(task.id, taskId)).run();
    },

    async upsertAssistantMessage(taskId, messageId, parts, metadata, totalUsage, currentMessageCount) {
      const existing = db.select().from(taskMessage).where(eq(taskMessage.id, messageId)).get();
      const isNew = !existing;
      const nextSeq = currentMessageCount + 1;

      if (isNew) {
        db.insert(taskMessage)
          .values({
            id: messageId,
            taskId,
            role: "assistant",
            parts: JSON.stringify(parts),
            metadata: JSON.stringify(metadata),
            totalUsage: totalUsage ? JSON.stringify(totalUsage) : null,
            sequenceNumber: nextSeq,
            createdAt: Date.now(),
          })
          .run();
      } else {
        db.update(taskMessage)
          .set({
            parts: JSON.stringify(parts),
            metadata: JSON.stringify(metadata),
            totalUsage: totalUsage ? JSON.stringify(totalUsage) : null,
          })
          .where(eq(taskMessage.id, messageId))
          .run();
      }
      return { isNew, messageCount: isNew ? nextSeq : currentMessageCount };
    },

    async updateTaskMetadata(taskId, metadata, messageCount) {
      const now = Date.now();
      db.update(task)
        .set({
          messageCount,
          metadata: JSON.stringify(metadata),
          lastMessageAt: now,
          updatedAt: now,
        })
        .where(eq(task.id, taskId))
        .run();
    },

    // Desktop: no token / step telemetry tracking needed (single-user local app,
    // no admin oversight surface — the web/server side owns observability).
    async saveTokenUsage() {},
    async saveStepInfo() {},
    async saveSubagentExecutions() {},
  };
}
