import type { LanguageModelUsage } from "ai";

import type {
  AssistantMetadata,
  CreateTaskData,
  CreateTaskInput,
  MessageData,
  ReceivedMessageInput,
  Task,
  TaskDetail,
  TaskMetadata,
  UpdateTaskInput,
  ZapvolMessage,
} from "@zapvol/common";

import { generateRoundSummary } from "../agent/compaction/round-precompact";
import type { CompactionDeps, MessageCompaction } from "../agent/compaction/types";
import { EMPTY_COMPACTION_CHECKPOINT, type CompactionCheckpoint } from "../agent/types";
import type { StepUsageData, SubagentExecution } from "../agent/types";
import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { TaskRepository } from "../repositories/task-repository";
import { mergeAdjacentUserMessages, mergeUsage, splitAssistantMetadata } from "../utils/message-utils";

/**
 * Reconstruct CompactionCheckpoint from persisted TaskMetadata.
 *
 * The 4 fields (lastStepTotalTokens + 3 compaction indices) describe a single point
 * in time and are persisted atomically by finalizeRound. `lastStepTotalTokens != null`
 * signals "a prior round exists" — `undefined` means first round.
 */
function loadCompactionCheckpoint(taskMeta: TaskMetadata | null | undefined): CompactionCheckpoint {
  if (taskMeta?.lastStepTotalTokens == null) return EMPTY_COMPACTION_CHECKPOINT;
  return {
    lastStepTotalTokens: taskMeta.lastStepTotalTokens,
    compactedRounds: taskMeta.compactedRounds ?? { summarized: 0, dropped: 0 },
    compactedToolIds: taskMeta.compactedToolIds ?? [],
    compactedStageIds: taskMeta.compactedStageIds ?? [],
  };
}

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

    async create(userId: string, data: CreateTaskInput, extras?: { scheduleId?: string }): Promise<CreateTaskData> {
      const result = await repo.create(userId, data, extras);
      log.info("task.created", { taskId: result.task.id, userId, scheduleId: extras?.scheduleId });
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

    /**
     * Load all data needed to start an agent round.
     *
     * @param taskId  Task ID
     * @param taskMetadata  Already-loaded task metadata (from getTaskForExecution / getTaskById).
     *                      When provided, avoids a redundant DB query for the task row.
     *                      When omitted, falls back to querying repo.getTaskById.
     */
    async loadTaskData(taskId: string, taskMetadata?: Record<string, unknown> | null) {
      // Fetch messages; only query task row if metadata wasn't pre-loaded
      const needsMeta = taskMetadata === undefined;
      const [messages, fetchedTaskData] = await Promise.all([
        repo.loadAllMessages(taskId),
        needsMeta ? repo.getTaskById(taskId) : undefined,
      ]);
      const resolvedMetadata = needsMeta
        ? ((fetchedTaskData?.metadata ?? null) as Record<string, unknown> | null)
        : taskMetadata;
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

      const checkpoint = loadCompactionCheckpoint(resolvedMetadata as TaskMetadata | null | undefined);

      return {
        uiMessages,
        compactionMap,
        assistantMessageId,
        oldAssistantMessage,
        checkpoint,
      };
    },

    async saveReceivedMessage(taskId: string, body: ReceivedMessageInput, currentMessageCount: number) {
      if ("message" in body) {
        const { message } = body;
        const parts = message.parts
          .filter((p): p is { type: "text"; text: string } => p.type === "text")
          .map((p) => ({ type: "text" as const, text: p.text ?? "" }));

        await repo.saveUserMessage(
          taskId,
          { ...message, parts: parts.length > 0 ? parts : [{ type: "text", text: "" }] },
          currentMessageCount,
        );
        log.info("inbound.user", { taskId, messageId: message.id });
      } else {
        const { messageId, toolInvocations } = body;
        if (messageId && toolInvocations.length) {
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
      compactedRounds?: { summarized: number; dropped: number },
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
      // lastStepTotalTokens + compactedRounds（计数）+ compactedToolIds / compactedStageIds（id 集合）
      // 共同描述上一轮末的压缩快照；次轮 prepareInitialMessages 的 per-round restoreRoundCompactions
      // 据此精确还原。
      const existingMeta = (taskData?.metadata ?? {}) as Record<string, unknown>;
      const lastStepTotalTokens = contextUsage?.totalTokens;
      const updatedMeta: Record<string, unknown> = { ...existingMeta };
      if (lastStepTotalTokens) {
        updatedMeta.lastStepTotalTokens = lastStepTotalTokens;
        updatedMeta.compactedRounds = compactedRounds ?? { summarized: 0, dropped: 0 };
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
