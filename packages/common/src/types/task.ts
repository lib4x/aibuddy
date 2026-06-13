/**
 * Task 类型定义
 */

import { z } from "zod";

// ============================================================================
// Task Metadata（DB task.metadata jsonb 列）
// ============================================================================

export const taskMetadataSchema = z.object({
  /**
   * 上一步 LLM 调用的 `step.usage.totalTokens` 快照(= inputTokens + outputTokens)。
   * 用途:next turn 启动时由 prepareInitialMessages 读取作为预算判断的输入。
   */
  prevStepTotalTokens: z.number().optional(),
  /**
   * In-flight turn(已开始未完成的 turn)内存状态 —— 跨 `agent.stream()` 调用续命用。
   *
   * 触发场景:HITL pause / abort+resume / crash 重启 / 进程迁移。turn 自然完成 → 清空。
   *
   * `toolCompactions`: stepRunner 内存 appliedByCallId 序列化(toolCallId → 压缩后的 ToolUIPart)。
   */
  inFlightTurn: z
    .object({
      toolCompactions: z.record(z.string(), z.unknown()),
    })
    .optional(),
});

export type TaskMetadata = z.infer<typeof taskMetadataSchema>;

// ============================================================================
// Token 使用量
// ============================================================================

/**
 * 聚合后的 Token 使用量统计
 */
export interface AggregatedUsage {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
}

/**
 * 任务状态
 */
export type TaskStatus = "submitted" | "streaming" | "ready" | "error";

/**
 * 批准模式 —— 控制 agent loadout 里"问人"工具的注入,按任务绑定(创建时定,之后不可变,
 * 和 model 同理:工具集是 prompt cache 前缀的一部分,中途增删会让缓存失效)。
 *
 * - `ask`  请求批准 —— 注入 `confirm` + `ask_user_question`:动手前确认 + 不清楚就追问。
 * - `auto` 替我审批 —— 只注入 `confirm`:仅在动手前确认,不主动追问澄清。
 * - `full` 完全访问 —— 都不注入:agent 永不暂停。
 *
 * null / 缺省(legacy task)按 `ask` 处理 —— 保持本特性之前的行为(两个工具都在 CORE_TOOL_KEYS)。
 */
export type TaskApprovalMode = "ask" | "auto" | "full";

/** 默认批准模式 —— 新任务与 legacy(null)都落到这里。 */
export const DEFAULT_APPROVAL_MODE: TaskApprovalMode = "ask";

/**
 * 任务终态(terminal verdict)—— 一轮 agent 执行落地时由 finalizeTurn 写入 task.lastFinishReason。
 * 只有任务不再 active 时才有值;active(运行中 / 等用户输入)期间为 null。
 *
 * - `completed` 自然完成(本轮结束且无未决 HITL)
 * - `failed`    本轮以 error 结束(AI SDK finishReason === "error")
 * - `aborted`   被用户 / admin 中止
 *
 * 派生用法见 admin task dashboard:active 期间的 running / awaiting_input 由
 * isActive + awaitingUserInputAt 现算,terminal 三态由本字段提供。
 */
export type TaskFinishReason = "completed" | "failed" | "aborted";

/**
 * 任务项信息
 */
export interface Task {
  id: string;
  title: string | null;
  createdAt: number;
  updatedAt: number;
  isRunning: boolean;
  isPinned: boolean;
  messageCount: number;
  usage?: AggregatedUsage;
  /** When non-null, this task was created by a fire of this Schedule. Drives UI badge. */
  scheduleId?: string | null;
  /** Epoch ms set when the task is parked in a HITL prompt waiting for user input.
   *  Drives the sidebar "needs input" badge. Null when not waiting. */
  awaitingUserInputAt?: number | null;
  /** Model (slug) the task is bound to — captured from the first message, then
   *  immutable. Drives the locked model selector in the composer. */
  modelSlug?: string | null;
  /** Approval mode the task is bound to — captured at create, then immutable.
   *  Drives the locked approval-mode selector in the composer. Null ⇒ default
   *  (`ask`). See {@link TaskApprovalMode}. */
  approvalMode?: TaskApprovalMode | null;
}

/**
 * 分组的任务列表
 */
export interface GroupedTasks {
  today: Task[];
  yesterday: Task[];
  thisWeek: Task[];
  older: Task[];
}

/**
 * 任务流状态
 */
export type TaskStreamStatus = "active" | "done" | "not_found";

/**
 * 创建任务返回数据
 */
export interface CreateTaskData {
  task: {
    id: string;
    title: string | null;
    createdAt: number;
    updatedAt: number;
    messageCount: number;
  };
  message: {
    id: string;
    role: "user" | "assistant";
    sequenceNumber: number;
    createdAt: number;
  };
}

/**
 * 任务详情（API 返回）
 */
export interface TaskDetail {
  id: string;
  userId: string;
  projectId?: string | null;
  title: string | null;
  messageCount: number;
  isActive: boolean;
  isPinned: boolean;
  createdAt: number;
  updatedAt: number;
  lastMessageAt?: number;
  scheduleId?: string | null;
  /** Epoch ms when the task entered HITL waiting state. Null when not waiting. */
  awaitingUserInputAt?: number | null;
  /** Model the task is bound to (slug + provider) — captured at create, then
   *  immutable. modelSlug drives the locked composer; both drive run-time
   *  resolution (desktop reads them here, server via TaskExecutionData). */
  modelSlug?: string | null;
  modelProvider?: string | null;
  /** Approval mode the task is bound to — captured at create, then immutable.
   *  Drives the loadout filter at run time (which "ask the human" tools get
   *  injected) and the locked composer selector. Null ⇒ default (`ask`). */
  approvalMode?: TaskApprovalMode | null;
  /** Terminal verdict written when the task lands in an inactive state
   *  (completed / failed / aborted). Null while the task is still active or for
   *  legacy rows that terminated before this column existed. See {@link TaskFinishReason}. */
  lastFinishReason?: TaskFinishReason | null;
}
