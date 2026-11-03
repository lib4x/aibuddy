/**
 * 客户端工具配置注册表
 *
 * 将工具名映射到 (tier, family, expand, awaitsUser) 四轴 + 渲染入口
 * (toRow / component / panelComponent / inputControl)。
 *
 * 三轴正交：
 *   tier   — 视觉密度（T1 单行 / T2 活动卡片 / T3 自定义）
 *   family — 身份分组（fs / exec / search / memory / team / ...）
 *   expand — 点击行为（none / panel）
 *     - none   行本身不可点击（可展开的过程类工具在 component 内部用
 *              CollapsibleToolLine 自管折叠/展开，body 嵌在 chat 流里）
 *     - panel  点击在 workspace 右栏打开 panelComponent（team / complete）
 *
 * 可展开的旁白类工具（fs / search / task / team_create）不走 toRow + panelComponent，
 * 而是 component-driven：组件内部套 CollapsibleToolLine —— 折叠态是一行 borderless
 * 旁白（verb · target），点击在下方展开干净 body，跟 reasoning / text 同一垂直节奏。
 *
 * `awaitsUser=true` 是 HITL 标记，触发 AgentInput.headerSlot 桥接。
 */

import type { ComponentType, ReactElement, ReactNode } from "react";
import type { TFunction } from "i18next";
import {
  Activity,
  Award,
  BookMarked,
  BookOpenText,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle,
  CircleHelp,
  ClipboardPlus,
  Clock,
  FileDiff,
  FilePen,
  FileSearch,
  FileText,
  Flag,
  Folders,
  FolderSearch,
  GitBranch,
  Globe,
  Goal,
  History,
  Lightbulb,
  ListPlus,
  ListTodo,
  MessageSquare,
  Mic,
  Milestone,
  Network,
  NotebookText,
  Radar,
  SearchCheck,
  ShieldAlert,
  Sparkles,
  SquarePen,
  Target,
  Terminal,
  TextSearch,
  Trash2,
  Undo2,
  User,
  UserMinus,
  UserRound,
} from "lucide-react";

import { TOOL_CONFIG_METAS, TOOL_KEY_TO_NAMES } from "@aibuddy/common";
import type { AppToolPart, ToolComponentProps, ToolDisplayMode } from "@aibuddy/common";

import { getToolStatus, humanDelay, truncate } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { AskUserQuestionFormPanel, AskUserQuestionInlineComponent } from "@/tools/components/ask-user-question";
import {
  CoachGetStateComponent,
  InterviewAdvanceComponent,
  InterviewFinishComponent,
  InterviewGetStateComponent,
  InterviewPrepComponent,
  InterviewStartComponent,
  ResumeApplyComponent,
  ResumeRevertComponent,
  ResumeSuggestComponent,
  SuggestActionsComponent,
} from "@/tools/components/career-coach";
import { CompleteInlineComponent } from "@/tools/components/complete";
import { ConfirmInlineComponent, ConfirmInputControl } from "@/tools/components/confirm";
import { DraftScheduleInlineComponent } from "@/tools/components/draft-schedule";
import { SearchCompaniesComponent } from "@/tools/components/exa-company-search";
import { SearchPeopleComponent } from "@/tools/components/exa-people-search";
import { FsEditFileComponent } from "@/tools/components/fs-edit-file";
import FsGlob from "@/tools/components/fs-glob";
import FsGrep from "@/tools/components/fs-grep";
import { FsLsComponent } from "@/tools/components/fs-ls";
import { FsReadFileComponent } from "@/tools/components/fs-read-file";
import { FsWriteFileComponent } from "@/tools/components/fs-write-file";
import { GateInlineComponent, GateInputControl } from "@/tools/components/gate";
import { InheritContextInline } from "@/tools/components/inherit-context";
import { ReadDocComponent, ReadSectionComponent, SearchDocsComponent } from "@/tools/components/knowledge";
import {
  MatchingCandidateComponent,
  MatchingJobComponent,
  MatchingSaveMatchComponent,
} from "@/tools/components/matching";
import {
  MemoryDeleteComponent,
  MemoryRecallComponent,
  MemorySaveComponent,
  MemoryUpdateComponent,
} from "@/tools/components/memory";
import { PlanStageComponent } from "@/tools/components/plan";
import { ReflectComponent } from "@/tools/components/reflect";
import { ReportSecurityViolationComponent } from "@/tools/components/report-security-violation";
import { ShellComponent } from "@/tools/components/shell";
import { TaskPanel, TaskResultBlock } from "@/tools/components/task";
import { TavilySearchComponent } from "@/tools/components/tavily-search";
import { TeamDissolveInline, TeamMessageInline, TeamReplanInline } from "@/tools/components/team-inline";
import { TeamCreateComponent, TeamCreateInline } from "@/tools/components/team-spawn";
import { TeamStatusInline } from "@/tools/components/team-status";
import { ViewSkillComponent } from "@/tools/components/view-skill";
import {
  WorkbenchCompanyReadComponent,
  WorkbenchFindCompanyComponent,
  WorkbenchListJobsComponent,
  WorkbenchRecordSignalComponent,
  WorkbenchSaveDossierComponent,
  WorkbenchSaveResearchComponent,
  WorkbenchUpsertCompanyComponent,
} from "@/tools/components/workbench";

