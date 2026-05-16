/**
 * 工具名称常量（前后端共享）
 *
 * 所有工具名称统一使用下划线命名法（snake_case）
 * 确保服务端定义、UI 配置和代码使用的一致性
 */

// ============================================================
// 核心工具（Core Tools）
// ============================================================

export const TOOL_NAME_ASK_USER_QUESTION = "ask_user_question" as const;
export const TOOL_NAME_WRITE_TODOS = "write_todos" as const;
export const TOOL_NAME_REFLECT = "reflect" as const;
export const TOOL_NAME_COMPLETE = "complete" as const;
export const TOOL_NAME_TASK = "task" as const;
export const TOOL_NAME_CONFIRM = "confirm" as const;
export const TOOL_NAME_VIEW_SKILL = "view_skill" as const;

// ============================================================
// 沙箱工具（Sandbox Tools）
// ============================================================

export const TOOL_NAME_LS = "ls" as const;
export const TOOL_NAME_READ_FILE = "read_file" as const;
export const TOOL_NAME_WRITE_FILE = "write_file" as const;
export const TOOL_NAME_EDIT_FILE = "edit_file" as const;
export const TOOL_NAME_GLOB = "glob" as const;
export const TOOL_NAME_GREP = "grep" as const;
export const TOOL_NAME_FILESYSTEM = "filesystem" as const;
export const TOOL_NAME_EXECUTE = "execute" as const;

// ============================================================
// 搜索工具（Search Tools）
// ============================================================

export const TOOL_NAME_TAVILY_SEARCH = "tavily_search" as const;
export const TOOL_NAME_EXA_PEOPLE_SEARCH = "exa_people_search" as const;
export const TOOL_NAME_EXA_COMPANY_SEARCH = "exa_company_search" as const;
export const TOOL_NAME_TOOL_SEARCH = "tool_search" as const;

// ============================================================
// 记忆工具（Memory Tools）
// ============================================================

/** Config key（tier allowedTools / TOOL_CONFIG_METAS 使用）*/
export const TOOL_NAME_MEMORY = "memory" as const;
/** 实际工具名（模型调用时使用）*/
export const TOOL_NAME_SAVE_MEMORY = "save_memory" as const;
export const TOOL_NAME_RECALL_MEMORY = "recall_memory" as const;

// ============================================================
// 看板工具（Kanban — single config key, 5 tool names）
// ============================================================

/** Config key (tier allowedTools / TOOL_CONFIG_METAS) */
export const TOOL_NAME_KANBAN = "kanban" as const;
export const TOOL_NAME_KANBAN_LIST_BOARDS = "kanban_list_boards" as const;
export const TOOL_NAME_KANBAN_GET_BOARD = "kanban_get_board" as const;
export const TOOL_NAME_KANBAN_CREATE_CARD = "kanban_create_card" as const;
export const TOOL_NAME_KANBAN_UPDATE_CARD = "kanban_update_card" as const;
export const TOOL_NAME_KANBAN_MOVE_CARD = "kanban_move_card" as const;

// ============================================================
// 浏览器工具（Browser Use — single tool with action discriminated union）
// ============================================================

/** Config key and tool name — single tool, action enum carries per-call intent */
export const TOOL_NAME_BROWSER = "browser" as const;

// ============================================================
// 团队工具（Agent Team Tools）
// ============================================================

/** Config key — one key controls all team tools */
export const TOOL_NAME_TEAM = "team" as const;

// ============================================================
// 等待续跑工具（Wait-and-Resume Tool — Case C, agent 调用以延后续跑同一 task）
// ============================================================

/** Config key + tool name — single tool, agent uses to pause then resume the task */
export const TOOL_NAME_WAIT_AND_RESUME = "wait_and_resume" as const;

// ============================================================
// 定时任务草稿工具（Draft Schedule — agent 提交草稿，用户在 chat 内 HITL 确认创建）
// ============================================================

/** Config key + tool name — agent proposes a recurring schedule, user approves inline */
export const TOOL_NAME_DRAFT_SCHEDULE = "draft_schedule" as const;

