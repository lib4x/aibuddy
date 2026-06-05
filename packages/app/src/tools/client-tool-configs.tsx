/**
 * 客户端工具配置注册表
 *
 * 将工具名映射到 (tier, family, expand, awaitsUser) 四轴 + 渲染入口
 * (toRow / component / panelComponent / inputControl)。
 *
 * 三轴正交：
 *   tier   — 视觉密度（T1 单行 / T2 row + 可展开 panel / T3 自定义）
 *   family — 9-enum 身份（fs / exec / search / memory / kanban / team / ...）
 *   expand — 点击行为（none / inline / panel）
 *     - none   不可点击
 *     - inline 点击折叠/展开 inline 面板（T2 默认）—— body 嵌在 chat 流里
 *     - panel  点击在 workspace 右栏打开 panelComponent（仅 T3 团队类工具）
 *
 * T2 共享同一种交互：折叠态 = T1 row（verb · target），展开态 = T1 row + inline
 * panelComponent body。`toRow` 描述折叠态，`panelComponent` 复用渲染展开态 body
 * （ToolRoot 切到 displayMode="inline-expanded" 自动改 chrome）。
 *
 * `awaitsUser=true` 是 HITL 标记，触发 AgentInput.headerSlot 桥接。
 */

import type { ComponentType, ReactElement, ReactNode } from "react";
import type { TFunction } from "i18next";
import {
  Activity,
  Brain,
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
  Globe,
  History,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  ListTodo,
  MessageSquare,
  Move,
  Network,
  PlusCircle,
  SearchCheck,
  SquarePen,
  Terminal,
  User,
  UserMinus,
  Users,
} from "lucide-react";

import { TOOL_CONFIG_METAS, TOOL_KEY_TO_NAMES } from "@zapvol/common";
import type { ToolComponentProps, ToolDisplayMode, ZapvolToolPart } from "@zapvol/common";

import { cn, formatBytes, getToolStatus, humanDelay, truncate } from "@/lib/utils";
import { AskUserQuestionFormPanel, AskUserQuestionInlineComponent } from "@/tools/components/ask-user-question";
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
import {
  KanbanCreateCardInline,
  KanbanGetBoardInline,
  KanbanListBoardsInline,
  KanbanMoveCardInline,
  KanbanUpdateCardInline,
} from "@/tools/components/kanban";
import { ReflectComponent } from "@/tools/components/reflect";
import { ShellComponent } from "@/tools/components/shell";
import { TaskComponent } from "@/tools/components/task";
import { TavilySearchComponent } from "@/tools/components/tavily-search";
import { TeamDissolveInline, TeamMessageInline, TeamReplanInline } from "@/tools/components/team-inline";
import { TeamCreateComponent, TeamCreateInline } from "@/tools/components/team-spawn";
import { TeamStatusInline } from "@/tools/components/team-status";
import { ViewSkillComponent } from "@/tools/components/view-skill";
import { WriteTodosComponent } from "@/tools/components/write-todos";

// ── Row primary helper ────────────────────────────────────────

/**
 * T1 / T2-row primary 复合渲染：verb (继承 foreground/85) · target (mono · muted)。
 * 中圆点用 muted/50, 弱于两侧主文本, 起分隔不抢戏。T2 折叠态跟 T1 视觉一致,
 * 同一个 helper 复用。
 */
function buildVerbWithTarget(verb: string, target: ReactNode, opts?: { mono?: boolean }): ReactNode {
  return (
    <>
      <span>{verb}</span>
      {target != null && target !== "" && (
        <>
          <span className="text-muted-foreground/50"> · </span>
          <span className={cn("text-muted-foreground/85", opts?.mono && "font-mono")}>{target}</span>
        </>
      )}
    </>
  );
}

// ── 客户端工具配置类型 ────────────────────────────────────────

/**
 * Functional family — drives Header microcomponent selection (search pill,
 * file path, terminal command, agent card …) and identity styling.
 */
