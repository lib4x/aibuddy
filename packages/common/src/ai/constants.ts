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
export const TOOL_NAME_READ_SKILL = "read_skill" as const;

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
export const TOOL_NAME_RUN_CODE = "run_code" as const;

// ============================================================
// Tavily 工具（Tavily Tools）
// ============================================================

export const TOOL_NAME_TAVILY_SEARCH = "tavily_search" as const;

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
  | typeof TOOL_NAME_READ_SKILL
  | typeof TOOL_NAME_LS
  | typeof TOOL_NAME_READ_FILE
  | typeof TOOL_NAME_WRITE_FILE
  | typeof TOOL_NAME_EDIT_FILE
  | typeof TOOL_NAME_GLOB
  | typeof TOOL_NAME_GREP
  | typeof TOOL_NAME_FILESYSTEM
  | typeof TOOL_NAME_EXECUTE
  | typeof TOOL_NAME_RUN_CODE
  | typeof TOOL_NAME_TAVILY_SEARCH;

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

// ============================================================
// 工具 Config Key 元数据（用于 Tier 配置 UI）
// ============================================================

export type ToolGroup = "core" | "system" | "advanced";

export interface ToolConfigMeta {
  /** config key（对应 serverToolConfigs 的 key 和 tier_configs.allowed_tools 中的值） */
  key: string;
  /** 显示名称 */
  label: string;
  /** 分组 */
  group: ToolGroup;
}

/**
 * 所有可分配给 tier 的工具 config key 元数据
 *
 * key 与 serverToolConfigs 注册表一一对应（排除 clarify_question 等兼容别名）。
 * 用于 Settings > Tier Config 的工具选择 UI。
 */
export const TOOL_CONFIG_METAS: readonly ToolConfigMeta[] = [
  { key: TOOL_NAME_ASK_USER_QUESTION, label: "Ask User Question", group: "core" },
  { key: TOOL_NAME_WRITE_TODOS, label: "Write Todos", group: "core" },
  { key: TOOL_NAME_COMPLETE, label: "Complete", group: "core" },
  { key: TOOL_NAME_CONFIRM, label: "Confirm", group: "core" },
  { key: TOOL_NAME_REFLECT, label: "Reflect", group: "core" },
  { key: TOOL_NAME_TAVILY_SEARCH, label: "Web Search", group: "core" },
  { key: TOOL_NAME_FILESYSTEM, label: "Filesystem (ls, read, write, edit, grep, glob)", group: "system" },
  { key: TOOL_NAME_EXECUTE, label: "Shell Execute", group: "system" },
  { key: TOOL_NAME_RUN_CODE, label: "Run Code (Jupyter)", group: "system" },
  { key: TOOL_NAME_TASK, label: "Task (Sub-Agent)", group: "advanced" },
  { key: TOOL_NAME_READ_SKILL, label: "Read Skill", group: "advanced" },
] as const;

export const TOOL_GROUPS: readonly ToolGroup[] = ["core", "system", "advanced"] as const;