/**
 * Agent Team — 5 tools shared by Lead and Member.
 *
 * Role enforcement is INSIDE each tool's execute (throws on misuse), not via
 * separate Lead/Member tool sets. This keeps the tool block stable across the
 * team lifecycle so prompt-cache structure doesn't drift between roles.
 *
 *   team_create   — create team + spawn initial members (Lead-only at runtime)
 *   team_dissolve — tear down team + abort member streams (Lead-only at runtime)
 *   team_task     — discriminated union over write actions: create / claim / complete
 *                   (claim/complete are member-only; create is shared)
 *   team_status   — read a snapshot of team-wide state (members + tasks +
 *                   pendingMessages). Snapshot-only on both Lead and Member;
 *                   the cross-stream team-wake-bridge wakes the Lead when
 *                   member events warrant attention, so the in-stream
 *                   long-poll pattern (waitForChangeMs) is deprecated.
 *                   Separate from team_task because its scope is the whole team,
 *                   not a single task.
 *   team_mail     — send to member / broadcast (shared). Maps onto the
 *                   team_mail data model (async delivered communication
 *                   with from/to/readAt). The tool description still uses
 *                   "send a message" wording for natural LLM phrasing.
 */
export const TOOL_NAME_TEAM_CREATE = "team_create" as const;
export const TOOL_NAME_TEAM_DISSOLVE = "team_dissolve" as const;
export const TOOL_NAME_TEAM_TASK = "team_task" as const;
export const TOOL_NAME_TEAM_STATUS = "team_status" as const;
export const TOOL_NAME_TEAM_MAIL = "team_mail" as const;

// ============================================================
// 工具名称联合类型
// ============================================================

export type ToolName =
  | typeof TOOL_NAME_ASK_USER_QUESTION
  | typeof TOOL_NAME_WRITE_TODOS
  | typeof TOOL_NAME_REFLECT
  | typeof TOOL_NAME_COMPLETE
  | typeof TOOL_NAME_TASK
  | typeof TOOL_NAME_CONFIRM
  | typeof TOOL_NAME_VIEW_SKILL
  | typeof TOOL_NAME_LS
  | typeof TOOL_NAME_READ_FILE
  | typeof TOOL_NAME_WRITE_FILE
  | typeof TOOL_NAME_EDIT_FILE
  | typeof TOOL_NAME_GLOB
  | typeof TOOL_NAME_GREP
  | typeof TOOL_NAME_FILESYSTEM
  | typeof TOOL_NAME_EXECUTE
  | typeof TOOL_NAME_TAVILY_SEARCH
  | typeof TOOL_NAME_EXA_PEOPLE_SEARCH
  | typeof TOOL_NAME_EXA_COMPANY_SEARCH
  | typeof TOOL_NAME_TOOL_SEARCH
  | typeof TOOL_NAME_MEMORY
  | typeof TOOL_NAME_SAVE_MEMORY
  | typeof TOOL_NAME_RECALL_MEMORY
  | typeof TOOL_NAME_BROWSER
  | typeof TOOL_NAME_KANBAN
  | typeof TOOL_NAME_KANBAN_LIST_BOARDS
  | typeof TOOL_NAME_KANBAN_GET_BOARD
  | typeof TOOL_NAME_KANBAN_CREATE_CARD
  | typeof TOOL_NAME_KANBAN_UPDATE_CARD
  | typeof TOOL_NAME_KANBAN_MOVE_CARD
  | typeof TOOL_NAME_TEAM
  | typeof TOOL_NAME_TEAM_CREATE
  | typeof TOOL_NAME_TEAM_DISSOLVE
  | typeof TOOL_NAME_TEAM_TASK
  | typeof TOOL_NAME_TEAM_STATUS
  | typeof TOOL_NAME_TEAM_MAIL
  | typeof TOOL_NAME_WAIT_AND_RESUME
  | typeof TOOL_NAME_DRAFT_SCHEDULE;

// ============================================================
// 工具名称数组（用于验证和迭代）
// ============================================================

/**
 * 定义需要停止的工具名称，是工具名称的数组
 */