// ── 客户端工具配置类型 ────────────────────────────────────────

/**
 * Functional family — drives Header microcomponent selection (search pill,
 * file path, terminal command, agent card …) and identity styling.
 */
export type ToolFamily = "flow" | "fs" | "exec" | "search" | "memory" | "skill" | "team" | "schedule" | "compaction";

/**
 * Click-to-expand semantics.
 *   - "none"   = not clickable
 *   - "inline" = collapsible inline panel under the row (T2 default)
 *   - "panel"  = opens in the workspace right-side panel (T3 long loops)
 */
export type ToolExpand = "none" | "inline" | "panel";

/** Output of `toRow` — props passed to ToolCompactRow (T1 + T2 collapsed). */
export interface ToolRowProps {
  primary: ReactNode;
  secondary?: ReactNode;
  iconColor?: string;
}

/**
 * Context injected into toRow / toCard mappers.
 * Mappers are pure functions and cannot use hooks; this object exposes the
 * i18n `t` function (and any future cross-cutting needs) explicitly.
 *
 * Use namespaced keys: `t("common:tools.memory.foo")`.
 */
export interface ToolMapperContext {
  t: TFunction;
}

// Heterogeneous registry — each tool's component knows its own output shape
// (e.g. `ToolComponentProps<FsLsOutput>`), but the registry slot must hold
// them all uniformly. Function-type properties are strict-contravariant under
// `strictFunctionTypes`, so a `(props: ToolComponentProps<unknown>) => …`
// slot rejects a `(props: ToolComponentProps<FsLsOutput>) => …` component.
// **Method shorthand** (`component?(props): …`) opts the parameter out of
// strict-function-types, giving the bivariance a heterogeneous registry
// needs — without `any`. Each component still narrows `part.output` to its
// real shape internally (`part.output as FsLsOutput`).
export interface ClientToolConfig {
  name: string;
  icon: ComponentType<{ className?: string }>;
  /**
   * Panel 模式下工具自己在 header 槽位渲染身份图标(如 complete 的 file-type 图标),
   * 此时 Workspace 不再画通用的 tool 图标 chip —— 否则两个图标并排显得重复。
   */
  panelOwnsHeaderIcon?: boolean;
  /**
   * Tier — drives chat-side rendering:
   *   T1 — narrative row; static (toRow) or self-collapsing component (fs / exec /
   *        search / task / team / memory / browser)
   *   T2 — activity card with an always-on payload preview (workbench)
   *   T3 — custom component (flow control, HITL, multi-state long loops)
   */
  tier: "T1" | "T2" | "T3";
  /** Functional family — drives Header microcomponent + identity styling. */
  family: ToolFamily;
  /** Click-to-expand semantics. */
  expand: ToolExpand;
  /** Marks HITL — surfaces inputControl in AgentInput.headerSlot. */
  awaitsUser?: boolean;
  /** Row mapper. Required when tier === "T1" / "T2" and no `component` is provided. */
  toRow?: (part: AppToolPart, ctx: ToolMapperContext) => ToolRowProps;
  /** Component-driven chat-side render. Used by T3 always; by T1/T2 when hooks are needed. */
  component?(props: ToolComponentProps): ReactElement | null;
  /**
   * Rich expanded body. Required when expand === "inline" (rendered inline
   * under the row) or expand === "panel" (rendered in workspace right side).
   */
  panelComponent?(props: ToolComponentProps): ReactElement | null;
  /** HITL compact controls rendered into AgentInput.headerSlot. Used with awaitsUser=true. */
  inputControl?(props: ToolComponentProps): ReactElement | null;
}

