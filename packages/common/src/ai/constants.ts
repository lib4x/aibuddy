/**
 * 工具名称常量（前后端共享）
 *
 * 所有工具名称统一使用下划线命名法（snake_case）
 * 确保服务端定义、UI 配置和代码使用的一致性
 */

import type { PlanningMode } from "../types/task";

// ============================================================
// 核心工具（Core Tools）
// ============================================================

export const TOOL_NAME_ASK_USER_QUESTION = "ask_user_question" as const;
/** Classic planning — config key + tool name (full-list todos, server merge/correct). */
export const TOOL_NAME_WRITE_TODOS = "write_todos" as const;
/** Metronome planning — config key exposing two tool names: `plan` + `advance`. */
export const TOOL_NAME_PLANNING = "planning" as const;

/** The two planning config keys — a task runs exactly one of them (see {@link selectPlanningTool}). */
export const PLANNING_TOOL_KEYS = [TOOL_NAME_WRITE_TODOS, TOOL_NAME_PLANNING] as const;

/**
 * Collapse the planning capability in a loadout down to the ONE tool the task chose, so the model
 * never sees both `write_todos` and `plan`/`advance` at once — an agent uses exactly ONE planning
 * system. `classic → write_todos`, `metronome → plan`/`advance`, `none → neither`.
 *
 * Select semantics (not drop): if the loadout carries the capability (either key present), the
 * chosen key takes that slot and any other planning key is removed — so the chosen tool is
 * guaranteed present whenever planning is granted at all. `none` is the one exception: BOTH planning
 * keys are stripped, so the agent runs with no structured planning tool at all. A loadout with no
 * planning key is left untouched (tier gating preserved). Idempotent — safe to apply at every
 * loadout-build site (main agent, subagents, team members) no matter which builder produced the keys.
 */
export function selectPlanningTool(toolKeys: readonly string[], mode: PlanningMode): string[] {
  if (mode === "none") {
    return toolKeys.filter((key) => key !== TOOL_NAME_WRITE_TODOS && key !== TOOL_NAME_PLANNING);
  }
  const chosen = mode === "metronome" ? TOOL_NAME_PLANNING : TOOL_NAME_WRITE_TODOS;
  let placed = false;
  const out: string[] = [];
  for (const key of toolKeys) {
    if (key !== TOOL_NAME_WRITE_TODOS && key !== TOOL_NAME_PLANNING) {
      out.push(key);
    } else if (!placed) {
      // The first planning slot becomes the chosen tool; later planning keys are dropped.
      out.push(chosen);
      placed = true;
    }
  }
  return out;
}
/** Tool name — declare / re-declare the execution plan (stages + per-stage deliverable). */
export const TOOL_NAME_PLAN = "plan" as const;
/** Tool name — advance the plan by one stage, closing the current one with evidence. */
export const TOOL_NAME_ADVANCE = "advance" as const;
export const TOOL_NAME_REFLECT = "reflect" as const;
export const TOOL_NAME_COMPLETE = "complete" as const;
export const TOOL_NAME_REPORT_SECURITY_VIOLATION = "report_security_violation" as const;
export const TOOL_NAME_TASK = "task" as const;
export const TOOL_NAME_CONFIRM = "confirm" as const;
/** Tool name — decision gate: pause at a branch point and let the human choose how the run continues. */
export const TOOL_NAME_GATE = "gate" as const;
export const TOOL_NAME_VIEW_SKILL = "view_skill" as const;
export const TOOL_NAME_VIEW_TOOL_CALL = "view_tool_call" as const;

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

// ============================================================================
// 知识库工具（Knowledge — one config key, 3 tool names; agentic search over Markdown）
// ============================================================================

/** Config key (tier allowedTools / TOOL_CONFIG_METAS). */
export const TOOL_NAME_KNOWLEDGE = "knowledge" as const;
/** Open a document's outline (summary + sections). */
export const TOOL_NAME_READ_DOC = "read_doc" as const;
/** Ranked keyword search across the knowledge base; hits carry a section anchor. */
export const TOOL_NAME_SEARCH_DOCS = "search_docs" as const;
/** Read one bounded unit (section / subsection / page). */
export const TOOL_NAME_READ_SECTION = "read_section" as const;

// ============================================================================
// 工作台采集工具（Workbench — one config key, 3 tool names; signal → auto-file 闭环）
// ============================================================================