export const STOP_TOOL_NAMES: readonly ToolName[] = [TOOL_NAME_COMPLETE] as const;

/**
 * 核心工具集 — main-instructions.ts 中 Triage Rules / Delivery Strategy 硬编码引用的工具。
 * 每个 tier 的工具集必须包含全部核心工具，否则系统提示词的行为指令将无法被执行。
 */
export const CORE_TOOL_NAMES = [
  TOOL_NAME_CONFIRM,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_WRITE_TODOS,
  TOOL_NAME_COMPLETE,
] as const;

export type CoreToolName = (typeof CORE_TOOL_NAMES)[number];

/**
 * Subagent 排除的工具 — subagent 接收明确任务，不需要用户交互或递归 spawn。
 * - task: 防止递归 subagent 嵌套
 * - ask_user_question: subagent 不做澄清
 * - confirm: subagent 不需要确认
 */
export const SUBAGENT_EXCLUDED_TOOLS: ReadonlySet<string> = new Set([
  TOOL_NAME_TASK,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_CONFIRM,
]);

/**
 * Team member 排除的 config key — member 拿不到这些工具组。
 *
 * 注意:Lead-only 的 team 操作(create/dissolve、long-poll status)不在这里排除——
 * `team` config key 给到 member,然后由 team 工具内部按角色 throws 拦截(同一份工具集,
 * 保证 tool block 缓存稳定)。这里只排除"member 用了会出问题"的能力:
 *   - task: 防止 member 嵌套 spawn subagent
 *   - ask_user_question / confirm: member 没有用户对话通道
 */
export const TEAM_MEMBER_EXCLUDED_TOOLS: ReadonlySet<string> = new Set([
  TOOL_NAME_TASK,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_CONFIRM,
]);

// ============================================================
// 工具 Config Key 元数据（用于 Tier 配置 UI）
// ============================================================

export type ToolGroup = "core" | "system" | "advanced";

/**
 * 风险等级 — 目前仅标注高风险工具（会产生副作用、不可撤销、或成本不可控的能力）。
 * 未标注 = 普通工具（只读查询 / 内部流程控制等，无外部副作用）。
 */
export type ToolRiskLevel = "high";

export interface ToolConfigMeta {
  /** config key（对应 serverToolConfigs 的 key 和 tier_configs.allowed_tools 中的值） */
  key: string;
  /** 显示名称 */
  label: string;
  /** 简要描述 */
  description: string;
  /** 分组 */
  group: ToolGroup;
  /** Iconify icon ID（用于 UI 展示） */
  icon: string;
  /** 风险等级 — 仅标注 high，UI 上提示 admin 谨慎启用 */
  riskLevel?: ToolRiskLevel;
}

/**
 * 所有可分配给 tier 的工具 config key 元数据
 *
 * key 与 serverToolConfigs 注册表一一对应（排除 clarify_question 等兼容别名）。
 * 用于 Settings > Tier Config 的工具选择 UI。
 */