/**
 * Derive the `ToolDisplayMode` from the new orthogonal axes for `ToolViewProvider`.
 * Layout precedence: HITL banner takes priority over panel / inline-expand so that
 * awaitsUser tools always get the primary banner.
 *
 * The `isInlineExpanded` flag is set by `message-part` only when a T2-row is
 * currently expanded — it tells ToolRoot/ToolBarHeader/ToolStatusBar to switch
 * to the codex-style soft body chrome.
 */
export function deriveDisplayMode(config: ClientToolConfig, isInlineExpanded = false): ToolDisplayMode {
  if (config.awaitsUser) return "hitl";
  if (config.expand === "panel") return "panel";
  if (config.expand === "inline" && isInlineExpanded) return "inline-expanded";
  return "inline";
}

// ── 注册表（顺序对齐 TOOL_CONFIG_METAS: core → system → advanced） ──

export const clientToolConfigs: Record<string, ClientToolConfig> = {
  // ── Core — agent 流程控制 ──
  ask_user_question: {
    name: "ask_user_question",
    icon: CircleHelp,
    tier: "T3",
    family: "flow",
    expand: "none",
    awaitsUser: true,
    component: AskUserQuestionInlineComponent,
    inputControl: AskUserQuestionFormPanel,
  },
  // Classic planning (config key `write_todos`): full-list todos. useAgentMessage folds the raw
  // write_todos parts into the same plan-style stage timeline, so PlanStageComponent renders both
  // the folded stage rows and the raw pre-fold part (shows a "规划中…" placeholder mid-stream).
  write_todos: {
    name: "write_todos",
    icon: ListTodo,
    tier: "T3",
    family: "flow",
    expand: "none",
    component: PlanStageComponent,
  },
  // Metronome planning (config key `planning` → tool names `plan` + `advance`).
  // `plan` renders the per-stage timeline (synthetic stage parts folded by useAgentMessage
  // from plan/advance events + the work between them). `advance` parts are folded into that
  // timeline and never render standalone — the entry exists only to satisfy the config↔meta
  // consistency assertion (TOOL_KEY_TO_NAMES["planning"] = [plan, advance]).
  plan: {
    name: "plan",
    icon: Milestone,
    tier: "T3",
    family: "flow",
    expand: "none",
    component: PlanStageComponent,
  },
  advance: {
    name: "advance",
    icon: Milestone,
    tier: "T3",
    family: "flow",
    expand: "none",
    component: () => null,
  },
  // complete — 交付物卡片。inline 卡(CompleteInlineComponent)在聊天流里展示 summary +
  // 产物 chip;点击某个 chip 直接打开**任务级成果面板**(store 驱动的 DeliverablesPanel,
  // 见 task-detail-page),预览该文件。故这里不再是 panel 工具(expand: "none")—— 成果面板
  // 与"点工具看详情"共用 workspace 分栏但由 tool-store.deliverablesPanel 单独驱动。
  complete: {
    name: "complete",
    icon: Flag,
    tier: "T3",
    family: "flow",
    expand: "none",
    component: CompleteInlineComponent,
  },
  confirm: {
    name: "confirm",
    icon: CheckCircle,
    tier: "T3",
    family: "flow",
    expand: "none",
    awaitsUser: true,
    component: ConfirmInlineComponent,
    inputControl: ConfirmInputControl,
  },
  // gate — decision gate (HITL). Same wiring as confirm: awaitsUser bridges the
  // GateInputControl into AgentInput.headerSlot; the inline component only renders
  // passive waiting / a read-only receipt. Confirm is yes/no; gate is 2–4 options
  // with an optional amendment note.
  gate: {
    name: "gate",
    icon: Flag,
    tier: "T3",
    family: "flow",
    expand: "none",
    awaitsUser: true,
    component: GateInlineComponent,
    inputControl: GateInputControl,
  },

  // ── System — filesystem ──
  // 全部走 reasoning/search 展示语域(component-driven, tier T1):折叠成一行
  // borderless 旁白(verb · target · count),点击下钻展开 OutputCell 详情(文件树 /
  // 命中行 / diff,复用共享 notebook-code.tsx)。read_file / write_file / ls / grep /
  // glob / edit_file 同一条轨道,不再走 toRow + panelComponent 的 T2 bg-sidebar chip。
  ls: {
    name: "ls",
    icon: Folders,
    tier: "T1",
    family: "fs",
    expand: "none",
    component: FsLsComponent,
  },
  // read_file — 走 reasoning/search 展示语域(component-driven, tier T1):折叠成
  // 一行 borderless 旁白「Read file · path · N lines」,点击下钻展开 notebook 代码
  // 单元(Shiki 高亮 + 行号 gutter + meta 条)。组件内自管折叠/展开状态(复用
  // CollapsibleToolLine),不再走 toRow + panelComponent 的 T2 bg-sidebar 轨道。
  read_file: {
    name: "read_file",
    icon: FileText,
    tier: "T1",
    family: "fs",
    expand: "none",
    component: FsReadFileComponent,
  },
  // write_file — 同 read_file,走 reasoning/search 语域(component-driven, tier T1):
  // 折叠一行旁白,点击展开 notebook 代码单元(复用共享 notebook-code.tsx)。
  write_file: {
    name: "write_file",
    icon: FilePen,
    tier: "T1",
    family: "fs",
    expand: "none",
    component: FsWriteFileComponent,
  },
  edit_file: {
    name: "edit_file",
    icon: FileDiff,
    tier: "T1",
    family: "fs",
    expand: "none",
    component: FsEditFileComponent,
  },
  grep: {
    name: "grep",
    icon: FolderSearch,
    tier: "T1",
    family: "fs",
    expand: "none",
    component: FsGrep,
  },
  glob: {
    name: "glob",
    icon: FileSearch,
    tier: "T1",
    family: "fs",
    expand: "none",
    component: FsGlob,
  },

  // ── System — execute ──
  // 同 read/write,走 reasoning/search 语域(component-driven, tier T1):折叠一行
  // 旁白「Run script · command · Completed/Exit」,点击展开终端 cell(ANSI 输出 +
  // artifacts,复用共享 OutputCell 外壳)。非零退出码 → warning 染色 icon。
  execute: {
    name: "execute",
    icon: Terminal,
    tier: "T1",
    family: "exec",
    expand: "none",
    component: ShellComponent,
  },

  // ── System — search ──
  // 三个 search 工具走 reasoning 展示语域(component-driven,非 toRow+panel):
  // 默认折叠成一行旁白文本(icon · verb · "query" · count),点击下钻富结果。
  // tier T1 = 无盒旁白单行,跟 reasoning / view_skill 同一垂直节奏(component-driven
  // T1 不叠 mb-2,间距纯由 parts 容器 gap-1.5 提供);搜索是「过程」不是「卡片式
  // 交付物」—— 详见 search-reasoning.tsx 头注。
  tavily_search: {
    name: "tavily_search",
    icon: Globe,
    tier: "T1",
    family: "search",
    expand: "none",
    component: TavilySearchComponent,
  },

  exa_people_search: {
    name: "exa_people_search",
    icon: User,
    tier: "T1",
    family: "search",
    expand: "none",
    component: SearchPeopleComponent,
  },
  exa_company_search: {
    name: "exa_company_search",
    icon: Building2,
    tier: "T1",
    family: "search",
    expand: "none",
    component: SearchCompaniesComponent,
  },

  // ── System — knowledge base (agentic search over Markdown) ──
  // The knowledge subagent's three navigation tools. Same reasoning-lane
  // treatment as the fs family (component-driven, tier T1): a collapsed one-line
  // narrative per call that the operator can click to drill into — outline for
  // read_doc, grouped hits for search_docs, the section markdown for read_section.
  read_doc: {
    name: "read_doc",
    icon: BookOpenText,
    tier: "T1",
    family: "search",
    expand: "none",
    component: ReadDocComponent,
  },

  search_docs: {
    name: "search_docs",
    icon: TextSearch,
    tier: "T1",
    family: "search",
    expand: "none",
    component: SearchDocsComponent,
  },

  read_section: {
    name: "read_section",
    icon: FileText,
    tier: "T1",
    family: "search",
    expand: "none",
    component: ReadSectionComponent,
  },

  // ── System — tool search ──
  tool_search: {
    name: "tool_search",
    icon: SearchCheck,
    tier: "T1",
    family: "search",
    expand: "none",
    toRow: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as { tools?: Array<unknown> } | undefined;
      const { isPending } = getToolStatus(part);
      const count = output?.tools?.length;

      if (isPending && !input?.query) {
        return { primary: t("tools.search.searching", { defaultValue: "Searching…" }) };
      }

      const verb = t("tools.toolSearch.title", { defaultValue: "Tool search" });
      const target = input?.query;
      return {
        primary: buildVerbWithTarget(verb, target),
        secondary: count != null ? t("tools.toolSearch.found", { count, defaultValue: "{{count}} tools" }) : undefined,
      };
    },
  },

  // ── Advanced ──
  // reflect — 走 reasoning/search 展示语域(component-driven, tier T1):折叠成一行
  // borderless 旁白「反思」,点击下钻展开完整思考(Streamdown)。反思是「过程」不是
  // 「卡片式交付物」,跟 native reasoning / search 同一垂直节奏,不再走自绘边框卡片。
  reflect: {
    name: "reflect",
    icon: Lightbulb,
    tier: "T1",
    family: "flow",
    expand: "none",
    component: ReflectComponent,
  },
  // task — subagent execution, result-first. Main view (TaskResultBlock) shows the
  // subagent's delivered RESULT (summary + source identity), not a process label;
  // clicking opens TaskPanel in the workspace right side (expand: "panel") which
  // shows the execution PROCESS — delegated prompt → step-by-step trace (persisted
  // data-subagent-trace, or live chunks while running) → summary → artifacts.
  task: {
    name: "task",
    icon: Network,
    tier: "T1",
    family: "team",
    expand: "panel",
    // TaskPanel projects its own per-subagent-type identity icon into the header
    // slot (LibraryBig for knowledge, Network otherwise) — so Workspace must not
    // also draw the generic chip, else two icons sit side by side.
    panelOwnsHeaderIcon: true,
    component: TaskResultBlock,
    panelComponent: TaskPanel,
  },
  // view_skill — 两种调用都走 T1，secondary 显示真实 metadata 而非字面 label：
  //   SKILL.md 读取 → `{skillName} · {真实描述文本}`
  //   资源读取      → `{skillName} · {资源文件名}`
  // component-driven 是必要的：description 由 useSkillList() 查表得到，
  // 不在 tool output 中携带（避免 LLM 输出冗余 + 减小 token），mapper 函数
  // 拿不到 hook。skill 正文（SKILL.md prose / 资源文件 body）从不下发——
  // 那才是 confidential IP，description / filename 是 metadata 可以露。
  view_skill: {
    name: "view_skill",
    icon: NotebookText,
    tier: "T1",
    family: "skill",
    expand: "none",
    component: ViewSkillComponent,
  },
  // view_tool_call — recover a compacted/dropped tool call's raw I/O by toolCallId. T1 inline
  // ("View tool call toolu_…"); the recovered body isn't surfaced (it's re-context for the model).
  view_tool_call: {
    name: "view_tool_call",
    icon: History,
    tier: "T1",
    family: "compaction",
    expand: "none",
    toRow: (part, { t }) => {
      const input = part.input as { toolCallId?: string } | undefined;
      const verb = t("tools.view_tool_call.verb", { defaultValue: "View tool call" });
      return {
        primary: buildVerbWithTarget(verb, input?.toolCallId),
      };
    },
  },
  // Memory tools are T1 (compact single-line), NOT T2 cards. Frequency is high (multiple
  // saves/recalls per session) so a T2 card per call would push real reasoning below the fold —
  // mainstream agents (ChatGPT, Claude.ai, Copilot) converged on T1 for the same reason.
  // But T1 ≠ black box: both use CollapsibleToolLine (like the search family), so the compact line
  // is click-to-expand. save reveals the persisted content; recall lists WHICH memories it surfaced
  // this turn — the one place that's auditable (the Memory page shows all memories, not the per-call
  // selection). Content is the user's OWN data, not confidential IP, so showing it on demand is fine.
  memory_save: {
    name: "memory_save",
    icon: BookMarked,
    tier: "T1",
    family: "memory",
    expand: "none",
    component: MemorySaveComponent,
  },
  memory_update: {
    name: "memory_update",
    icon: SquarePen,
    tier: "T1",
    family: "memory",
    expand: "none",
    component: MemoryUpdateComponent,
  },
  memory_delete: {
    name: "memory_delete",
    icon: Trash2,
    tier: "T1",
    family: "memory",
    expand: "none",
    component: MemoryDeleteComponent,
  },
  memory_recall: {
    name: "memory_recall",
    icon: TextSearch,
    tier: "T1",
    family: "memory",
    expand: "none",
    component: MemoryRecallComponent,
  },
  // inherit_context — the "inheritance receipt" (T2 card): on question drift, an
  // explicit per-conclusion verdict (carry / retain / drop) + scope judgment. No buttons —
  // the continue / fork / merge decision is a following `gate`, kept off this card so
  // one surface doesn't host two decision semantics.
  inherit_context: {
    name: "inherit_context",
    icon: GitBranch,
    tier: "T2",
    family: "memory",
    expand: "none",
    component: InheritContextInline,
  },

  // ── Advanced — Workbench ingestion (signal → auto-file) ──
  // Component-driven T1 (same lane as matching / save_research): a collapsible
  // narrative row whose body is a purpose-built view — candidates / identity grid /
  // signal-atom→outcome — not a generic key/value dump. Status rides the row's
  // secondary (生成商机 / 待复核 / 无候选).
  workbench_find_company: {
    name: "workbench_find_company",
    icon: Radar,
    tier: "T1",
    family: "search",
    expand: "none",
    component: WorkbenchFindCompanyComponent,
  },
  workbench_upsert_company: {
    name: "workbench_upsert_company",
    icon: Building2,
    tier: "T1",
    family: "search",
    expand: "none",
    component: WorkbenchUpsertCompanyComponent,
  },
  workbench_record_signal: {
    name: "workbench_record_signal",
    icon: Radar,
    tier: "T1",
    family: "search",
    expand: "none",
    component: WorkbenchRecordSignalComponent,
  },
  workbench_save_research: {
    name: "workbench_save_research",
    icon: Sparkles,
    tier: "T1",
    family: "search",
    expand: "none",
    component: WorkbenchSaveResearchComponent,
  },
  workbench_get_company: {
    name: "workbench_get_company",
    icon: Building2,
    tier: "T1",
    family: "search",
    expand: "none",
    component: WorkbenchCompanyReadComponent,
  },
  workbench_save_dossier_section: {
    name: "workbench_save_dossier_section",
    icon: NotebookText,
    tier: "T1",
    family: "search",
    expand: "none",
    component: WorkbenchSaveDossierComponent,
  },
  workbench_list_jobs: {
    name: "workbench_list_jobs",
    icon: Briefcase,
    tier: "T1",
    family: "search",
    expand: "none",
    component: WorkbenchListJobsComponent,
  },

  // ── Advanced — Job matching (candidate × job → JobMatch) ──
  // Component-driven (like read_file / memory): a collapsible narrative line whose
  // body lets the user inspect what the agent read/wrote — verify accuracy.
  matching_get_candidate: {
    name: "matching_get_candidate",
    icon: UserRound,
    tier: "T1",
    family: "search",
    expand: "none",
    component: MatchingCandidateComponent,
  },
  matching_get_job: {
    name: "matching_get_job",
    icon: Briefcase,
    tier: "T1",
    family: "search",
    expand: "none",
    component: MatchingJobComponent,
  },
  matching_save_match: {
    name: "matching_save_match",
    icon: Target,
    tier: "T1",
    family: "search",
    expand: "none",
    component: MatchingSaveMatchComponent,
  },

  // ── Career job-coach (resume / interview / mock phases) + suggested-action chips ──
  coach_get_state: {
    name: "coach_get_state",
    icon: History,
    tier: "T1",
    family: "search",
    expand: "none",
    component: CoachGetStateComponent,
  },
  resume_suggest: {
    name: "resume_suggest",
    icon: Sparkles,
    tier: "T1",
    family: "search",
    expand: "none",
    component: ResumeSuggestComponent,
  },
  resume_apply: {
    name: "resume_apply",
    icon: CheckCircle,
    tier: "T1",
    family: "search",
    expand: "none",
    component: ResumeApplyComponent,
  },
  resume_revert: {
    name: "resume_revert",
    icon: Undo2,
    tier: "T1",
    family: "search",
    expand: "none",
    component: ResumeRevertComponent,
  },
  interview_prep: {
    name: "interview_prep",
    icon: MessageSquare,
    tier: "T1",
    family: "search",
    expand: "none",
    component: InterviewPrepComponent,
  },
  interview_start: {
    name: "interview_start",
    icon: Mic,
    tier: "T1",
    family: "flow",
    expand: "none",
    component: InterviewStartComponent,
  },
  interview_get_state: {
    name: "interview_get_state",
    icon: History,
    tier: "T1",
    family: "search",
    expand: "none",
    component: InterviewGetStateComponent,
  },
  interview_advance: {
    name: "interview_advance",
    icon: MessageSquare,
    tier: "T1",
    family: "search",
    expand: "none",
    component: InterviewAdvanceComponent,
  },
  interview_finish: {
    name: "interview_finish",
    icon: Award,
    tier: "T1",
    family: "search",
    expand: "none",
    component: InterviewFinishComponent,
  },
  report_security_violation: {
    name: "report_security_violation",
    icon: ShieldAlert,
    tier: "T2",
    family: "flow",
    expand: "none",
    component: ReportSecurityViolationComponent,
  },
  suggest_actions: {
    name: "suggest_actions",
    icon: ListPlus,
    tier: "T2",
    family: "flow",
    expand: "none",
    component: SuggestActionsComponent,
  },

  // ── Advanced — Agent Team (5 unified tools, shared by Coordinator and Member) ──
  // Member-centric design: no UUIDs surface to the LLM; Coordinator references members
  // by name; one DAG declaration at team_create; failure recovery via team_replan.
  // team_create — T3 capability card (NOT a T1 narrative row): the heaviest agent
  // action deserves prominence. Renders an expanded roster by default (dependency
  // waves + per-member liveness), collapsible via its header (card chrome stays in
  // both states). `expand: "panel"` is kept so the tool is panel-eligible
  // (useToolPanelEntries) — clicking a member row drills into that member's full
  // stream in the workspace panel (too heavy for inline). The component
  // stopPropagations so the HEADER click toggles the card, not the panel.
  team_create: {
    name: "team_create",
    icon: Goal,
    tier: "T3",
    family: "team",
    expand: "panel",
    component: TeamCreateInline,
    panelComponent: TeamCreateComponent,
  },
  team_dissolve: {
    name: "team_dissolve",
    icon: UserMinus,
    tier: "T1",
    family: "team",
    expand: "none",
    component: TeamDissolveInline,
  },
  // team_replan — Coordinator's failure-recovery action. Cancel members + add new
  // ones in one atomic call. Inline renders a one-liner with concrete
  // cancelled/added names. Panel view intentionally absent: the cancel/add
  // plan is fully reflected in the parent team_create card's live state
  // (re-rendered from WS team:state-update events), so a separate detail
  // view would just duplicate that surface.
  team_replan: {
    name: "team_replan",
    icon: ClipboardPlus,
    tier: "T1",
    family: "team",
    expand: "none",
    component: TeamReplanInline,
  },
  // team_status — read-only snapshot. Inline renders a small ack (no detail
  // surface) while writing fresh data into teamStateStore — the team_create
  // live card consumes that and re-renders with full state.
  team_status: {
    name: "team_status",
    icon: Activity,
    tier: "T1",
    family: "team",
    expand: "none",
    component: TeamStatusInline,
  },
  team_send_message: {
    name: "team_send_message",
    icon: MessageSquare,
    tier: "T1",
    family: "team",
    expand: "none",
    component: TeamMessageInline,
  },

  // ── Advanced — Wait-and-Resume (Case C) ──
  wait_and_resume: {
    name: "wait_and_resume",
    icon: Clock,
    tier: "T1",
    family: "schedule",
    expand: "none",
    toRow: (part, { t }) => {
      const input = part.input as { delaySeconds?: number; reason?: string } | undefined;
      const seconds = input?.delaySeconds;
      const human = seconds != null ? humanDelay(seconds) : undefined;
      return {
        primary: human
          ? t("tools.wait.willResume", { delay: human, defaultValue: "Resume in {{delay}}" })
          : t("tools.wait.title", { defaultValue: "Wait and resume" }),
        secondary: input?.reason ? truncate(input.reason, 60) : undefined,
      };
    },
  },

  // ── Advanced — Draft Schedule (HITL: agent proposes, user confirms in chat) ──
  draft_schedule: {
    name: "draft_schedule",
    icon: Calendar,
    tier: "T3",
    family: "schedule",
    expand: "none",
    awaitsUser: true,
    component: DraftScheduleInlineComponent,
  },
};