/** Config key (tier allowedTools / TOOL_CONFIG_METAS). */
export const TOOL_NAME_WORKBENCH = "workbench" as const;
/** S2: look up existing companies by credit-code / domain / name to dedupe before creating. */
export const TOOL_NAME_WORKBENCH_FIND_COMPANY = "workbench_find_company" as const;
/** Create or update a company record (Tier A identity). */
export const TOOL_NAME_WORKBENCH_UPSERT_COMPANY = "workbench_upsert_company" as const;
/** S4: attach a dated signal (idempotent) — auto-spawns an opportunity + rescore. */
export const TOOL_NAME_WORKBENCH_RECORD_SIGNAL = "workbench_record_signal" as const;
/** Enrichment: save PUBLIC research (verdict / pitch / culture) into a company's dossier. */
export const TOOL_NAME_WORKBENCH_SAVE_RESEARCH = "workbench_save_research" as const;
/** Read a company's full 360 (identity + signals + dossier) — read-before-write. */
export const TOOL_NAME_WORKBENCH_GET_COMPANY = "workbench_get_company" as const;
/** Deep enrichment: save deep dossier sections (org / hiring / reputation) — the targeted (careers-site / manual) pass. */
export const TOOL_NAME_WORKBENCH_SAVE_DOSSIER = "workbench_save_dossier_section" as const;
/** Read a company's real open job postings — the intel coach derives salary bands from them. */
export const TOOL_NAME_WORKBENCH_LIST_JOBS = "workbench_list_jobs" as const;

// ============================================================================
// 人岗匹配工具（Matching — one config key, 3 tool names; candidate × job → JobMatch）
// ============================================================================

/** Config key (tier allowedTools / TOOL_CONFIG_METAS). */
export const TOOL_NAME_MATCHING = "matching" as const;
/** Read a candidate profile (the scoped candidate, or a supplied id) — read-before-analyze. */
export const TOOL_NAME_MATCHING_GET_CANDIDATE = "matching_get_candidate" as const;
/** Read a job posting (the scoped job, or a supplied id) — requirements to judge against. */
export const TOOL_NAME_MATCHING_GET_JOB = "matching_get_job" as const;
/** Save the candidate↔job analysis (score / requirement hits / gaps / plan / interview). */
export const TOOL_NAME_MATCHING_SAVE_MATCH = "matching_save_match" as const;

// ============================================================
// 求职教练工具（Career Job-Coach — 简历优化 / 面试准备 / 模拟面试 阶段）
// ============================================================

/** Config key (tier allowedTools / TOOL_CONFIG_METAS). */
export const TOOL_NAME_CAREER_COACH = "career_coach" as const;
/** Present resume-optimization suggestions derived from the match analysis. */
export const TOOL_NAME_RESUME_SUGGEST = "resume_suggest" as const;
/** Apply one previously persisted, evidence-grounded resume suggestion. */
export const TOOL_NAME_RESUME_APPLY = "resume_apply" as const;
/** Undo one previously applied resume suggestion (restore the original text). */
export const TOOL_NAME_RESUME_REVERT = "resume_revert" as const;
/** Read the persisted coaching phase and artifacts for recovery across turns. */
export const TOOL_NAME_COACH_GET_STATE = "coach_get_state" as const;
/** Present tailored interview questions + company angles. */
export const TOOL_NAME_INTERVIEW_PREP = "interview_prep" as const;
/** Start a durable live interview-practice session. */
export const TOOL_NAME_INTERVIEW_START = "interview_start" as const;
/** Recover the active or latest interview-practice session. */
export const TOOL_NAME_INTERVIEW_GET_STATE = "interview_get_state" as const;
/** Record one answer + assessment and persist the next question. */
export const TOOL_NAME_INTERVIEW_ADVANCE = "interview_advance" as const;
/** Finish the interview-practice session with an evidence-backed review. */
export const TOOL_NAME_INTERVIEW_FINISH = "interview_finish" as const;

// ============================================================
// 建议动作工具（Suggested Actions — agent 给下一步 chip,点选即发消息）
// ============================================================

/** Config key + tool name — offer next-step quick-reply chips; a tap sends the chip's message. */
export const TOOL_NAME_SUGGEST_ACTIONS = "suggest_actions" as const;

// ============================================================
// 记忆工具（Memory Tools）
// ============================================================

