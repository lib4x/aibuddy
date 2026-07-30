import { and, eq, ne, sql } from "drizzle-orm";

import type { CreateTaskInput, PlanningMode, TaskApprovalMode } from "@zapvol/common";
import type { TaskRepository } from "@zapvol/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import {
  agentExecution,
  task,
  taskCompactionSnapshot,
  taskMessage,
  taskStepInfo,
  taskTokenUsage,
  taskToolCompaction,
} from "@/db/schemas";
import { toCreateTaskData, toMessage, toTask, toTaskDetail } from "@/mappers/task-mapper";

const log = createLogger("task-repository");

export function createTaskRepository(db: Database): TaskRepository {
  return {
    async list(userId, options) {
      const { projectId, limit, offset } = options ?? {};
      const conditions = [eq(task.userId, userId)];
      if (projectId) conditions.push(eq(task.projectId, projectId));
      const where = and(...conditions);

      const rows = await db.query.task.findMany({
        where,
        // Pinned-first so pinned tasks never fall out of a limited sidebar window.
        orderBy: (t, { desc }) => [desc(t.isPinned), desc(t.updatedAt)],
        limit,
        offset,
      });

      const [{ total }] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(task)
        .where(where);

      return { items: rows.map(toTask), total };
    },

    async get(userId, taskId) {
      const row = await db.query.task.findFirst({
        where: and(eq(task.id, taskId), eq(task.userId, userId)),
      });
      if (!row) return null;
      return toTaskDetail(row);
    },

    async listActive() {
      // 仅取 reconciler 需要的字段,跨用户全量扫(reconciler 是平台级清理,不分租户)。
      // task_is_active_idx 索引让这个查询在百万行下也是 ms 级。
      const rows = await db
        .select({ id: task.id, userId: task.userId, updatedAt: task.updatedAt })
        .from(task)
        .where(eq(task.isActive, true));
      return rows.map((r) => ({ id: r.id, userId: r.userId, updatedAt: r.updatedAt.getTime() }));
    },

    async create(userId, data: CreateTaskInput, extras) {
      return db.transaction(async (tx) => {
        const [newTask] = await tx
          .insert(task)
          .values({
            userId,
            projectId: data.projectId ?? null,
            messageCount: 1,
            lastMessageAt: new Date(),
            scheduleId: extras?.scheduleId ?? null,
            // Model bound at create from the explicit create params (not message
            // content). Immutable after — see task-orchestrator.
            modelSlug: data.modelSlug ?? null,
            modelProvider: data.modelProvider ?? null,
            // Approval mode bound at create, same immutability contract as model.
            approvalMode: data.approvalMode ?? null,
            // Planning mode bound at create, same immutability contract.
            planningMode: data.planningMode ?? null,
            // Knowledge docs bound at create, same immutability contract.
            knowledgeIds: data.knowledgeIds ?? null,
          })
          .returning();

        const [newMessage] = await tx
          .insert(taskMessage)
          .values({
            id: data.message.id,
            taskId: newTask.id,
            role: data.message.role,
            parts: data.message.parts,
            metadata: data.message.metadata ?? null,
            sequenceNumber: 1,
          })
          .returning();

        return toCreateTaskData(newTask, newMessage);
      });
    },

    async update(taskId, data) {
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (data.title !== undefined) updates.title = data.title;
      if (data.isPinned !== undefined) updates.isPinned = data.isPinned;
      if (data.projectId !== undefined) updates.projectId = data.projectId;
      if (data.isActive !== undefined) updates.isActive = data.isActive;
      if (data.awaitingUserInputAt !== undefined) {
        // null clears the column; Date / number ms set it
        updates.awaitingUserInputAt =
          data.awaitingUserInputAt === null
            ? null
            : data.awaitingUserInputAt instanceof Date
              ? data.awaitingUserInputAt
              : new Date(data.awaitingUserInputAt);
      }
      if (data.lastFinishReason !== undefined) updates.lastFinishReason = data.lastFinishReason;
      // Knowledge is an editable resource — persist the new set; the next run reads it.
      if (data.knowledgeIds !== undefined) updates.knowledgeIds = data.knowledgeIds;

      const [updated] = await db.update(task).set(updates).where(eq(task.id, taskId)).returning();
      return toTaskDetail(updated);
    },

    async remove(taskId) {
      // Compaction rows are polymorphic (no FK to task) — delete this task's scope
      // explicitly. Other task-owned tables still cascade via their own FKs.
      await db
        .delete(taskToolCompaction)
        .where(and(eq(taskToolCompaction.sourceType, "task"), eq(taskToolCompaction.sourceId, taskId)));
      await db
        .delete(taskCompactionSnapshot)
        .where(and(eq(taskCompactionSnapshot.sourceType, "task"), eq(taskCompactionSnapshot.sourceId, taskId)));
      await db.delete(task).where(eq(task.id, taskId));
    },

    async getMessages(taskId, options) {
      const limit = options?.limit ?? 50;
      const afterSequence = options?.afterSequence ?? 0;

      // UI 路径:过滤 meta message(压缩标记等内部记账,不展示给用户)。
      // backend agent loop 走 loadAllMessages 拿全量(含压缩标记)。
      const rows = await db.query.taskMessage.findMany({
        where: and(
          eq(taskMessage.taskId, taskId),
          ne(taskMessage.role, "meta"),
          afterSequence > 0 ? sql`${taskMessage.sequenceNumber} > ${afterSequence}` : undefined,
        ),
        orderBy: (m, { asc }) => asc(m.sequenceNumber),
        limit,
      });

      return rows.map(toMessage);
    },

    async setMessageFeedback(taskId, messageId, feedback) {
      await db
        .update(taskMessage)
        .set({ feedback })
        .where(and(eq(taskMessage.id, messageId), eq(taskMessage.taskId, taskId)));
    },

    async insertUserMessage(taskId, content, currentMessageCount) {
      const nextSeq = currentMessageCount + 1;
      await db.insert(taskMessage).values({
        taskId,
        role: "user",
        parts: [{ type: "text", text: content }],
        sequenceNumber: nextSeq,
      });

      // 新一轮开始 → 清掉 HITL 等待标记(无论是否之前在等)
      await db
        .update(task)
        .set({
          messageCount: nextSeq,
          isActive: true,
          awaitingUserInputAt: null,
          lastMessageAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(task.id, taskId));

      return { sequenceNumber: nextSeq };
    },

    async persistAssistantMessage(taskId, messageId, text, currentMessageCount) {
      const nextSeq = currentMessageCount + 1;

      await db.insert(taskMessage).values({
        id: messageId,
        taskId,
        role: "assistant",
        parts: [{ type: "text", text }],
        sequenceNumber: nextSeq,
      });

      await db
        .update(task)
        .set({ messageCount: nextSeq, lastMessageAt: new Date(), updatedAt: new Date() })
        .where(eq(task.id, taskId));
    },

    async updateTitle(taskId, title) {
      await db.update(task).set({ title, updatedAt: new Date() }).where(eq(task.id, taskId));
    },

    // ── Execution ──

    async getTaskForExecution(userId, taskId) {
      const row = await db.query.task.findFirst({
        where: and(eq(task.id, taskId), eq(task.userId, userId)),
      });
      if (!row) return null;
      return {
        taskId: row.id,
        userId: row.userId,
        messageCount: row.messageCount,
        metadata: row.metadata as Record<string, unknown> | null,
        modelSlug: row.modelSlug ?? null,
        modelProvider: row.modelProvider ?? null,
        approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
        planningMode: (row.planningMode as PlanningMode | null) ?? null,
        knowledgeIds: (row.knowledgeIds as string[] | null) ?? null,
      };
    },

    async getTaskById(taskId) {
      const row = await db.query.task.findFirst({ where: eq(task.id, taskId) });
      if (!row) return null;
      return {
        taskId: row.id,
        userId: row.userId,
        messageCount: row.messageCount,
        metadata: row.metadata as Record<string, unknown> | null,
        modelSlug: row.modelSlug ?? null,
        modelProvider: row.modelProvider ?? null,
        approvalMode: (row.approvalMode as TaskApprovalMode | null) ?? null,
        planningMode: (row.planningMode as PlanningMode | null) ?? null,
        knowledgeIds: (row.knowledgeIds as string[] | null) ?? null,
      };
    },

    async loadAllMessages(taskId) {
      const rows = await db.query.taskMessage.findMany({
        where: eq(taskMessage.taskId, taskId),
        orderBy: (m, { asc }) => asc(m.sequenceNumber),
      });
      return rows.map(toMessage);
    },

    async saveUserMessage(taskId, msg, currentMessageCount) {
      // 仅当真正插入新行时才推进 sequence / messageCount。同一条 message 被重提
      //（新建任务首条消息会被详情页 auto-send 二次提交，或刷新重发）时走更新分支 ——
      // 不能再 +1，否则 sequenceNumber 跳号（1,3,5…）且 messageCount 比真实行数永久偏大。
      // 对齐 desktop SQLite 实现与同文件 upsertAssistantMessage 的 isNew 守卫。
      const existing = await db.query.taskMessage.findFirst({ where: eq(taskMessage.id, msg.id) });
      if (existing) {
        await db
          .update(taskMessage)
          .set({ parts: msg.parts, metadata: msg.metadata ?? null })
          .where(eq(taskMessage.id, msg.id));
        // 原地更新 → 不推进 sequence / messageCount,回报 isNew:false 让批量追加方原样保持 count。
        return { isNew: false, messageCount: currentMessageCount };
      }

      const nextSeq = currentMessageCount + 1;
      await db.insert(taskMessage).values({
        id: msg.id,
        taskId,
        role: msg.role,
        parts: msg.parts,
        metadata: msg.metadata ?? null,
        sequenceNumber: nextSeq,
      });
      // 新一轮开始 → 清掉 HITL 等待标记
      await db
        .update(task)
        .set({
          messageCount: nextSeq,
          isActive: true,
          awaitingUserInputAt: null,
          lastMessageAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(task.id, taskId));
      return { isNew: true, messageCount: nextSeq };
    },

    async updateToolInvocations(taskId, messageId, toolInvocations) {
      const existingMsg = await db.query.taskMessage.findFirst({
        where: and(eq(taskMessage.id, messageId), eq(taskMessage.taskId, taskId)),
      });
      if (!existingMsg) {
        log.warn("tool_msg_not_found", { taskId, messageId });
        return;
      }
      const toolMap = new Map(toolInvocations.map((t) => [t.toolCallId, t]));
      const updatedParts = (existingMsg.parts as { toolCallId?: string }[]).map((part) => {
        const matching = part.toolCallId ? toolMap.get(part.toolCallId) : undefined;
        return matching ? { ...part, ...matching } : part;
      });
      await db.update(taskMessage).set({ parts: updatedParts }).where(eq(taskMessage.id, messageId));
      // 用户提交了 HITL 工具结果 → 清掉等待标记 + 重新激活
      await db
        .update(task)
        .set({ isActive: true, awaitingUserInputAt: null, updatedAt: new Date() })
        .where(eq(task.id, taskId));
    },

    async upsertAssistantMessage(taskId, messageId, parts, metadata, totalUsage, currentMessageCount) {
      const existing = await db.query.taskMessage.findFirst({ where: eq(taskMessage.id, messageId) });
      const isNew = !existing;
      const nextSeq = currentMessageCount + 1;
      if (isNew) {
        await db
          .insert(taskMessage)
          .values({ id: messageId, taskId, role: "assistant", parts, metadata, totalUsage, sequenceNumber: nextSeq });
      } else {
        await db.update(taskMessage).set({ parts, metadata, totalUsage }).where(eq(taskMessage.id, messageId));
      }
      return { isNew, messageCount: isNew ? nextSeq : currentMessageCount };
    },

    async updateTaskMetadata(taskId, metadata, messageCount) {
      const now = new Date();
      await db
        .update(task)
        .set({ messageCount, metadata, lastMessageAt: now, updatedAt: now })
        .where(eq(task.id, taskId));
    },

    async saveTokenUsage(taskId, messageId, stepUsages) {
      if (stepUsages.length === 0) return;
      try {
        await db.insert(taskTokenUsage).values(
          stepUsages.map((step) => ({
            taskId,
            messageId,
            model: "",
            totalTokens: step.usage.totalTokens ?? 0,
            inputTokens: step.usage.inputTokens ?? 0,
            outputTokens: step.usage.outputTokens ?? 0,
            stepIndex: step.stepIndex,
            finishReason: step.finishReason,
          })),
        );
      } catch (error) {
        log.error("token_usage.save_failed", { taskId, error });
      }
    },

    async saveStepInfo(taskId, messageId, steps) {
      if (steps.length === 0) return;
      try {
        await db.insert(taskStepInfo).values(
          steps.map((s) => ({
            taskId,
            messageId,
            stepIndex: s.stepIndex,
            startedAt: s.startedAt != null ? new Date(s.startedAt) : null,
            durationMs: s.durationMs ?? null,
            model: s.model ?? null,
            finishReason: s.finishReason,
            inputTokens: s.usage.inputTokens ?? null,
            outputTokens: s.usage.outputTokens ?? null,
            totalTokens: s.usage.totalTokens ?? null,
            reasoningTokens: s.usage.outputTokenDetails?.reasoningTokens ?? null,
            cacheReadTokens: s.cacheReadTokens ?? null,
            cacheCreationTokens: s.cacheCreationTokens ?? null,
            predictedTokens: s.predictedTokens ?? null,
            toolResultTokensEst: s.toolResultTokensEst ?? null,
            // Raw post-compaction size; `saved` (= predicted − compacted) derived on read.
            // Legacy compaction_saved_tokens left null for new rows (see migration 0022).
            compactedTokens: s.compactedTokens ?? null,
            reminderFired: s.reminderFired ?? false,
            activeToolCount: s.activeToolCount ?? null,
            toolCallCount: s.toolCallCount ?? null,
            toolNames: s.toolNames ?? null,
            warnings: s.warnings ?? null,
            responseId: s.responseId ?? null,
          })),
        );
      } catch (error) {
        // Telemetry — never propagate; a failed insert must not break the turn.
        log.error("step_info.save_failed", { taskId, error });
      }
    },

    async saveSubagentExecutions(taskId, userId, messageId, executions) {
      if (executions.length === 0) return;
      try {
        await db.insert(agentExecution).values(
          executions.map((exec) => ({
            taskId,
            userId,
            messageId,
            agentType: exec.def.type,
            modelId: exec.def.model.id,
            toolCallId: exec.toolCallId,
            description: exec.description,
            instructions: exec.def.instructions ?? null,
            steps: exec.steps,
            inputTokens: exec.usage.inputTokens ?? 0,
            outputTokens: exec.usage.outputTokens ?? 0,
            totalTokens: exec.usage.totalTokens ?? 0,
            status: exec.status,
            startedAt: new Date(exec.startedAt),
            completedAt: new Date(exec.completedAt),
          })),
        );
      } catch (error) {
        log.error("subagent.save_failed", { taskId, error });
      }
    },
  };
}
