import { readFile } from "node:fs/promises";
import { isToolUIPart } from "ai";
import type { LanguageModelUsage } from "ai";

import { isPathFilePart } from "@aibuddy/common";
import type {
  AppFilePart,
  AppMessage,
  AppMessagePart,
  AppToolPart,
  ArtifactContent,
  AssistantMetadata,
  CreateTaskData,
  CreateTaskInput,
  MessageData,
  MessageFeedback,
  ReceivedMessageInput,
  TaskDetail,
  TaskFinishReason,
  TaskListPage,
  TaskListQuery,
  UpdateTaskInput,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import { createSandbox } from "@aibuddy/sandbox";

import type { StepUsageData, SubagentRecord } from "../agent";
import type { TaskCreateExtras, TaskExecutionData, TaskRepository } from "../repositories/task-repository";
import { mergeUsage, splitAssistantMetadata } from "../utils/message-utils";

/**
 * 文本类产物预览的读取行数上限 —— 防止巨型 deliverable 撑爆响应 / IPC payload。
 */
const ARTIFACT_PREVIEW_MAX_LINES = 5000;

/**
 * 检测 assistant 消息末尾是否有未消化的 HITL 工具调用。
 *
 * 服务端仅 HITL 工具(askUserQuestion/confirm 等)没有 `execute` 函数,因此普通工具
 * 在 finalizeTurn 时不会停留在 `input-available` 状态。任何留在 `input-available`
 * 状态的工具都意味着 agent 已停下、等用户响应。
 */
function hasUnresolvedHitl(parts: readonly AppMessagePart[]): boolean {
  for (const part of parts) {
    if (!isToolUIPart(part)) continue;
    if ((part as AppToolPart & { state?: string }).state === "input-available") return true;
  }
  return false;
}

/**
 * 入站 user 消息落库前的 part 白名单：仅保留 text + path 型 file part。
 *
 * step-start / transient data part 不进库；file part 必须保留 `path`（+ 可选 uploadId），
 * 这样 agent-loop 的 `sanitizeFileParts` 能把它内联成 text 引用、沙箱里 seed 的字节也能被
 * `read_file` 读到。丢掉 file part 正是"任务附件上传成功却进不了模型"的根因。
 */
function pickPersistableUserParts(parts: readonly AppMessagePart[]): AppMessagePart[] {
  const picked = parts.flatMap(
    (
      p,
    ): (
      | AppFilePart
      | { type: "text"; text: string; providerMetadata?: Extract<AppMessagePart, { type: "text" }>["providerMetadata"] }
    )[] => {
      if (p.type === "text") {
        // Preserve providerMetadata — it carries our model-only markers (e.g. the job-coach
        // kickoff's hidden context snapshot). Rebuilding the part bare would drop the marker,
        // so the snapshot would then render in the user's bubble.
        return [
          { type: "text", text: p.text ?? "", ...(p.providerMetadata && { providerMetadata: p.providerMetadata }) },
        ];
      }
      if (isPathFilePart(p)) {
        return [
          {
            type: "file",
            path: p.path,
            filename: p.filename,
            mediaType: p.mediaType,
            ...(p.uploadId && { uploadId: p.uploadId }),
          },
        ];
      }
      return [];
    },
  );
  return picked as AppMessagePart[];
}

const log = getLogger("task-service");

export interface TaskServiceDeps {
  /**
   * Polymorphic sandbox-host access check for artifact endpoints. A `complete`
   * deliverable's `taskId` is really its **sandbox id**, which — in the chat
   * execution path — is a `chat_conversation.id`, not a `task.id` (see
   * chat-execution-service: `createSandbox({ id: convId })`). Task-table
   * ownership alone therefore 404s chat deliverables. When provided, artifact
   * access falls back to conversation membership before rejecting. Optional so
   * non-artifact task-service constructions (jobs, orchestrator) stay untouched.
   */
  verifyConversationAccess?: (userId: string, conversationId: string) => Promise<boolean>;
}

/**
 * Public contract of the task service — the stable surface both the server and
 * the desktop consume. Authored first; `createTaskService` must satisfy it (the
 * `: TaskService` return annotation enforces conformance at compile time).
 */
export interface TaskService {
  // ── CRUD ──
  list(userId: string, options?: TaskListQuery): Promise<TaskListPage>;
  get(userId: string, taskId: string): Promise<TaskDetail>;
  /** Authorize artifact read / download by sandbox-host id (task or conversation). Throws NOT_FOUND. */
  assertArtifactAccess(userId: string, hostId: string): Promise<void>;
  /** Read a `complete` deliverable's text content for panel preview (md / txt / code). */
  readArtifactContent(userId: string, taskId: string, path: string): Promise<ArtifactContent>;
  create(userId: string, data: CreateTaskInput, extras?: TaskCreateExtras): Promise<CreateTaskData>;
  update(userId: string, taskId: string, data: UpdateTaskInput): Promise<TaskDetail>;
  remove(userId: string, taskId: string): Promise<void>;
  getMessages(
    userId: string,
    taskId: string,
    options?: { limit?: number; afterSequence?: number },
  ): Promise<MessageData[]>;
  setMessageFeedback(
    userId: string,
    taskId: string,
    messageId: string,
    feedback: MessageFeedback | null,
  ): Promise<void>;
  abort(userId: string, taskId: string): Promise<void>;
  /** Record a terminal verdict for a turn that produced no assistant message to persist. */
  markTurnTerminal(taskId: string, finishReason: TaskFinishReason): Promise<void>;
  stream(userId: string, taskId: string, content: string): Promise<{ status: string; sequenceNumber: number }>;

  // ── Execution ──
  /** Load the task row needed to bind a turn (model / planning / knowledge) + authorize by owner. */
  getTaskForExecution(userId: string, taskId: string): Promise<TaskExecutionData | null>;
  /** Load all data needed to start an agent turn. */
  loadTaskData(taskId: string): Promise<{
    uiMessages: AppMessage[];
    assistantMessageId: string;
    oldAssistantMessage: AppMessage | undefined;
  }>;
  saveReceivedMessage(taskId: string, body: ReceivedMessageInput, currentMessageCount: number): Promise<void>;
  /** Append messages after the conversation's current tail (append-only, next sequenceNumber each). */
  appendMessages(taskId: string, messages: AppMessage[]): Promise<void>;
  finalizeTurn(
    taskId: string,
    assistantMessage: AppMessage,
    isAborted: boolean,
    oldAssistantMessage?: AppMessage,
    abortReason?: "user" | "shutdown",
  ): Promise<{
    roundUsage: LanguageModelUsage | null;
    lifecycle: { isActive: boolean; awaitingUserInputAt: number | null; finishReason: string | undefined };
  }>;
  saveExecutionRecords(
    taskId: string,
    userId: string,
    messageId: string,
    stepUsages: StepUsageData[],
    subagentRecords: SubagentRecord[],
  ): Promise<void>;
}

export function createTaskService(repo: TaskRepository, deps: TaskServiceDeps = {}): TaskService {
  async function assertOwnership(userId: string, taskId: string): Promise<TaskDetail> {
    const row = await repo.get(userId, taskId);
    if (!row) throw AppError.notFound("Task not found");
    return row;
  }

  /**
   * Authorize access to a sandbox host by id for artifact read / download.
   * The id may be a task id OR a chat conversation id (both are sandbox hosts,
   * keyed 1:1 to a workspace). Try task ownership first, then conversation
   * membership. Throws NOT_FOUND when the id belongs to neither.
   */
  async function assertArtifactAccess(userId: string, hostId: string): Promise<void> {
    if (await repo.get(userId, hostId)) return;
    if (deps.verifyConversationAccess && (await deps.verifyConversationAccess(userId, hostId))) return;
    throw AppError.notFound("Artifact not found");
  }

  return {
    // ── CRUD ──

    async list(userId: string, options?: TaskListQuery): Promise<TaskListPage> {
      return repo.list(userId, options);
    },

    async get(userId: string, taskId: string): Promise<TaskDetail> {
      return assertOwnership(userId, taskId);
    },

    /** Authorize artifact read / download by sandbox-host id (task or conversation). Throws NOT_FOUND. */
    assertArtifactAccess,

    /**
     * 读 `complete` 交付物的文本内容用于面板预览(md / txt / code)。二进制类型
     * (xlsx / pdf / 图片)走下载路由,不走这里。鉴权 + 越权拦截 → 重建任务沙箱 →
     * getFileInfo 定位真实路径(越界路径被 resolvePath 回退到目录,type !== "file" 拦掉)
     * → node fs 读已解析路径 → 按行截断。server 路由与 desktop handler 共用此一份实现。
     */
    async readArtifactContent(userId: string, taskId: string, path: string): Promise<ArtifactContent> {
      await assertArtifactAccess(userId, taskId);

      const sandbox = await createSandbox({ id: taskId }).ensureReady();
      const info = await sandbox.getFileInfo(path);
      log.info("artifact.read", {
        taskId,
        requestedPath: path,
        workspace: sandbox.workspace,
        found: !!info,
        resolvedPath: info?.path,
        type: info?.type,
      });
      if (!info || info.type !== "file") {
        throw AppError.notFound("Artifact not found");
      }

      // 读已解析的真实路径(info.path),用 node fs(utf8)而非 sandbox.readFile
      // (后者按行切片会损坏内容);按行截断防止巨型产物撑爆响应。
      const raw = await readFile(info.path, "utf8");
      const lines = raw.split("\n");
      const truncated = lines.length > ARTIFACT_PREVIEW_MAX_LINES;
      return {
        path,
        content: truncated ? lines.slice(0, ARTIFACT_PREVIEW_MAX_LINES).join("\n") : raw,
        truncated,
      };
    },

    async create(userId: string, data: CreateTaskInput, extras?: TaskCreateExtras): Promise<CreateTaskData> {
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

    async setMessageFeedback(
      userId: string,
      taskId: string,
      messageId: string,
      feedback: MessageFeedback | null,
    ): Promise<void> {
      await assertOwnership(userId, taskId);
      await repo.setMessageFeedback(taskId, messageId, feedback);
      log.info("task.message.feedback", { taskId, messageId, feedback });
    },

    async abort(userId: string, taskId: string): Promise<void> {
      await assertOwnership(userId, taskId);
      // 中断时一并清掉 HITL 等待标记 —— 任务已停,无须再等
      await repo.update(taskId, { isActive: false, awaitingUserInputAt: null, lastFinishReason: "aborted" });
      log.info("task.aborted", { taskId, userId });
    },

    /**
     * Record a terminal verdict for a turn that produced NO assistant message to
     * persist (e.g. aborted during setup / before first output). `finalizeTurn`
     * early-returns in that case, so without this the task would linger
     * `isActive=true` until the reconciler. System path (the run itself), so no
     * ownership check; writes only the task-row terminal state, no message.
     */
    async markTurnTerminal(taskId: string, finishReason: TaskFinishReason): Promise<void> {
      await repo.update(taskId, { isActive: false, awaitingUserInputAt: null, lastFinishReason: finishReason });
      log.info("task.turn_terminal", { taskId, finishReason });
    },

    async stream(userId: string, taskId: string, content: string): Promise<{ status: string; sequenceNumber: number }> {
      const task = await assertOwnership(userId, taskId);
      const { sequenceNumber } = await repo.insertUserMessage(taskId, content, task.messageCount);
      return { status: "submitted", sequenceNumber };
    },

    // ── Execution ──

    async getTaskForExecution(userId: string, taskId: string): Promise<TaskExecutionData | null> {
      return repo.getTaskForExecution(userId, taskId);
    },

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
      })) as AppMessage[];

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
        const parts = pickPersistableUserParts(message.parts);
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
     * 按顺序把消息追加到对话当前末尾之后。
     *
     * 通用 + 仅追加(每行落到下一个 `sequenceNumber`)。供 compaction2 的 turn 末持久化用:
     * 追加 `[boundary(meta), summary(user)]` —— raw 历史原样不动,boundary 只是加载游标。
     */
    async appendMessages(taskId: string, messages: AppMessage[]): Promise<void> {
      if (messages.length === 0) return;
      const taskData = await repo.getTaskById(taskId);
      let count = taskData?.messageCount ?? 0;
      for (const m of messages) {
        const { isNew, messageCount } = await repo.saveUserMessage(
          taskId,
          {
            id: m.id,
            role: m.role,
            parts: (m.parts ?? []) as AppMessagePart[],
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
      assistantMessage: AppMessage,
      isAborted: boolean,
      oldAssistantMessage?: AppMessage,
      abortReason: "user" | "shutdown" = "user",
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
      const parts = (assistantMessage.parts ?? []) as AppMessagePart[];
      const awaitingHitl = !aborted && !errored && hasUnresolvedHitl(parts);

      // 跨轮 metadata 不再承载任何 compaction 状态:工具压缩态在 durable store
      // (task_tool_compaction),prefix 每 turn 由 buildTurnInput 重建,token 锚点也不
      // 跨 turn 传。但这里只更新 messageCount,不能把整列清成 {}——那会连带抹掉本路径
      // 不拥有的字段(将来若有非 compaction 的 task.metadata 字段就被静默丢失)。保留
      // 既有 metadata(与 appendMessages 一致);废弃的旧 compaction 残留键无人读取,留着无害。
      await repo.updateTaskMetadata(taskId, (taskData?.metadata ?? {}) as Record<string, unknown>, runningMsgCount);

      // 终结态判定 —— 一次回合结束时,任务要么"仍在运行/等用户回复"(active),要么"已落地"(inactive)
      // - aborted/errored:终态,isActive=false
      // - awaitingHitl:agent 暂停等用户响应 → isActive=true(任务未终结),写 awaitingUserInputAt
      // - 其余(自然完成):本轮结束且无 HITL → isActive=false,清掉 awaiting
      // 这样 isActive 始终精确反映"此任务此刻是否仍在生命周期中",不会跨任务污染。
      const stillActive = awaitingHitl;
      const awaitingAtMs = awaitingHitl ? Date.now() : null;
      // 终态裁决落库 —— 仅在任务真正落地(!stillActive)时写;active 期间留 null。
      // admin dashboard 据此区分 completed / failed / aborted,而非把所有 isActive=false 折成一桶。
      const lastFinishReason = stillActive
        ? null
        : aborted
          ? abortReason === "shutdown"
            ? "interrupted"
            : "aborted"
          : errored
            ? "failed"
            : "completed";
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
      subagentRecords: SubagentRecord[],
    ) {
      await Promise.all([
        stepUsages.length > 0 ? repo.saveTokenUsage(taskId, messageId, stepUsages) : undefined,
        // Per-step process telemetry → task_step_info. Same payload as token usage,
        // richer columns. Fire-and-forget: the repo impl swallows + logs errors.
        stepUsages.length > 0 ? repo.saveStepInfo(taskId, messageId, stepUsages) : undefined,
        subagentRecords.length > 0
          ? repo.saveSubagentExecutions(taskId, userId, messageId, subagentRecords)
          : undefined,
      ]);
    },
  };
}