/** Config key（tier allowedTools / TOOL_CONFIG_METAS 使用）*/
export const TOOL_NAME_MEMORY = "memory" as const;
/** 实际工具名（模型调用时使用）—— 统一 `memory_*` 前缀。 */
export const TOOL_NAME_MEMORY_SAVE = "memory_save" as const;
export const TOOL_NAME_MEMORY_RECALL = "memory_recall" as const;
export const TOOL_NAME_MEMORY_UPDATE = "memory_update" as const;
export const TOOL_NAME_MEMORY_DELETE = "memory_delete" as const;

/** Config key + tool name — judge which conclusions survive question drift, persist the ones that travel. */
export const TOOL_NAME_INHERIT_CONTEXT = "inherit_context" as const;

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

// ============================================================
// 团队工具（Agent Team Tools）
// ============================================================

/** Config key — one key controls all team tools */
export const TOOL_NAME_TEAM = "team" as const;

/**
 * Agent Team — 5 tools shared by Lead and Member (role enforcement inside execute).
 *
 * Design goal: minimize the LLM-facing identifier set so any model (Opus, Haiku,
 * Gemini Flash, open-source mid-size) can call these reliably. Concretely:
 * - **No UUIDs ever cross the tool boundary.** Lead references members by `name`
 * (the unique key it picked at team_create), tasks via the same `name` (1 member
 * = 1 task at a time, so the member name IS the task identifier from Lead's view).
 * - **No `teamId` parameter.** A conversation has at most one active team
 * (enforced by getTeamByTaskId uniqueness), so framework infers from context.
 * - **DAG is declared once at team_create**, not assembled across turns.
 *
 * team_create — Lead declares the entire DAG (members + dependsOn) in one shot.
 * Returns name/status only (no UUIDs).
 * team_dissolve — Lead tears down team + aborts member streams.
 * team_replan — Lead's failure-recovery action: cancel members + add new ones
 * (same member-centric schema as team_create.members[]).
 * team_status — Snapshot of member-centric team state (each member.work
 * nested). Single call per turn — second call throws.
 * team_send_message — Send to a member by name / "Lead" / "broadcast". Persisted,
 * fire-and-forget; recipient sees it on next prepareStep or
 * gets woken via wake-bridge.
 *
 * Member-facing delivery is the generic `complete` tool (no team-specific complete) —
 * `complete` execute branches on ctx.team?.memberId. From the LLM's perspective the
 * delivery surface is unified across task subagent and team member.
 */
export const TOOL_NAME_TEAM_CREATE = "team_create" as const;
export const TOOL_NAME_TEAM_DISSOLVE = "team_dissolve" as const;
export const TOOL_NAME_TEAM_REPLAN = "team_replan" as const;
export const TOOL_NAME_TEAM_STATUS = "team_status" as const;
export const TOOL_NAME_TEAM_SEND_MESSAGE = "team_send_message" as const;

// ============================================================
// 工具名称联合类型
// ============================================================

