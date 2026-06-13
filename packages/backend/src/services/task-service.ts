import { isToolUIPart } from "ai";

import type {
  AssistantMetadata,
  CreateTaskData,
  CreateTaskInput,
  MessageData,
  ReceivedMessageInput,
  Task,
  TaskDetail,
  UpdateTaskInput,
  ZapvolMessage,
  ZapvolMessagePart,
  ZapvolToolPart,
} from "@zapvol/common";

import type { StepUsageData, SubagentExecution } from "../agent/types";
import { AppError } from "../app-error";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";
import type { TaskRepository } from "../repositories/task-repository";
import { mergeUsage, splitAssistantMetadata } from "../utils/message-utils";

/**
 * 检测 assistant 消息末尾是否有未消化的 HITL 工具调用。
 *
 * 服务端仅 HITL 工具(askUserQuestion/confirm 等)没有 `execute` 函数,因此普通工具
 * 在 finalizeTurn 时不会停留在 `input-available` 状态。任何留在 `input-available`
 * 状态的工具都意味着 agent 已停下、等用户响应。
 */
function hasUnresolvedHitl(parts: readonly ZapvolMessagePart[]): boolean {
  for (const part of parts) {
    if (!isToolUIPart(part)) continue;
    if ((part as ZapvolToolPart & { state?: string }).state === "input-available") return true;
  }
  return false;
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
      // 中断时一并清掉 HITL 等待标记 —— 任务已停,无须再等
      await repo.update(taskId, { isActive: false, awaitingUserInputAt: null, lastFinishReason: "aborted" });
      log.info("task.aborted", { taskId, userId });
    },

    async stream(userId: string, taskId: string, content: string): Promise<{ status: string; sequenceNumber: number }> {
      const task = await assertOwnership(userId, taskId);
      const { sequenceNumber } = await repo.insertUserMessage(taskId, content, task.messageCount);
      return { status: "submitted", sequenceNumber };
    },

    // ── Execution ──

    /**
     * Load all data needed to start an agent turn.
     *
     * Metadata is no longer read here — the per-turn prefix is rebuilt by buildTurnInput
     * from `task_compaction`, and tool-compaction state lives in the durable store, so a
     * turn start needs only the raw message stream.
     *
     * @param taskId Task ID
     */
    async loadTaskData(taskId: string) {
      const messages = await repo.loadAllMessages(taskId);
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

      return {
        uiMessages,
        assistantMessageId,
        oldAssistantMessage,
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
    /**
     * 按顺序把消息追加到对话当前末尾之后。
     *
     * 通用 + 仅追加(每行落到下一个 `sequenceNumber`)。供 compaction2 的 turn 末持久化用:
     * 追加 `[boundary(meta), summary(user)]` —— raw 历史原样不动,boundary 只是加载游标。
     */
    async appendMessages(taskId: string, messages: ZapvolMessage[]): Promise<void> {
      if (messages.length === 0) return;
      const taskData = await repo.getTaskById(taskId);
      let count = taskData?.messageCount ?? 0;
      for (const m of messages) {
        const { isNew, messageCount } = await repo.saveUserMessage(
          taskId,
          {
            id: m.id,
            role: m.role,
            parts: (m.parts ?? []) as ZapvolMessagePart[],
            metadata: m.metadata as Record<string, unknown> | undefined,
          },
          count,
        );
        // 只在真正插入新行时推进 count；命中已存在 id(原地更新)不动 sequence，
        // 否则 messageCount 虚高、后续 sequenceNumber 跳号。
        if (isNew) count = messageCount;
      }
      await repo.updateTaskMetadata(taskId, (taskData?.metadata ?? {}) as Record<string, unknown>, count);
    },

    async finalizeTurn(
      taskId: string,
      assistantMessage: ZapvolMessage,
      isAborted: boolean,
      oldAssistantMessage?: ZapvolMessage,
    ) {
      const metadata = (assistantMessage.metadata ?? {}) as AssistantMetadata;

      // 累加 token 用量:当前轮 + 上一轮(断点续传场景)
      if (metadata.totalUsage && oldAssistantMessage) {
        const prevUsage = (oldAssistantMessage.metadata as AssistantMetadata | undefined)?.totalUsage;
        if (prevUsage) metadata.totalUsage = mergeUsage(prevUsage, metadata.totalUsage);
      }

      if (isAborted) {
        metadata.aborted = true;
        metadata.completedAt ??= Date.now();
      }

      const { metadata: restMetadata, totalUsage } = splitAssistantMetadata(metadata);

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
      const runningMsgCount = isNew ? messageCount : currentCount;

      // HITL 检测 —— 决定本轮结束后任务是否仍 active(等用户响应)。
      const aborted = isAborted || metadata.aborted === true;
      const errored = metadata.finishReason === "error";
      const parts = (assistantMessage.parts ?? []) as ZapvolMessagePart[];
      const awaitingHitl = !aborted && !errored && hasUnresolvedHitl(parts);

      // 跨轮 metadata 不再承载压缩状态:工具压缩态在 durable store(task_tool_compaction),
      // prefix 每 turn 由 buildTurnInput 重建,token 锚点也不再跨 turn 传。这里只清掉历史残留字段。
      const existingMeta = (taskData?.metadata ?? {}) as Record<string, unknown>;
      const updatedMeta: Record<string, unknown> = { ...existingMeta };
      delete updatedMeta.compactedToolIds;
      delete updatedMeta.compactedStageIds;
      delete updatedMeta.compactedRounds;
      delete updatedMeta.currentTurn;
      delete updatedMeta.prevTurn;
      delete updatedMeta.inFlightTurn; // legacy — tool compaction state now in the durable store
      delete updatedMeta.prevStepTotalTokens; // legacy — token anchor no longer carried across turns
      await repo.updateTaskMetadata(taskId, updatedMeta, runningMsgCount);

      // 终结态判定 —— 一次回合结束时,任务要么"仍在运行/等用户回复"(active),要么"已落地"(inactive)
      // - aborted/errored:终态,isActive=false
      // - awaitingHitl:agent 暂停等用户响应 → isActive=true(任务未终结),写 awaitingUserInputAt
      // - 其余(自然完成):本轮结束且无 HITL → isActive=false,清掉 awaiting
      // 这样 isActive 始终精确反映"此任务此刻是否仍在生命周期中",不会跨任务污染。
      const stillActive = awaitingHitl;
      const awaitingAtMs = awaitingHitl ? Date.now() : null;
      // 终态裁决落库 —— 仅在任务真正落地(!stillActive)时写;active 期间留 null。
      // admin dashboard 据此区分 completed / failed / aborted,而非把所有 isActive=false 折成一桶。
      const lastFinishReason = stillActive ? null : aborted ? "aborted" : errored ? "failed" : "completed";
      await repo.update(taskId, {
        isActive: stillActive,
        awaitingUserInputAt: awaitingAtMs,
        lastFinishReason,
      });

      log.info("assistant.saved", {
        taskId,
        messageId: assistantMessage.id,
        msgCount: runningMsgCount,
        isNew,
        isActive: stillActive,
        awaitingUserInput: awaitingHitl,
      });
      return {
        roundUsage: totalUsage,
        // Lifecycle outcome —— 调用方(orchestrator / desktop handler)据此发推送
        lifecycle: {
          isActive: stillActive,
          awaitingUserInputAt: awaitingAtMs,
          finishReason: metadata.finishReason,
        },
      };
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
        // Per-step process telemetry → task_step_info. Same payload as token usage,
        // richer columns. Fire-and-forget: the repo impl swallows + logs errors.
        stepUsages.length > 0 ? repo.saveStepInfo(taskId, messageId, stepUsages) : undefined,
        subagentExecutions.length > 0
          ? repo.saveSubagentExecutions(taskId, userId, messageId, subagentExecutions)
          : undefined,
      ]);
    },
  };
}

export type TaskService = ReturnType<typeof createTaskService>;