export type ToolFamily =
  | "flow"
  | "fs"
  | "exec"
  | "search"
  | "memory"
  | "skill"
  | "kanban"
  | "team"
  | "schedule"
  | "browser";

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
   * Tier — drives chat-side rendering:
   *   T1 — single row, read-only zero-payload (memory, browser, list)
   *   T2 — row collapsed + inline panel expanded (fs / exec / search / task)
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
  toRow?: (part: ZapvolToolPart, ctx: ToolMapperContext) => ToolRowProps;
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
  write_todos: {
    name: "write_todos",
    icon: ListTodo,
    tier: "T3",
    family: "flow",
    expand: "none",
    component: WriteTodosComponent,
  },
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

  // ── System — filesystem (all T2 + expand="panel") ──
  ls: {
    name: "ls",
    icon: Folders,
    tier: "T2",
    family: "fs",
    expand: "inline",
    panelComponent: FsLsComponent,
    toRow: (part, { t }) => {
      const input = part.input as { path?: string; recursive?: boolean } | undefined;
      const output = part.output as { totalCount?: number } | undefined;
      const verb = t("tools.fs.list", { defaultValue: "List files" });
      return {
        primary: buildVerbWithTarget(verb, input?.path ?? ".", { mono: true }),
        secondary:
          output?.totalCount != null
            ? t("tools.fs.entries", { count: output.totalCount, defaultValue: "{{count}} entries" })
            : undefined,
      };
    },
  },
  read_file: {
    name: "read_file",
    icon: FileText,
    tier: "T2",
    family: "fs",
    expand: "inline",
    panelComponent: FsReadFileComponent,
    toRow: (part, { t }) => {
      const input = part.input as { path?: string } | undefined;
      const output = part.output as { linesRead?: number } | undefined;
      const { isDone } = getToolStatus(part.state);
      const secondary =
        isDone && output?.linesRead != null
          ? t("tools.fs.lines", { count: output.linesRead, defaultValue: "{{count}} lines" })
          : undefined;
      return {
        primary: buildVerbWithTarget(t("tools.fs.read", { defaultValue: "Read file" }), input?.path, { mono: true }),
        secondary,
      };
    },
  },
  write_file: {
    name: "write_file",
    icon: FilePen,
    tier: "T2",
    family: "fs",
    expand: "inline",
    panelComponent: FsWriteFileComponent,
    toRow: (part, { t }) => {
      const input = part.input as { path?: string } | undefined;
      const output = part.output as { bytesWritten?: number; created?: boolean } | undefined;
      const { isDone } = getToolStatus(part.state);
      const sizeLabel = isDone && output?.bytesWritten != null ? formatBytes(output.bytesWritten) : undefined;
      const secondary = sizeLabel
        ? output?.created
          ? t("tools.fs.created", { size: sizeLabel, defaultValue: "Created · {{size}}" })
          : t("tools.fs.overwritten", { size: sizeLabel, defaultValue: "Overwritten · {{size}}" })
        : undefined;
      return {
        primary: buildVerbWithTarget(t("tools.fs.write", { defaultValue: "Write file" }), input?.path, { mono: true }),
        secondary,
      };
    },
  },
  edit_file: {
    name: "edit_file",
    icon: FileDiff,
    tier: "T2",
    family: "fs",
    expand: "inline",
    panelComponent: FsEditFileComponent,
    toRow: (part, { t }) => {
      const input = part.input as { path?: string } | undefined;
      const output = part.output as { operationsApplied?: number; linesChanged?: number } | undefined;
      const { isDone } = getToolStatus(part.state);
      const ops = output?.operationsApplied;
      const lines = output?.linesChanged;
      const secondary =
        isDone && ops != null && lines != null
          ? t("tools.fs.editStats", {
              ops,
              lines,
              defaultValue: "{{ops}} edits · {{lines}} lines changed",
            })
          : undefined;
      return {
        primary: buildVerbWithTarget(t("tools.fs.edit", { defaultValue: "Edit file" }), input?.path, { mono: true }),
        secondary,
      };
    },
  },
  grep: {
    name: "grep",
    icon: FolderSearch,
    tier: "T2",
    family: "fs",
    expand: "inline",
    panelComponent: FsGrep,
    toRow: (part, { t }) => {
      const input = part.input as { pattern?: string } | undefined;
      const output = part.output as { totalMatches?: number; filesSearched?: number } | undefined;
      const { isDone } = getToolStatus(part.state);
      const secondary =
        isDone && output
          ? t("tools.fs.grepStats", {
              matches: output.totalMatches ?? 0,
              files: output.filesSearched ?? 0,
              defaultValue: "{{matches}} matches in {{files}} files",
            })
          : undefined;
      const grepVerb = t("tools.fs.grep", { defaultValue: "Grep" });
      const primary = input?.pattern ? (
        <>
          <span>{grepVerb}</span>
          <span className="text-muted-foreground/50"> · </span>
          <span className="text-muted-foreground/85 font-mono">/{input.pattern}/</span>
        </>
      ) : (
        grepVerb
      );
      return { primary, secondary };
    },
  },
  glob: {
    name: "glob",
    icon: FileSearch,
    tier: "T2",
    family: "fs",
    expand: "inline",
    panelComponent: FsGlob,
    toRow: (part, { t }) => {
      const input = part.input as { pattern?: string } | undefined;
      const output = part.output as { totalMatches?: number; truncated?: boolean } | undefined;
      const { isDone } = getToolStatus(part.state);
      const secondary =
        isDone && output
          ? t("tools.fs.globStats", {
              count: output.totalMatches ?? 0,
              defaultValue: "{{count}} matches{{truncated}}",
              truncated: output.truncated ? " (truncated)" : "",
            })
          : undefined;
      const globVerb = t("tools.fs.glob", { defaultValue: "Glob" });
      const primary = input?.pattern ? (
        <>
          <span>{globVerb}</span>
          <span className="text-muted-foreground/50"> · </span>
          <span className="text-muted-foreground/85 font-mono">{input.pattern}</span>
        </>
      ) : (
        globVerb
      );
      return { primary, secondary };
    },
  },

  // ── System — execute ──
  execute: {
    name: "execute",
    icon: Terminal,
    tier: "T2",
    family: "exec",
    expand: "inline",
    panelComponent: ShellComponent,
    toRow: (part, { t }) => {
      const input = part.input as { command?: string } | undefined;
      const output = part.output as { exitCode?: number; executionTime?: number } | undefined;
      const { isPending, isError } = getToolStatus(part.state);
      const elapsed = output?.executionTime != null ? `${(output.executionTime / 1000).toFixed(1)}s` : undefined;
      const exitOk = output?.exitCode === 0;
      const secondary = (() => {
        if (isPending) return undefined;
        if (!output || output.exitCode == null) return undefined;
        if (!exitOk) return t("tools.exec.exit", { code: output.exitCode, defaultValue: "Exit {{code}}" });
        if (elapsed) return t("tools.exec.okElapsed", { elapsed, defaultValue: "Completed · {{elapsed}}" });
        return t("tools.exec.ok", { defaultValue: "Completed" });
      })();
      return {
        primary: buildVerbWithTarget(t("tools.exec.run", { defaultValue: "Run script" }), input?.command, {
          mono: true,
        }),
        secondary,
        iconColor: !isError && output && !exitOk ? "text-warning" : undefined,
      };
    },
  },

  // ── System — search ──
  tavily_search: {
    name: "tavily_search",
    icon: Globe,
    tier: "T2",
    family: "search",
    expand: "inline",
    panelComponent: TavilySearchComponent,
    toRow: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as { results?: unknown[] } | undefined;
      const { isPending } = getToolStatus(part.state);

      if (isPending && !input?.query) {
        return { primary: t("tools.search.searching", { defaultValue: "Searching…" }) };
      }

      const webVerb = t("tools.search.web", { defaultValue: "Web search" });
      const target = input?.query ? `"${input.query}"` : undefined;
      const count = output?.results?.length;
      const secondary =
        !isPending && count != null
          ? t("tools.search.foundCount", { count, defaultValue: "{{count}} results" })
          : undefined;
      return {
        primary: buildVerbWithTarget(webVerb, target),
        secondary,
      };
    },
  },

  exa_people_search: {
    name: "exa_people_search",
    icon: User,
    tier: "T2",
    family: "search",
    expand: "inline",
    panelComponent: SearchPeopleComponent,
    toRow: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as { results?: unknown[] } | undefined;
      const { isPending } = getToolStatus(part.state);

      if (isPending && !input?.query) {
        return { primary: t("tools.search.searching", { defaultValue: "Searching…" }) };
      }
      const verb = t("tools.search.people", { defaultValue: "People search" });
      const target = input?.query ? `"${input.query}"` : undefined;
      const count = output?.results?.length;
      const secondary =
        !isPending && count != null
          ? t("tools.search.foundPeople", { count, defaultValue: "{{count}} people" })
          : undefined;
      return {
        primary: buildVerbWithTarget(verb, target),
        secondary,
      };
    },
  },
  exa_company_search: {
    name: "exa_company_search",
    icon: Building2,
    tier: "T2",
    family: "search",
    expand: "inline",
    panelComponent: SearchCompaniesComponent,
    toRow: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as { results?: unknown[] } | undefined;
      const { isPending } = getToolStatus(part.state);

      if (isPending && !input?.query) {
        return { primary: t("tools.search.searching", { defaultValue: "Searching…" }) };
      }
      const verb = t("tools.search.companies", { defaultValue: "Company search" });
      const target = input?.query ? `"${input.query}"` : undefined;
      const count = output?.results?.length;
      const secondary =
        !isPending && count != null
          ? t("tools.search.foundCompanies", { count, defaultValue: "{{count}} companies" })
          : undefined;
      return {
        primary: buildVerbWithTarget(verb, target),
        secondary,
      };
    },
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
      const { isPending } = getToolStatus(part.state);
      const count = output?.tools?.length;

      if (isPending && !input?.query) {
        return { primary: t("tools.search.searching", { defaultValue: "Searching…" }) };
      }

      const verb = t("tools.toolSearch.title", { defaultValue: "Tool search" });
      const target = input?.query ? `"${input.query}"` : undefined;
      return {
        primary: buildVerbWithTarget(verb, target),
        secondary: count != null ? t("tools.toolSearch.found", { count, defaultValue: "{{count}} tools" }) : undefined,
      };
    },
  },

  // ── Advanced ──
  reflect: {
    name: "reflect",
    icon: Lightbulb,
    tier: "T3",
    family: "flow",
    expand: "none",
    component: ReflectComponent,
  },
  task: {
    name: "task",
    icon: Network,
    tier: "T2",
    family: "team",
    expand: "inline",
    panelComponent: TaskComponent,
    toRow: (part, { t }) => {
      const input = part.input as { subagent_type?: string; description?: string } | undefined;
      const output = part.output as { steps?: number; status?: "completed" | "aborted" | "error" } | undefined;
      const { isPending } = getToolStatus(part.state);
      const taskWarn = output?.status === "error" || output?.status === "aborted";
      const verb = isPending
        ? t("tools.task.title", { defaultValue: "Subagent task" })
        : input?.subagent_type
          ? t("tools.task.subagent", { type: input.subagent_type, defaultValue: "{{type}} subagent" })
          : t("tools.task.title", { defaultValue: "Subagent task" });
      const target = input?.description ? truncate(input.description, 64) : undefined;
      const secondary =
        !isPending && output?.steps != null
          ? t("tools.task.steps", { count: output.steps, defaultValue: "{{count}} steps" })
          : undefined;
      return {
        primary: buildVerbWithTarget(verb, target),
        secondary,
        iconColor: taskWarn ? "text-warning" : undefined,
      };
    },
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
    icon: FileText,
    tier: "T1",
    family: "skill",
    expand: "none",
    component: ViewSkillComponent,
  },
  // view_turn — V4 compaction escape hatch. T1 inline (single-line: "View turn
  // a5_id"); the actual messages body isn't surfaced (it's only re-context for
  // the model, identical to data the user can already see in chat history).
  view_turn: {
    name: "view_turn",
    icon: History,
    tier: "T1",
    family: "compaction",
    expand: "none",
    toRow: (part, { t }) => {
      const input = part.input as { assistantId?: string } | undefined;
      const verb = t("tools.view_turn.verb", { defaultValue: "View turn" });
      return {
        primary: buildVerbWithTarget(verb, input?.assistantId, { mono: true }),
      };
    },
  },
  // Memory tools are T1 (compact single-line), NOT T2 cards. Frequency is high
  // (multiple saves/recalls per session) and per-call information density is low
  // ("agent remembered X" carries no payload the user reads). T2 would amplify
  // the recurring "noise" while delivering no extra value — every save_memory
  // taking up 80–100px in chat stream pushes real reasoning below the fold.
  // Mainstream agents (ChatGPT, Claude.ai, Copilot) converged on T1 for the
  // same reason. Sensitive memory CONTENT stays off the chat stream entirely —
  // surfaced in the Memory page (settings-level audit), not inline.
  save_memory: {
    name: "save_memory",
    icon: Brain,
    tier: "T1",
    family: "memory",
    expand: "none",
    toRow: (part, { t }) => {
      const input = part.input as { name?: string; type?: "user" | "feedback" | "project" | "reference" } | undefined;
      const { isPending } = getToolStatus(part.state);

      // Loading-only with no input: 用字符串走 Shimmer 动画;一旦 input.name 到了就切到
      // verb + target 复合 primary,信息密度优先于 shimmer。
      if (isPending && !input?.name) {
        return { primary: t("tools.memory.saving", { defaultValue: "Saving…" }) };
      }

      const verb = t("tools.memory.saveAction", { defaultValue: "Save memory" });
      const secondary =
        !isPending && input?.type ? t(`tools.memory.type.${input.type}`, { defaultValue: input.type }) : undefined;

      return {
        primary: buildVerbWithTarget(verb, input?.name, { mono: true }),
        secondary,
      };
    },
  },
  recall_memory: {
    name: "recall_memory",
    icon: Brain,
    tier: "T1",
    family: "memory",
    expand: "none",
    toRow: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as { memories?: Array<{ filename?: string; description?: string }> } | undefined;
      const { isPending } = getToolStatus(part.state);
      const memories = output?.memories ?? [];

      if (isPending && !input?.query) {
        return { primary: t("tools.memory.searching", { defaultValue: "Searching…" }) };
      }

      const verb = t("tools.memory.recallAction", { defaultValue: "Recall memory" });
      const target = input?.query ? `“${input.query}”` : undefined;
      const secondary =
        !isPending && memories.length > 0
          ? t("tools.memory.foundCount", {
              count: memories.length,
              defaultValue: "{{count}} memories",
            })
          : undefined;

      return {
        primary: buildVerbWithTarget(verb, target),
        secondary,
      };
    },
  },

  // ── System — Browser Use ──
  browser: {
    name: "browser",
    icon: Globe,
    tier: "T1",
    family: "browser",
    expand: "none",
    toRow: (part, { t }) => {
      const input = part.input as
        | {
            action?: {
              type?: string;
              url?: string;
              uid?: string;
              selector?: string;
              text?: string;
              key?: string;
              tabId?: number;
            };
          }
        | undefined;
      const a = input?.action;
      const actionType = a?.type ?? "browser";
      const verb = t(`tools.browser.${actionType}`, { defaultValue: actionType });
      const target = a?.url
        ? truncate(a.url, 48)
        : a?.uid
          ? `#${a.uid}`
          : a?.selector
            ? truncate(a.selector, 48)
            : a?.key
              ? `"${a.key}"`
              : a?.text
                ? `"${truncate(a.text, 32)}"`
                : undefined;
      const useMono = Boolean(a?.url || a?.uid || a?.selector);
      return {
        primary: buildVerbWithTarget(verb, target, { mono: useMono }),
      };
    },
  },

  // ── Advanced — Agent Team (5 unified tools, shared by Lead and Member) ──
  // Member-centric design: no UUIDs surface to the LLM; Lead references members
  // by name; one DAG declaration at team_create; failure recovery via team_replan.
  team_create: {
    name: "team_create",
    icon: Users,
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
  // team_replan — Lead's failure-recovery action. Cancel members + add new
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

  // ── Advanced — Kanban (5 tool names) ──
  kanban_list_boards: {
    name: "kanban_list_boards",
    icon: LayoutGrid,
    tier: "T2",
    family: "kanban",
    expand: "none",
    component: KanbanListBoardsInline,
  },
  kanban_get_board: {
    name: "kanban_get_board",
    icon: LayoutDashboard,
    tier: "T1",
    family: "kanban",
    expand: "none",
    component: KanbanGetBoardInline,
  },
  kanban_create_card: {
    name: "kanban_create_card",
    icon: PlusCircle,
    tier: "T2",
    family: "kanban",
    expand: "none",
    component: KanbanCreateCardInline,
  },
  kanban_update_card: {
    name: "kanban_update_card",
    icon: SquarePen,
    tier: "T2",
    family: "kanban",
    expand: "none",
    component: KanbanUpdateCardInline,
  },
  kanban_move_card: {
    name: "kanban_move_card",
    icon: Move,
    tier: "T2",
    family: "kanban",
    expand: "none",
    component: KanbanMoveCardInline,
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
 * 从 `TOOL_KEY_TO_NAMES`（`@zapvol/common` 单一事实源）展开每个 config key 对应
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
          `Fix: add "${meta.key}": [...toolNames] to @zapvol/common/ai/constants.ts.`,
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