export type ToolName =
  | typeof TOOL_NAME_ASK_USER_QUESTION
  | typeof TOOL_NAME_WRITE_TODOS
  | typeof TOOL_NAME_PLANNING
  | typeof TOOL_NAME_PLAN
  | typeof TOOL_NAME_ADVANCE
  | typeof TOOL_NAME_REFLECT
  | typeof TOOL_NAME_COMPLETE
  | typeof TOOL_NAME_TASK
  | typeof TOOL_NAME_CONFIRM
  | typeof TOOL_NAME_GATE
  | typeof TOOL_NAME_VIEW_SKILL
  | typeof TOOL_NAME_VIEW_TOOL_CALL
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
  | typeof TOOL_NAME_KNOWLEDGE
  | typeof TOOL_NAME_READ_DOC
  | typeof TOOL_NAME_SEARCH_DOCS
  | typeof TOOL_NAME_READ_SECTION
  | typeof TOOL_NAME_WORKBENCH
  | typeof TOOL_NAME_WORKBENCH_FIND_COMPANY
  | typeof TOOL_NAME_WORKBENCH_UPSERT_COMPANY
  | typeof TOOL_NAME_WORKBENCH_RECORD_SIGNAL
  | typeof TOOL_NAME_WORKBENCH_SAVE_RESEARCH
  | typeof TOOL_NAME_WORKBENCH_GET_COMPANY
  | typeof TOOL_NAME_WORKBENCH_SAVE_DOSSIER
  | typeof TOOL_NAME_WORKBENCH_LIST_JOBS
  | typeof TOOL_NAME_MATCHING
  | typeof TOOL_NAME_MATCHING_GET_CANDIDATE
  | typeof TOOL_NAME_MATCHING_GET_JOB
  | typeof TOOL_NAME_MATCHING_SAVE_MATCH
  | typeof TOOL_NAME_MEMORY
  | typeof TOOL_NAME_MEMORY_SAVE
  | typeof TOOL_NAME_MEMORY_RECALL
  | typeof TOOL_NAME_MEMORY_UPDATE
  | typeof TOOL_NAME_MEMORY_DELETE
  | typeof TOOL_NAME_INHERIT_CONTEXT
  | typeof TOOL_NAME_TEAM
  | typeof TOOL_NAME_TEAM_CREATE
  | typeof TOOL_NAME_TEAM_DISSOLVE
  | typeof TOOL_NAME_TEAM_REPLAN
  | typeof TOOL_NAME_TEAM_STATUS
  | typeof TOOL_NAME_TEAM_SEND_MESSAGE
  | typeof TOOL_NAME_WAIT_AND_RESUME
  | typeof TOOL_NAME_DRAFT_SCHEDULE
  | typeof TOOL_NAME_CAREER_COACH
  | typeof TOOL_NAME_COACH_GET_STATE
  | typeof TOOL_NAME_RESUME_SUGGEST
  | typeof TOOL_NAME_RESUME_APPLY
  | typeof TOOL_NAME_RESUME_REVERT
  | typeof TOOL_NAME_INTERVIEW_PREP
  | typeof TOOL_NAME_INTERVIEW_START
  | typeof TOOL_NAME_INTERVIEW_GET_STATE
  | typeof TOOL_NAME_INTERVIEW_ADVANCE
  | typeof TOOL_NAME_INTERVIEW_FINISH
  | typeof TOOL_NAME_REPORT_SECURITY_VIOLATION
  | typeof TOOL_NAME_SUGGEST_ACTIONS;

// ============================================================
// 工具名称数组（用于验证和迭代）
// ============================================================

/** How a tool hands control away from the current agent turn. */
export type ToolTurnPolicy = "stop_on_call" | "stop_on_valid_delivery" | "stop_on_successful_result";

/**
 * Single source of truth for tools that end an agent turn.
 *
 * Consumers apply the policy at their own boundary:
 * - the backend evaluates the policy's runtime condition and stops the model loop;
 * - the client never auto-submits a completed response whose last tool has a policy here.
 *
 * `complete` remains conditional because an unfinished plan/todo blocks delivery.
 * `wait_and_resume` stops only after the backend confirms that a continuation was scheduled.
 */
export const TOOL_TURN_POLICIES = {
  [TOOL_NAME_COMPLETE]: "stop_on_valid_delivery",
  [TOOL_NAME_REPORT_SECURITY_VIOLATION]: "stop_on_call",
  [TOOL_NAME_SUGGEST_ACTIONS]: "stop_on_call",
  [TOOL_NAME_WAIT_AND_RESUME]: "stop_on_successful_result",
} as const satisfies Partial<Record<ToolName, ToolTurnPolicy>>;

/** Return the shared turn policy for a concrete model-facing tool name, if it has one. */
export function getToolTurnPolicy(toolName: string): ToolTurnPolicy | undefined {
  return (TOOL_TURN_POLICIES as Partial<Record<string, ToolTurnPolicy>>)[toolName];
}

/**
 * 核心工具集 — main-instructions.ts 中 Triage Rules / Delivery Strategy 硬编码引用的工具。
 */
export const CORE_TOOL_NAMES = [
  TOOL_NAME_CONFIRM,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_WRITE_TODOS,
  TOOL_NAME_PLANNING,
  TOOL_NAME_COMPLETE,
] as const;

export type CoreToolName = (typeof CORE_TOOL_NAMES)[number];

/**
 * Subagent 排除的工具 — subagent 接收明确任务，不需要用户交互或递归 spawn。
 * - task: 防止递归 subagent 嵌套
 * - ask_user_question: subagent 不做澄清
 * - confirm: subagent 不需要确认
 * - draft_schedule: HITL，需要用户在聊天里点确认；subagent 没有用户通道，调用会永久挂起
 * - wait_and_resume: 调度的是顶层 task 的续跑；ephemeral 的 subagent run 没有这个生命周期
 */
