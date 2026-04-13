import type { LanguageModelUsage } from "ai";

import type {
  AssistantMetadata,
  CreateTaskData,
  CreateTaskInput,
  MessageData,
  Task,
  TaskDetail,
  UpdateTaskInput,
  ZapvolMessage,
} from "@zapvol/common";

import { generateRoundSummary } from "../agent/compaction/round-summarizer";
import type { CompactionDeps, MessageCompaction } from "../agent/compaction/types";
import type { StepUsageData, SubagentExecution } from "../agent/types";
import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { TaskRepository } from "../repositories/task-repository";
import { mergeAdjacentUserMessages, mergeUsage, splitAssistantMetadata } from "../utils/message-utils";

export function createTaskService(repo: TaskRepository, log: Logger = noopLogger) {
  async function assertOwnership(userId: string, taskId: string): Promise<TaskDetail> {
    const row = await repo.get(userId, taskId);
    if (!row) throw AppError.notFound("Task not found");
    return row;
  }

  return {
    // ── CRUD ──

    async list(userId: string, projectId?: string): Promise<Task[]> {
      return repo.list(userId, projectId);
    },

    async get(userId: string, taskId: string): Promise<TaskDetail> {
      return assertOwnership(userId, taskId);
    },

    async create(userId: string, data: CreateTaskInput): Promise<CreateTaskData> {
      const result = await repo.create(userId, data);
      log.info("task.created", { taskId: result.task.id, userId });
      return result;
    },

    async update(userId: string, taskId: string, data: UpdateTaskInput): Promise<TaskDetail> {
      await assertOwnership(userId, taskId);
      const result = await repo.update(taskId, data);
      log.info("task.updated", { taskId, userId });
      return result;
    },

    async remove(userId: string, taskId: string): Promise<void> {
      await assertOwnership(userId, taskId);
      await repo.remove(taskId);
      log.info("task.removed", { taskId, userId });
    },

    async getMessages(
      userId: string,
      taskId: string,
      options?: { limit?: number; afterSequence?: number },
    ): Promise<MessageData[]> {
      await assertOwnership(userId, taskId);
      return repo.getMessages(taskId, options);
    },

    async abort(userId: string, taskId: string): Promise<void> {
      await assertOwnership(userId, taskId);
      await repo.update(taskId, { isActive: false });
      log.info("task.aborted", { taskId, userId });
    },

    async stream(userId: string, taskId: string, content: string): Promise<{ status: string; sequenceNumber: number }> {
      const task = await assertOwnership(userId, taskId);
      const { sequenceNumber } = await repo.insertUserMessage(taskId, content, task.messageCount);
      return { status: "submitted", sequenceNumber };
    },

    // ── Execution ──

    async loadTaskData(taskId: string) {
      const [messages, taskData] = await Promise.all([repo.loadAllMessages(taskId), repo.getTaskById(taskId)]);
      const uiMessages = messages.map((msg) => ({
        id: msg.id,
        role: msg.role,
        parts: msg.parts,
        metadata: msg.metadata,
      })) as ZapvolMessage[];

      const lastMessage = uiMessages[uiMessages.length - 1];
      if (!lastMessage) throw AppError.notFound("No messages found for task");

      const isResume = lastMessage.role === "assistant";
      const assistantMessageId = isResume ? lastMessage.id : crypto.randomUUID();
      const oldAssistantMessage = isResume ? lastMessage : undefined;

      const compactionMap = new Map<string, MessageCompaction>();
      for (const msg of messages) {
        if (msg.role === "assistant" && msg.compaction) {
          compactionMap.set(msg.id, msg.compaction as MessageCompaction);
        }
      }

      return {
        uiMessages,
        compactionMap,
        assistantMessageId,
        oldAssistantMessage,
        taskMetadata: (taskData?.metadata ?? null) as Record<string, unknown> | null,
      };
    },

    async persistInboundMessage(taskId: string, body: Record<string, unknown>, currentMessageCount: number) {
      if ("message" in body && body.message) {
        const msg = body.message as { id: string; role: string; parts: unknown[]; metadata?: unknown };
        const parts = (msg.parts as { type: string; text?: string }[])
          .filter((p) => p.type === "text")
          .map((p) => ({ type: "text" as const, text: p.text ?? "" }));

        await repo.persistInboundUserMessage(
          taskId,
          { ...msg, parts: parts.length > 0 ? parts : [{ type: "text", text: "" }] },
          currentMessageCount,
        );
        log.info("inbound.user", { taskId, messageId: msg.id });
      } else if ("toolInvocations" in body && body.toolInvocations) {
        const { messageId, toolInvocations } = body as { messageId?: string; toolInvocations: unknown[] };
        if (messageId && toolInvocations?.length) {
          await repo.updateToolInvocations(taskId, messageId, toolInvocations);
          log.info("inbound.tool_result", { taskId, messageId });
        }
      }
    },

    /**
     * 完成一轮 agent 执行的收尾工作。
     *
     * 由 orchestrator 的 onFinish 统一调用，覆盖 stop、length、error、abort 四种结束状态。
     * 职责：累加 token 用量（续传场景）、标记 abort、持久化 assistant 消息、更新 task 元数据。
     */
    async finalizeRound(
      taskId: string,
      assistantMessage: ZapvolMessage,
      isAborted: boolean,
      oldAssistantMessage?: ZapvolMessage,
      contextUsage?: LanguageModelUsage,
      compactedRoundCount?: number,
      compactedToolIds?: string[],
      compactedStageIds?: string[],
    ) {
      const metadata = (assistantMessage.metadata ?? {}) as AssistantMetadata;

      // 累加 token 用量：当前轮 + 上一轮（断点续传场景）
      if (metadata.totalUsage && oldAssistantMessage) {
        const prevUsage = (oldAssistantMessage.metadata as AssistantMetadata | undefined)?.totalUsage;
        if (prevUsage) metadata.totalUsage = mergeUsage(prevUsage, metadata.totalUsage);
      }

      // 标记 abort 状态
      if (isAborted) {
        metadata.aborted = true;
        metadata.completedAt ??= Date.now();
      }

      // 分离 totalUsage 独立存储，metadata 中不再包含 totalUsage
      const { metadata: restMetadata, totalUsage } = splitAssistantMetadata(metadata);

      // upsert assistant 消息（新增或更新同一轮的消息）
      const taskData = await repo.getTaskById(taskId);
      const currentCount = taskData?.messageCount ?? 0;

      const { isNew, messageCount } = await repo.upsertAssistantMessage(
        taskId,
        assistantMessage.id,
        assistantMessage.parts ?? [],
        restMetadata,
        totalUsage,
        currentCount,
      );

      // 同步更新 task 级别的 metadata 和消息计数。
      // contextTokens + 三个 index（round / tool / stage）共同描述上一轮末的压缩快照，
      // 必须成对持久化：次轮 prepareInitialMessages 的 per-round restoreRoundCompactions 据此精确还原。
      const existingMeta = (taskData?.metadata ?? {}) as Record<string, unknown>;
      const contextTokens = contextUsage?.totalTokens;
      const updatedMeta: Record<string, unknown> = { ...existingMeta };
      if (contextTokens) {
        updatedMeta.contextTokens = contextTokens;
        updatedMeta.compactedRoundCount = compactedRoundCount ?? 0;
        updatedMeta.compactedToolIds = compactedToolIds ?? [];
        updatedMeta.compactedStageIds = compactedStageIds ?? [];
      }
      const finalMsgCount = isNew ? messageCount : currentCount;
      await repo.updateTaskMetadata(taskId, updatedMeta, finalMsgCount);

      log.info("assistant.saved", { taskId, messageId: assistantMessage.id, msgCount: finalMsgCount, isNew });
      return { roundUsage: totalUsage };
    },

    async generateCompactionSummary(
      taskId: string,
      messages: readonly ZapvolMessage[],
      assistantMessage: ZapvolMessage,
      compactionDeps: CompactionDeps,
    ) {
      const userMessage = mergeAdjacentUserMessages(messages, messages.length - 2);
      if (!userMessage) return;
      try {
        const compaction = await generateRoundSummary(compactionDeps, {
          user: userMessage,
          assistant: assistantMessage,
        });
        if (compaction) await repo.updateMessageCompaction(assistantMessage.id, compaction);
      } catch (err) {
        log.error("compaction.round_summary_failed", { taskId, error: err });
      }
    },

    async saveExecutionRecords(
      taskId: string,
      userId: string,
      messageId: string,
      stepUsages: StepUsageData[],
      subagentExecutions: SubagentExecution[],
    ) {
      await Promise.all([
        stepUsages.length > 0 ? repo.saveTokenUsage(taskId, messageId, stepUsages) : undefined,
        subagentExecutions.length > 0
          ? repo.saveSubagentExecutions(taskId, userId, messageId, subagentExecutions)
          : undefined,
      ]);
    },
  };
}

export type TaskServiceInstance = ReturnType<typeof createTaskService>;
