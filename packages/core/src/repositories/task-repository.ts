import type { LanguageModelUsage, UITool, UIToolInvocation } from "ai";

import type {
  AppMessagePart,
  AssistantMetadata,
  CreateTaskData,
  CreateTaskInput,
  MessageData,
  MessageFeedback,
  PlanningMode,
  TaskDetail,
  TaskFinishReason,
  TaskListPage,
  TaskListQuery,
  UpdateTaskInput,
} from "@aibuddy/common";
import type { ScenarioDescriptor } from "@aibuddy/tool";

import type { StepUsageData, SubagentRecord } from "../agent";

export interface TaskExecutionData {
  taskId: string;
  userId: string;
  messageCount: number;
  metadata: Record<string, unknown> | null;
  /** Model the task is bound to (slug + provider), captured at create. The
   *  orchestrator resolves the model from these — NOT from per-message metadata
   *  — so the model can't change across a task's turns. Null for legacy tasks. */
  modelSlug: string | null;
  modelProvider: string | null;
  /** Planning mode the task is bound to, captured at create. The orchestrator
   *  resolves which planning tool is injected from this — NOT per-message metadata.
   *  Null ⇒ default (`classic`) in buildAgentRuntime. */
  planningMode: PlanningMode | null;
  /** Knowledge-base document ids attached to the task, captured at create. The
   *  orchestrator scopes the knowledge subagent's visible docs to these — NOT
   *  per-message metadata. Null/empty ⇒ knowledge subagent not offered. */
  knowledgeIds: string[] | null;
}

export interface TaskCreateExtras {
  /** Tag this task as triggered by the given schedule. Forwarded into the task row. */
  scheduleId?: string;
  /**
   * Server-only: persist the run's scenario descriptor (`{ kind, bindings }`) onto the task row,
   * so EVERY turn / entry point (normal endpoint, reload, resume, worker) rehydrates the same
   * scenario instead of falling back to the base loadout. Not part of the HTTP create body.
   */
  scenario?: ScenarioDescriptor;
}

/** Reconciler 用的轻量视图 —— 只包含判断"是否僵尸"所需字段,避免拉全表。 */
export interface ActiveTaskSnapshot {
  id: string;
  userId: string;
  /** epoch ms,用于 Redis 不可用时的时间戳兜底判定。 */
  updatedAt: number;
}

export interface TaskRepository {
  // -- CRUD --
  /** Paginated task list, ordered pinned-first then by `updatedAt` desc. When
   *  `limit`/`offset` are omitted, returns every matching row. `total` is the
   *  filtered (pre-pagination) count. */
  list(userId: string, options?: TaskListQuery): Promise<TaskListPage>;
  get(userId: string, taskId: string): Promise<TaskDetail | null>;
  /** 查询全平台 isActive=true 的任务(给 reconciler 扫僵尸用)。不分用户。 */
  listActive(): Promise<ActiveTaskSnapshot[]>;
  create(userId: string, data: CreateTaskInput, extras?: TaskCreateExtras): Promise<CreateTaskData>;
  update(
    taskId: string,
    data: Partial<UpdateTaskInput> & {
      isActive?: boolean;
      /** Set to a Date / epoch ms to mark task as waiting for user input. Set to null to clear. */
      awaitingUserInputAt?: Date | number | null;
      /** Terminal verdict written when the task lands inactive. Pass null to clear
       *  (e.g. a task going back to active). Omit to leave unchanged. */
      lastFinishReason?: TaskFinishReason | null;
    },
  ): Promise<TaskDetail>;
  remove(taskId: string): Promise<void>;
  getMessages(taskId: string, options?: { limit?: number; afterSequence?: number }): Promise<MessageData[]>;
  /** Set or clear (`null`) the 👍/👎 feedback on a single message. Scoped by
   *  taskId so a caller can't touch another task's message row. */
  setMessageFeedback(taskId: string, messageId: string, feedback: MessageFeedback | null): Promise<void>;
  insertUserMessage(taskId: string, content: string, currentMessageCount: number): Promise<{ sequenceNumber: number }>;
  persistAssistantMessage(taskId: string, messageId: string, text: string, currentMessageCount: number): Promise<void>;
  updateTitle(taskId: string, title: string): Promise<void>;

  // -- Execution --
  getTaskForExecution(userId: string, taskId: string): Promise<TaskExecutionData | null>;
  getTaskById(taskId: string): Promise<TaskExecutionData | null>;
  loadAllMessages(taskId: string): Promise<MessageData[]>;
  /**
   * Upsert by `msg.id`. Returns `isNew: true` + the advanced `messageCount` when a
   * row was inserted; `isNew: false` + the unchanged count when an existing id was
   * updated in place. Callers appending multiple messages MUST advance their running
   * count only on `isNew` — otherwise updates-in-place inflate the count and leak gaps
   * into `sequenceNumber` (mirrors `upsertAssistantMessage`).
   */
  saveUserMessage(
    taskId: string,
    msg: { id: string; role: string; parts: AppMessagePart[]; metadata?: Record<string, unknown> },
    currentMessageCount: number,
  ): Promise<{ isNew: boolean; messageCount: number }>;
  updateToolInvocations(taskId: string, messageId: string, toolInvocations: UIToolInvocation<UITool>[]): Promise<void>;
  upsertAssistantMessage(
    taskId: string,
    messageId: string,
    parts: unknown[],
    metadata: Omit<AssistantMetadata, "totalUsage">,
    totalUsage: LanguageModelUsage | null,
    currentMessageCount: number,
  ): Promise<{ isNew: boolean; messageCount: number }>;
  updateTaskMetadata(taskId: string, metadata: Record<string, unknown>, messageCount: number): Promise<void>;
  saveTokenUsage(taskId: string, messageId: string, stepUsages: StepUsageData[]): Promise<void>;
  /** Persist per-step process telemetry to task_step_info. Fire-and-forget:
   *  implementations swallow + log errors so collection never breaks a turn. */
  saveStepInfo(taskId: string, messageId: string, steps: StepUsageData[]): Promise<void>;
  saveSubagentExecutions(
    taskId: string,
    userId: string,
    messageId: string,
    executions: SubagentRecord[],
  ): Promise<void>;
}