export const SUBAGENT_EXCLUDED_TOOLS: ReadonlySet<string> = new Set([
  TOOL_NAME_TASK,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_CONFIRM,
  TOOL_NAME_GATE,
  TOOL_NAME_DRAFT_SCHEDULE,
  TOOL_NAME_WAIT_AND_RESUME,
]);

/**
 * Team member 排除的 config key — member 拿不到这些工具组。
 *
 * 注意:Lead-only 的 team 操作(create/dissolve、long-poll status)不在这里排除——
 * `team` config key 给到 member,然后由 team 工具内部按角色 throws 拦截(同一份工具集,
 * 保证 tool block 缓存稳定)。这里只排除"member 用了会出问题"的能力:
 * - task: 防止 member 嵌套 spawn subagent
 * - ask_user_question / confirm: member 没有用户对话通道
 * - draft_schedule: HITL，member 没有用户通道去确认，调用会永久挂起
 * - wait_and_resume: 调度的是顶层 task 的续跑，不适用于 team member
 */
export const TEAM_MEMBER_EXCLUDED_TOOLS: ReadonlySet<string> = new Set([
  TOOL_NAME_TASK,
  TOOL_NAME_ASK_USER_QUESTION,
  TOOL_NAME_CONFIRM,
  TOOL_NAME_GATE,
  TOOL_NAME_DRAFT_SCHEDULE,
  TOOL_NAME_WAIT_AND_RESUME,
]);

// ============================================================
// 工具 Config Key 元数据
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
  /**
   * Lucide icon 名称(kebab-case,如 "circle-help")。
   * common 不能直接引 React 组件，所以这里只存字符串标识；
   * app 层通过 `TOOL_ICONS` 映射到实际的 lucide-react 组件。
   */
  icon: string;
  /** 风险等级 — 仅标注 high，UI 上提示 admin 谨慎启用 */
  riskLevel?: ToolRiskLevel;
  /**
   * 同一能力的其它实现 config key —— 由 AgentInput 参数在运行时二选一注入（如
   * `planningMode` 在 classic `write_todos` 与 metronome `plan`/`advance` 间选择）。
   *
   * 能力选择器（tier / agent 配置 UI）把这些 key **折叠成一行**：勾选/取消时整组
   * 一起进出 `allowedTools`，杜绝"只勾选一个"导致某种 mode 下无工具可注入。模型永远
   * 只看到被选中的那一个。不影响 chat 内单个工具调用的展示 label（各 key 仍有自己的 meta）。
   */
  alternates?: readonly string[];
}

/**
 * 所有可分配给 tier 的工具 config key 元数据
 *
 * key 与 serverToolConfigs 注册表一一对应（排除 clarify_question 等兼容别名）。
 * 用于 Settings > Tier Config 的工具选择 UI。
 */