export const TOOL_CONFIG_METAS: readonly ToolConfigMeta[] = [
  {
    key: TOOL_NAME_ASK_USER_QUESTION,
    label: "Ask User",
    description: "Ask the user a clarifying question during a task",
    group: "core",
    icon: "mdi:chat-question-outline",
  },
  {
    key: TOOL_NAME_WRITE_TODOS,
    label: "Todo Planning",
    description: "Create and maintain a structured plan of todo items",
    group: "core",
    icon: "mdi:format-list-checks",
  },
  {
    key: TOOL_NAME_COMPLETE,
    label: "Task Completion",
    description: "Signal that the current task is finished",
    group: "core",
    icon: "mdi:check-circle-outline",
  },
  {
    key: TOOL_NAME_CONFIRM,
    label: "User Confirmation",
    description: "Ask the user to approve a proposed action before executing",
    group: "core",
    icon: "mdi:shield-check-outline",
  },
  {
    key: TOOL_NAME_FILESYSTEM,
    label: "File Access",
    description: "Read, write, list, and search files in the sandbox",
    group: "system",
    icon: "mdi:folder-outline",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_EXECUTE,
    label: "Shell Execution",
    description: "Run shell/terminal commands in the sandbox",
    group: "system",
    icon: "mdi:console",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_TAVILY_SEARCH,
    label: "Web Search",
    description: "Search the public web for up-to-date information",
    group: "system",
    icon: "mdi:search-web",
  },
  {
    key: TOOL_NAME_EXA_PEOPLE_SEARCH,
    label: "People Search",
    description: "Look up profiles and bios of specific people",
    group: "system",
    icon: "mdi:account-search-outline",
  },
  {
    key: TOOL_NAME_EXA_COMPANY_SEARCH,
    label: "Company Search",
    description: "Look up information about companies and organizations",
    group: "system",
    icon: "mdi:briefcase-search-outline",
  },
  {
    key: TOOL_NAME_TOOL_SEARCH,
    label: "Tool Search",
    description: "Discover and activate MCP tools on demand to save context window",
    group: "system",
    icon: "lucide:search-check",
  },
  {
    key: TOOL_NAME_REFLECT,
    label: "Self-Reflection",
    description: "Pause to evaluate the current approach and adjust the plan",
    group: "advanced",
    icon: "mdi:head-lightbulb-outline",
  },
  {
    key: TOOL_NAME_TASK,
    label: "Subagent",
    description: "Spawn subagents to handle isolated sub-tasks in parallel",
    group: "advanced",
    icon: "mdi:sitemap-outline",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_VIEW_SKILL,
    label: "View Skill",
    description: "View skill documentation on demand when a task needs it",
    group: "advanced",
    icon: "mdi:file-document-outline",
  },
  {
    key: TOOL_NAME_MEMORY,
    label: "Persistent Memory",
    description: "Save and recall memory across sessions",
    group: "advanced",
    icon: "mdi:brain",
  },
  {
    key: TOOL_NAME_KANBAN,
    label: "Kanban Boards",
    description:
      "Read and write typed-field kanban boards (e.g. HR Candidate Pipeline). Agent can list boards, read card schemas, create cards, update fields, and move cards across columns.",
    group: "advanced",
    icon: "mdi:view-column-outline",
  },
  {
    key: TOOL_NAME_BROWSER,
    label: "Browser Use (BUA)",
    description:
      "Enable BUA capability — agent can drive the user's logged-in Chrome via the built-in `browser` subagent (accessed via the `task` tool). Per-domain allowlist, time-scoped session, explicit consent required.",
    group: "system",
    icon: "mdi:web",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_TEAM,
    label: "Agent Team",
    description: "Spawn and coordinate a team of cooperating agents for complex multi-agent tasks",
    group: "advanced",
    icon: "mdi:account-group-outline",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_WAIT_AND_RESUME,
    label: "Wait and Resume",
    description:
      "Let the agent pause the current task for a delay (build/CI/external trigger) then automatically resume with a continuation prompt",
    group: "advanced",
    icon: "mdi:clock-time-four-outline",
  },
  {
    key: TOOL_NAME_DRAFT_SCHEDULE,
    label: "Draft Schedule",
    description:
      "Let the agent propose a recurring scheduled task; the user confirms in-chat before it is actually created",
    group: "advanced",
    icon: "mdi:calendar-plus",
  },
] as const;

export const TOOL_GROUPS: readonly ToolGroup[] = ["core", "system", "advanced"] as const;

/**
 * 组 ID → 用户可见的组标题（admin UI 的分组 headline）。
 * 用"能力视角"命名而不是工程师分类词。
 */
export const TOOL_GROUP_LABELS: Record<ToolGroup, string> = {
  core: "Flow Control",
  system: "Environment Access",
  advanced: "Advanced Capabilities",
};

// ============================================================
// Config key → tool names（单一事实源）
// ============================================================