/**
 * 按工具名获取客户端配置。
 * MCP 工具（serverName_toolName 格式）暂不支持，返回 undefined。
 */
export function getClientToolConfig(toolName: string): ClientToolConfig | undefined {
  return clientToolConfigs[toolName];
}

/**
 * 启动期一致性校验 — 防止 `TOOL_CONFIG_METAS` 里声明的工具在客户端没有渲染配置
 * （否则消息流里只会显示「Unknown tool」）。
 *
 * 从 `TOOL_KEY_TO_NAMES`（`@aibuddy/common` 单一事实源）展开每个 config key 对应
 * 的全部 tool name，逐个检查 `clientToolConfigs` 是否都有对应条目。
 *
 * 任何漂移立即抛错；在 web 和 desktop 的 renderer 入口调用一次即可。
 */
export function assertClientToolConfigsConsistent(): void {
  const expectedToolNames = TOOL_CONFIG_METAS.flatMap((meta) => {
    const names = TOOL_KEY_TO_NAMES[meta.key];
    if (!names) {
      throw new Error(
        `TOOL_CONFIG_METAS key "${meta.key}" has no entry in TOOL_KEY_TO_NAMES. ` +
          `Fix: add "${meta.key}": [...toolNames] to @aibuddy/common/ai/constants.ts.`,
      );
    }
    return names;
  });

  const missing = expectedToolNames.filter((name) => !(name in clientToolConfigs));
  if (missing.length > 0) {
    throw new Error(
      `clientToolConfigs is missing entries for tool names: ${missing.join(", ")}.\n` +
        `  Fix: add a ClientToolConfig for each missing name in packages/app/src/tools/client-tool-configs.tsx.`,
    );
  }

  // Tier ↔ field invariants — encodes design rules at boot time so future
  // additions don't silently drift. Each tool must have a way to render itself.
  const violations: string[] = [];
  for (const [name, config] of Object.entries(clientToolConfigs)) {
    if (config.tier === "T1" && !config.toRow && !config.component) {
      violations.push(`${name}: tier="T1" requires either \`toRow\` or \`component\``);
    }
    if (config.tier === "T2" && !config.toRow && !config.component) {
      violations.push(`${name}: tier="T2" requires either \`toRow\` or \`component\``);
    }
    if (config.tier === "T3" && !config.component) {
      violations.push(`${name}: tier="T3" requires \`component\``);
    }
    if (config.expand === "inline" && !config.panelComponent) {
      violations.push(`${name}: expand="inline" requires \`panelComponent\` for the expanded body`);
    }
    if (config.expand === "panel" && !config.panelComponent) {
      violations.push(`${name}: expand="panel" requires \`panelComponent\``);
    }
  }
  if (violations.length > 0) {
    throw new Error(
      `clientToolConfigs invariant violations:\n${violations.map((v) => `  - ${v}`).join("\n")}\n` +
        `  Fix: see @/tools/client-tool-configs.tsx for tier/family/expand contract.`,
    );
  }
}
