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
export const TOOL_NAME_LOAD_SKILL = "load_skill" as const;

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
  | typeof TOOL_NAME_LOAD_SKILL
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
  | typeof TOOL_NAME_EXA_COMPANY_SEARCH;

// ============================================================
// 工具名称数组（用于验证和迭代）
// ============================================================

/**
 * 定义需要停止的工具名称，是工具名称的数组
 */
export const STOP_TOOL_NAMES: readonly ToolName[] = [TOOL_NAME_COMPLETE] as const;

/**
 * 核心工具集 — main-prompt.md 中 Triage Rules / Delivery Strategy 硬编码引用的工具。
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

// ============================================================
// 工具 Config Key 元数据（用于 Tier 配置 UI）
// ============================================================

export type ToolGroup = "core" | "system" | "advanced";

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
    description: "Ask the user a question",
    group: "core",
    icon: "mdi:chat-question-outline",
  },
  {
    key: TOOL_NAME_WRITE_TODOS,
    label: "Write Todos",
    description: "Create structured todo lists",
    group: "core",
    icon: "mdi:format-list-checks",
  },
  {
    key: TOOL_NAME_COMPLETE,
    label: "Complete",
    description: "Signal task completion",
    group: "core",
    icon: "mdi:check-circle-outline",
  },
  {
    key: TOOL_NAME_CONFIRM,
    label: "Confirm",
    description: "Ask user for confirmation",
    group: "core",
    icon: "mdi:help-circle-outline",
  },
  {
    key: TOOL_NAME_FILESYSTEM,
    label: "Filesystem",
    description: "Read, write, list, and delete files",
    group: "system",
    icon: "mdi:folder-outline",
  },
  {
    key: TOOL_NAME_EXECUTE,
    label: "Shell Execute",
    description: "Run shell commands",
    group: "system",
    icon: "mdi:console",
  },
  {
    key: TOOL_NAME_TAVILY_SEARCH,
    label: "Web Search",
    description: "Search the web for information",
    group: "system",
    icon: "mdi:web",
  },
  {
    key: TOOL_NAME_EXA_PEOPLE_SEARCH,
    label: "People Search",
    description: "Search for people profiles",
    group: "system",
    icon: "mdi:account-search",
  },
  {
    key: TOOL_NAME_EXA_COMPANY_SEARCH,
    label: "Company Search",
    description: "Search for company information",
    group: "system",
    icon: "mdi:domain",
  },
  {
    key: TOOL_NAME_REFLECT,
    label: "Reflect",
    description: "Self-reflect on approach",
    group: "advanced",
    icon: "mdi:head-lightbulb-outline",
  },
  {
    key: TOOL_NAME_TASK,
    label: "Sub-Agent",
    description: "Spawn sub-agents for complex tasks",
    group: "advanced",
    icon: "mdi:account-network-outline",
  },
  {
    key: TOOL_NAME_LOAD_SKILL,
    label: "Load Skill",
    description: "Load skill documentation",
    group: "advanced",
    icon: "mdi:book-open-variant",
  },
] as const;

export const TOOL_GROUPS: readonly ToolGroup[] = ["core", "system", "advanced"] as const;