/**
 * Config key 与模型实际调用的 tool name 之间的关系。
 *
 * 一个 config key 可以对外暴露多个 tool name（tool group，例如 `filesystem`
 * 组暴露 6 个 tool；`memory` 组暴露 `save_memory` + `recall_memory`）。
 *
 * 这是**唯一**的映射声明来源：
 * - backend 的 `registerToolNameMappings` 从它派生
 * - app 的 `clientToolConfigs` 一致性断言从它派生
 * - 修改任一方都必须改这里，避免 drift
 *
 * 新增 tool 时，key 必须在 TOOL_CONFIG_METAS 中有对应条目（启动期断言会校验）。
 */
export const TOOL_KEY_TO_NAMES: Record<string, readonly string[]> = {
  // Core
  [TOOL_NAME_ASK_USER_QUESTION]: [TOOL_NAME_ASK_USER_QUESTION],
  [TOOL_NAME_WRITE_TODOS]: [TOOL_NAME_WRITE_TODOS],
  [TOOL_NAME_COMPLETE]: [TOOL_NAME_COMPLETE],
  [TOOL_NAME_CONFIRM]: [TOOL_NAME_CONFIRM],
  // System — filesystem group: 6 tools → 1 config
  [TOOL_NAME_FILESYSTEM]: [
    TOOL_NAME_LS,
    TOOL_NAME_READ_FILE,
    TOOL_NAME_WRITE_FILE,
    TOOL_NAME_EDIT_FILE,
    TOOL_NAME_GREP,
    TOOL_NAME_GLOB,
  ],
  [TOOL_NAME_EXECUTE]: [TOOL_NAME_EXECUTE],
  [TOOL_NAME_TAVILY_SEARCH]: [TOOL_NAME_TAVILY_SEARCH],
  [TOOL_NAME_EXA_PEOPLE_SEARCH]: [TOOL_NAME_EXA_PEOPLE_SEARCH],
  [TOOL_NAME_EXA_COMPANY_SEARCH]: [TOOL_NAME_EXA_COMPANY_SEARCH],
  [TOOL_NAME_TOOL_SEARCH]: [TOOL_NAME_TOOL_SEARCH],
  // Advanced
  [TOOL_NAME_REFLECT]: [TOOL_NAME_REFLECT],
  [TOOL_NAME_TASK]: [TOOL_NAME_TASK],
  [TOOL_NAME_VIEW_SKILL]: [TOOL_NAME_VIEW_SKILL],
  [TOOL_NAME_MEMORY]: [TOOL_NAME_SAVE_MEMORY, TOOL_NAME_RECALL_MEMORY],
  [TOOL_NAME_BROWSER]: [TOOL_NAME_BROWSER],
  // Kanban — 5 tool names → 1 config key
  [TOOL_NAME_KANBAN]: [
    TOOL_NAME_KANBAN_LIST_BOARDS,
    TOOL_NAME_KANBAN_GET_BOARD,
    TOOL_NAME_KANBAN_CREATE_CARD,
    TOOL_NAME_KANBAN_UPDATE_CARD,
    TOOL_NAME_KANBAN_MOVE_CARD,
  ],
  // Agent Team — 5 tool names → 1 config key. Same set for Lead and Member;
  // role enforcement is via throws inside each tool's execute. status is its
  // own tool (not a team_task action) because its scope is team-wide and it's
  // the only read+blocking action — splitting keeps team_task purely write.
  [TOOL_NAME_TEAM]: [
    TOOL_NAME_TEAM_CREATE,
    TOOL_NAME_TEAM_DISSOLVE,
    TOOL_NAME_TEAM_TASK,
    TOOL_NAME_TEAM_STATUS,
    TOOL_NAME_TEAM_MAIL,
  ],
  [TOOL_NAME_WAIT_AND_RESUME]: [TOOL_NAME_WAIT_AND_RESUME],
  [TOOL_NAME_DRAFT_SCHEDULE]: [TOOL_NAME_DRAFT_SCHEDULE],
};

/**
 * 反向映射：tool name → config key。从 TOOL_KEY_TO_NAMES 派生，不要手写。
 */
export const TOOL_NAME_TO_KEY: Record<string, string> = Object.fromEntries(
  Object.entries(TOOL_KEY_TO_NAMES).flatMap(([key, names]) => names.map((name) => [name, key])),
);
