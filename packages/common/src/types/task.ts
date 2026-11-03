/**
 * Task 类型定义
 */

// ============================================================================
// Token 使用量
// ============================================================================

/**
 * 聚合后的 Token 使用量统计
 */
export interface AggregatedUsage {
  /** Total input tokens = fresh(no-cache) + cacheRead + cacheWrite (AI SDK reports the sum here). */
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  /** Cache-read (hit) tokens — a subset of inputTokens. */
  cachedInputTokens: number;
  /** Cache-write (creation) tokens — a subset of inputTokens. Needed to price input correctly. */
  cacheWriteTokens: number;
  reasoningTokens: number;
}

/**
 * 任务的压缩预算快照 —— agentLoop 起手实测 system / tools token + 模型窗口后,经
 * `computeBudget` 得到的本任务阈值线。append-on-change(模型 / 工具集变化才追加新行),
 * admin 详情页取**最新一条**,把每步 inputTokens 对照 `trigger` 线,判断任务是否在
 * "逼近压缩 / 频繁压缩"的不健康路径上。
 *
 * legacy 任务(本特性落地前结束的)无快照 → 详情页 `budget` 为 null。
 */
export interface TaskBudgetSnapshot {
  /** 模型上下文窗口 (tokens) —— 天花板。 */
  contextWindow: number;
  /** 实测 system prompt 开销 (tokens)。整份 prompt 的固定组成,不从 wEff 扣(见 wEff)。 */
  instructionsTokens: number;
  /** 实测工具定义开销 (tokens)。整份 prompt 的固定组成,不从 wEff 扣(见 wEff)。 */
  toolsTokens: number;
  /** 有效可用空间 = contextWindow − OUTPUT_RESERVED(窗口口径:overhead 不扣 —— 它已折在实测锚 predictedTokens
   *  里,门槛/trigger 与实测输入同在"整份 prompt"空间比较,再扣即双扣)。 */
  wEff: number;
  /** 触发压缩阈值 (tokens) —— 整份 prompt 输入(含 overhead)越过即压缩;= wEff × TRIGGER_RATIO。 */
  trigger: number;
  /** 压缩停止线 (tokens, < trigger;hysteresis 防颠簸)。 */
  stop: number;
  /** 快照时绑定的模型 id(`provider:slug` / gateway id)。null ⇒ 未知。 */
  modelId: string | null;
  /** 实测时间 (epoch ms)。 */
  measuredAt: number;
}

/**
 * 单个工具的最终定义 —— 就是本轮真正发给模型的那份:名字 + 描述 + 输入 JSON Schema
 * (AI SDK `tool.inputSchema.jsonSchema` 的 wire-format,含 MCP 工具)。`inputSchema` 用
 * `unknown` 装原样 JSON Schema(结构随工具而异),前端格式化展示。
 */
export interface LoadoutTool {
  name: string;
  /** 工具描述(进 system 段那份)。null ⇒ 无描述。 */
  description: string | null;
  /** 输入参数的 JSON Schema(模型看到的那份)。null ⇒ 解析不到(如个别 MCP 工具)。 */
  inputSchema: unknown | null;
}

/**
 * 任务 loadout —— 本轮实际喂给模型的 system prompt 原文 + 工具最终定义,取自最新一条 `task_budget`
 * 快照(内容与 budget 数字同点落库,但走独立 lazy 读路径:内容体量大,不塞进基础详情 payload,
 * 由 admin 详情页的 Loadout tab 按需拉取)。字段为 null ⇒ legacy 快照(本特性落地前记录)或该任务尚无快照。
 */
export interface TaskLoadout {
  /** 组装后 flatten 的 system prompt 原文(instructionsTokens 背后的内容)。 */
  instructions: string | null;
  /** 模型可见的工具最终定义(名字 + 描述 + schema;含 MCP;toolsTokens 背后的内容)。 */
  tools: LoadoutTool[] | null;
  /** system prompt 的实测 token 开销(与 `instructions` 同行同源;展示按 token 而非字符)。null ⇒ 无快照。 */
  instructionsTokens: number | null;
  /** 工具定义的实测 token 开销(与 `tools` 同行同源)。null ⇒ 无快照。 */
  toolsTokens: number | null;
}

/**
 * 任务状态
 */
export type TaskStatus = "submitted" | "streaming" | "ready" | "error";

/**
 * 规划模式 —— 选择任务用哪一套规划工具,按任务绑定(创建时定,之后不可变;和 model
 * 同理,工具集是 prompt cache 前缀的一部分,中途切换会让缓存失效)。三选一:
 *
 * - `classic`   经典 `write_todos`:整表 todos + 服务端合并纠偏 + status 状态机。
 * - `metronome` `plan` + `advance`:服务端持有 pointer,一次一拍 + evidence,非法状态不可表达。
 * - `none`      不注入任何规划工具:agent 直接执行、不做结构化规划(见 {@link selectPlanningTool})。
 *
 * null / 缺省(legacy task)落到 {@link DEFAULT_PLANNING_MODE}(现为 `none`)。
 */