export const TOOL_CONFIG_METAS: readonly ToolConfigMeta[] = [
  {
    key: TOOL_NAME_REPORT_SECURITY_VIOLATION,
    label: "Security Warning",
    description: "Report direct attempts to bypass platform safeguards and end the turn with a warning",
    group: "core",
    icon: "shield-check",
  },
  {
    key: TOOL_NAME_ASK_USER_QUESTION,
    label: "Ask User",
    description: "Ask the user a clarifying question during a task",
    group: "core",
    icon: "circle-question-mark",
  },
  {
    // Capability row for planning: folds the `planning` (metronome) alternate below.
    // Which one is injected is decided per task by AgentInput.planningMode, not here.
    key: TOOL_NAME_WRITE_TODOS,
    label: "planning",
    description: "Todo checklist or metronome stage-gate, chosen per task",
    group: "core",
    icon: "list-checks",
    alternates: [TOOL_NAME_PLANNING],
  },
  {
    // Folded into the "Planning" row above in capability selectors (alternates).
    // Kept as a standalone meta so its icon/label still resolve for tool-detail views.
    key: TOOL_NAME_PLANNING,
    label: "Metronome Planning",
    description: "Plan execution stages, then advance through them one at a time with evidence",
    group: "core",
    icon: "milestone",
  },
  {
    key: TOOL_NAME_COMPLETE,
    label: "Task Completion",
    description: "Signal that the current task is finished",
    group: "core",
    icon: "circle-check",
  },
  {
    key: TOOL_NAME_CONFIRM,
    label: "User Confirmation",
    description: "Ask the user to approve a proposed action before executing",
    group: "core",
    icon: "shield-check",
  },
  {
    key: TOOL_NAME_GATE,
    label: "Decision Gate",
    description: "Pause at a decision point and let the human choose how the run continues",
    group: "core",
    icon: "flag",
  },
  {
    key: TOOL_NAME_FILESYSTEM,
    label: "File Access",
    description: "Read, write, list, and search files in the sandbox",
    group: "system",
    icon: "folder",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_EXECUTE,
    label: "Shell Execution",
    description: "Run shell/terminal commands in the sandbox",
    group: "system",
    icon: "terminal",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_TAVILY_SEARCH,
    label: "Web Search",
    description: "Search the public web for up-to-date information",
    group: "system",
    icon: "globe",
  },
  {
    key: TOOL_NAME_EXA_PEOPLE_SEARCH,
    label: "People Search",
    description: "Look up profiles and bios of specific people",
    group: "system",
    icon: "user-search",
  },
  {
    key: TOOL_NAME_EXA_COMPANY_SEARCH,
    label: "Company Search",
    description: "Look up information about companies and organizations",
    group: "system",
    icon: "building-2",
  },
  {
    key: TOOL_NAME_TOOL_SEARCH,
    label: "Tool Search",
    description: "Discover and activate MCP tools on demand to save context window",
    group: "system",
    icon: "scan-search",
  },
  {
    key: TOOL_NAME_KNOWLEDGE,
    label: "Knowledge Base",
    description: "Navigate the internal knowledge base — open documents, search, and read sections",
    group: "system",
    icon: "library",
  },
  {
    key: TOOL_NAME_WORKBENCH,
    label: "Workbench Ingestion",
    description: "File companies from market signals — dedupe, upsert company records, and record dated signals",
    group: "advanced",
    icon: "radar",
  },
  {
    key: TOOL_NAME_MATCHING,
    label: "Job Matching",
    description: "Analyze a candidate against a job — score, requirement hits, gaps, career plan, and interview prep",
    group: "advanced",
    icon: "target",
  },
  {
    key: TOOL_NAME_CAREER_COACH,
    label: "Career Coach",
    description: "Career job-coach phases — resume suggestions, interview prep, and mock interview",
    group: "advanced",
    icon: "graduation-cap",
  },
  {
    key: TOOL_NAME_SUGGEST_ACTIONS,
    label: "Suggested Actions",
    description: "Offer the user next-step quick actions as tappable chips",
    group: "core",
    icon: "list-plus",
  },
  {
    key: TOOL_NAME_REFLECT,
    label: "Self-Reflection",
    description: "Pause to evaluate the current approach and adjust the plan",
    group: "advanced",
    icon: "lightbulb",
  },
  {
    key: TOOL_NAME_TASK,
    label: "Subagent",
    description: "Spawn subagents to handle isolated sub-tasks in parallel",
    group: "advanced",
    icon: "network",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_VIEW_SKILL,
    label: "View Skill",
    description: "View skill documentation on demand when a task needs it",
    group: "advanced",
    icon: "notebook-text",
  },
  {
    key: TOOL_NAME_VIEW_TOOL_CALL,
    label: "View Tool Call",
    description: "Recover the raw input/output of a compacted or dropped tool call",
    group: "advanced",
    icon: "history",
  },
  {
    key: TOOL_NAME_MEMORY,
    label: "Persistent Memory",
    description: "Save, recall, update, and delete memory across sessions",
    group: "advanced",
    icon: "book-marked",
  },
  {
    key: TOOL_NAME_INHERIT_CONTEXT,
    label: "Context Inheritance",
    description: "Judge which conclusions survive a change of question, and persist the ones that travel",
    group: "advanced",
    icon: "git-branch",
  },
  {
    key: TOOL_NAME_TEAM,
    label: "Agent Team",
    description: "Spawn and coordinate a team of cooperating agents for complex multi-agent tasks",
    group: "advanced",
    icon: "users",
    riskLevel: "high",
  },
  {
    key: TOOL_NAME_WAIT_AND_RESUME,
    label: "Wait and Resume",
    description: "Pause the task for a delay (build/CI/trigger), then auto-resume with a continuation prompt",
    group: "advanced",
    icon: "clock",
  },
  {
    key: TOOL_NAME_DRAFT_SCHEDULE,
    label: "Draft Schedule",
    description: "Propose a recurring scheduled task; the user confirms in-chat before it's created",
    group: "advanced",
    icon: "calendar-plus",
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
 * 组暴露 6 个 tool；`memory` 组暴露 memory_save / memory_recall / memory_update / memory_delete）。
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
  // Classic planning: 1 tool name
  [TOOL_NAME_WRITE_TODOS]: [TOOL_NAME_WRITE_TODOS],
  // Metronome planning: 2 tool names → 1 config key (plan = declare, advance = tick forward)
  [TOOL_NAME_PLANNING]: [TOOL_NAME_PLAN, TOOL_NAME_ADVANCE],
  [TOOL_NAME_COMPLETE]: [TOOL_NAME_COMPLETE],
  [TOOL_NAME_CONFIRM]: [TOOL_NAME_CONFIRM],
  [TOOL_NAME_GATE]: [TOOL_NAME_GATE],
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
  // Knowledge — 3 tool names → 1 config key (agentic search over Markdown)
  [TOOL_NAME_KNOWLEDGE]: [TOOL_NAME_READ_DOC, TOOL_NAME_SEARCH_DOCS, TOOL_NAME_READ_SECTION],
  [TOOL_NAME_WORKBENCH]: [
    TOOL_NAME_WORKBENCH_FIND_COMPANY,
    TOOL_NAME_WORKBENCH_UPSERT_COMPANY,
    TOOL_NAME_WORKBENCH_RECORD_SIGNAL,
    TOOL_NAME_WORKBENCH_SAVE_RESEARCH,
    TOOL_NAME_WORKBENCH_GET_COMPANY,
    TOOL_NAME_WORKBENCH_SAVE_DOSSIER,
    TOOL_NAME_WORKBENCH_LIST_JOBS,
  ],
  [TOOL_NAME_MATCHING]: [TOOL_NAME_MATCHING_GET_CANDIDATE, TOOL_NAME_MATCHING_GET_JOB, TOOL_NAME_MATCHING_SAVE_MATCH],
  // Career job-coach — state + resume / interview / mock actions → 1 config key
  [TOOL_NAME_CAREER_COACH]: [
    TOOL_NAME_COACH_GET_STATE,
    TOOL_NAME_RESUME_SUGGEST,
    TOOL_NAME_RESUME_APPLY,
    TOOL_NAME_RESUME_REVERT,
    TOOL_NAME_INTERVIEW_PREP,
    TOOL_NAME_INTERVIEW_START,
    TOOL_NAME_INTERVIEW_GET_STATE,
    TOOL_NAME_INTERVIEW_ADVANCE,
    TOOL_NAME_INTERVIEW_FINISH,
  ],
  [TOOL_NAME_REPORT_SECURITY_VIOLATION]: [TOOL_NAME_REPORT_SECURITY_VIOLATION],
  [TOOL_NAME_SUGGEST_ACTIONS]: [TOOL_NAME_SUGGEST_ACTIONS],
  // Advanced
  [TOOL_NAME_REFLECT]: [TOOL_NAME_REFLECT],
  [TOOL_NAME_TASK]: [TOOL_NAME_TASK],
  [TOOL_NAME_VIEW_SKILL]: [TOOL_NAME_VIEW_SKILL],
  [TOOL_NAME_VIEW_TOOL_CALL]: [TOOL_NAME_VIEW_TOOL_CALL],
  [TOOL_NAME_MEMORY]: [
    TOOL_NAME_MEMORY_SAVE,
    TOOL_NAME_MEMORY_RECALL,
    TOOL_NAME_MEMORY_UPDATE,
    TOOL_NAME_MEMORY_DELETE,
  ],
  [TOOL_NAME_INHERIT_CONTEXT]: [TOOL_NAME_INHERIT_CONTEXT],
  // Agent Team — 5 tool names → 1 config key. Same set for Lead and Member;
  // role enforcement is via throws inside each tool's execute. Member-facing
  // delivery uses the generic `complete` tool (branched on ctx.team?.memberId),
  // not a team-specific complete action — keeps the LLM's delivery surface unified.
  [TOOL_NAME_TEAM]: [
    TOOL_NAME_TEAM_CREATE,
    TOOL_NAME_TEAM_DISSOLVE,
    TOOL_NAME_TEAM_REPLAN,
    TOOL_NAME_TEAM_STATUS,
    TOOL_NAME_TEAM_SEND_MESSAGE,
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