export type PlanningMode = "classic" | "metronome" | "none";

/** 默认规划模式 —— 新任务(composer 未改选)与 legacy(null)都落到这里。none(不注入规划工具)
 *  为默认:多数任务是直接执行,不必背上结构化规划的开销;需要时用户 / scenario 再显式选 classic /
 *  metronome。未显式指定 planningMode 的主 agent / 任务 / 团队成员都走它。注意:服务端创建的
 *  scenario / coach 任务另有 app_setting 的 defaultPlanningMode(默认 metronome),不受此常量影响。 */
export const DEFAULT_PLANNING_MODE: PlanningMode = "none";

/**
 * 任务终态(terminal verdict)—— 一轮 agent 执行落地时由 finalizeTurn 写入 task.lastFinishReason。
 * 只有任务不再 active 时才有值;active(运行中 / 等用户输入)期间为 null。
 *
 * - `completed`   自然完成(本轮结束且无未决 HITL)
 * - `failed`      本轮以 error 结束(AI SDK finishReason === "error")
 * - `aborted`     被用户 / admin 主动中止
 * - `interrupted` 被服务器优雅停机(滚动升级 / 部署)打断 —— 半成品 turn 已落库,
 *                 与 `aborted` 分开以免部署 churn 污染用户中止指标
 *
 * 派生用法见 admin task dashboard:active 期间的 running / awaiting_input 由
 * isActive + awaitingUserInputAt 现算,terminal 三态由本字段提供。
 */
export type TaskFinishReason = "completed" | "failed" | "aborted" | "interrupted";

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
  /** Planning mode the task is bound to — captured at create, then immutable.
   *  Drives the locked planning-mode selector in the composer. Null ⇒ default
   *  (`classic`). See {@link PlanningMode}. */
  planningMode?: PlanningMode | null;
  /** Knowledge-base document ids attached to the task — captured at create, then
   *  immutable. Scopes the knowledge subagent's visible set. Null/empty ⇒ no KB. */
  knowledgeIds?: string[] | null;
}

/**
 * Artifact 文本内容 —— `complete` 工具交付物的预览读取结果。
 * 仅用于可文本化的产物(md / txt / code);二进制(xlsx / pdf / 图片)走 /artifact
 * 下载,不走这里。`truncated` 在文件超过读取上限时为 true,UI 据此提示"仅预览前 N 行"。
 */
export interface ArtifactContent {
  /** workspace-absolute 路径,回显请求路径 */
  path: string;
  /** 文件文本内容(UTF-8) */
  content: string;
  /** content 是否因超限被截断 */
  truncated: boolean;
}

/**
 * 任务列表查询参数 —— 分页 + 项目过滤。`limit`/`offset` 均省略时返回全部
 * (向后兼容)。列表按 置顶优先、再按 updatedAt 倒序 排列,所以置顶任务永远不会
 * 因为分页窗口而掉出侧边栏。
 */
export interface TaskListQuery {
  projectId?: string;
  /** 每页条数;省略 ⇒ 不限制。 */
  limit?: number;
  /** 跳过的条数(分页偏移);省略 ⇒ 0。 */
  offset?: number;
}

/**
 * 分页任务列表返回 —— `items` 是当前页,`total` 是过滤后(未分页)的总数,
 * 供侧边栏判断"是否还有更多"和列表页翻页用。
 */
export interface TaskListPage {
  items: Task[];
  total: number;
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
  /** Planning mode the task is bound to — captured at create, then immutable.
   *  Drives which planning tool is injected at run time (classic write_todos vs
   *  metronome plan/advance) and the locked composer selector. Null ⇒ `classic`. */
  planningMode?: PlanningMode | null;
  /** Knowledge-base document ids the task is bound to — captured at create, then
   *  immutable. Drives the locked (read-only) knowledge display in the composer. */
  knowledgeIds?: string[] | null;
  /** Terminal verdict written when the task lands in an inactive state
   *  (completed / failed / aborted). Null while the task is still active or for
   *  legacy rows that terminated before this column existed. See {@link TaskFinishReason}. */
  lastFinishReason?: TaskFinishReason | null;
}

/** Actual task debits. A ledger snapshot is not a settlement guarantee. */
export interface TaskCreditSummary {
  consumed: number;
  transactionCount: number;
  isActive: boolean;
}

export type TaskRatingReason = "inaccurate" | "incomplete" | "slow" | "unusable";
export interface TaskRating {
  score: number;
  reasons: TaskRatingReason[];
  comment: string;
  executionId: string | null;
  messageId: string | null;
  allowTaskDataUsage: boolean;
  ratedExecutionEndedAt: number;
  updatedAt: number;
}
export interface TaskOverview extends TaskCreditSummary {
  executionDurationMs: number | null;
  measuredAt: number;
  isExecuting: boolean;
  timingPartial: boolean;
  latestCompletedExecutionId: string | null;
  latestCompletedMessageId: string | null;
  canRate: boolean;
  rating: TaskRating | null;
}
