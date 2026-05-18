/**
 * 客户端工具配置注册表
 *
 * 将工具名映射到 (tier, family, expand, awaitsUser) 四轴 + 渲染入口
 * (toRow / toCard / component / panelComponent / inputControl)。
 *
 * 三轴正交：
 *   tier   — 视觉密度（T1 单行 / T2 卡 / T3 自定义）
 *   family — 9-enum 身份（fs / exec / search / memory / kanban / team / ...）
 *   expand — 点击行为（none / panel）
 *
 * `awaitsUser=true` 是 HITL 标记，触发 AgentInput.headerSlot 桥接。
 */

import type { ComponentType, ReactElement, ReactNode } from "react";
import type { TFunction } from "i18next";
import {
  Activity,
  Bot,
  Brain,
  Building2,
  Calendar,
  CheckCircle,
  CircleHelp,
  ClipboardPlus,
  Clock,
  FileEdit,
  FilePlus,
  FileSearch,
  FileText,
  Flag,
  FolderOpen,
  Globe,
  Inbox,
  LayoutDashboard,
  LayoutGrid,
  Lightbulb,
  ListTodo,
  MessageSquare,
  Move,
  PlusCircle,
  Search,
  SearchCheck,
  SquarePen,
  Terminal,
  User,
  UserMinus,
  Users,
} from "lucide-react";

import { TOOL_CONFIG_METAS, TOOL_KEY_TO_NAMES } from "@zapvol/common";
import type { ToolComponentProps, ToolDisplayMode, ZapvolToolPart } from "@zapvol/common";

import { cn, formatBytes, getToolPhase, humanDelay, truncate } from "@/lib/utils";
import { type ToolActivityTone } from "@/components/ai-elements/tool-activity-card";
import { ToolGridBody, ToolGridCell } from "@/components/ai-elements/tool-grid";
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
import { TeamDissolveInline, TeamMessageInline, TeamTaskInline } from "@/tools/components/team-inline";
import { TeamCreateComponent, TeamCreateInline } from "@/tools/components/team-spawn";
import { TeamStatusInline } from "@/tools/components/team-status";
import { ViewSkillComponent } from "@/tools/components/view-skill";
import { WriteTodosComponent } from "@/tools/components/write-todos";

// ── Filesystem body bits ──────────────────────────────────────
// 给 fs 类工具的 chat-stream 卡片补充内容预览/diff/匹配列表,
// 让 agent 的 read/edit/write/grep/glob 操作在聊天流里"看得见做了什么",
// 而不是只剩统计数字。

function basename(p: string): string {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

/** Mono code block preview — first N lines of content. */
function CodePreview({ content, maxLines = 5 }: { content: string; maxLines?: number }) {
  const lines = content.split("\n");
  const visible = lines.slice(0, maxLines);
  const truncated = lines.length > maxLines;
  return (
    <div className="font-mono text-[11px] leading-snug">
      {visible.map((line, i) => (
        <div key={i} className="text-foreground/85 truncate">
          {line || " "}
        </div>
      ))}
      {truncated && <div className="text-muted-foreground/60">…</div>}
    </div>
  );
}

/** Two-block mini diff: removed lines (red) + added lines (green), capped. */
function MiniDiff({ oldStr, newStr, maxPerSide = 3 }: { oldStr: string; newStr: string; maxPerSide?: number }) {
  const oldLines = oldStr.split("\n");
  const newLines = newStr.split("\n");
  const oldVisible = oldLines.slice(0, maxPerSide);
  const newVisible = newLines.slice(0, maxPerSide);
  const oldTruncated = oldLines.length > maxPerSide;
  const newTruncated = newLines.length > maxPerSide;
  return (
    <div className="-mx-3.5 font-mono text-[11px] leading-snug">
      {oldVisible.map((line, i) => (
        <div key={`-${i}`} className="truncate bg-red-500/10 px-3.5 text-red-700 dark:text-red-400">
          <span className="inline-block w-3 text-red-500/60 select-none">-</span>
          {line || " "}
        </div>
      ))}
      {oldTruncated && <div className="px-3.5 text-red-500/60 select-none"> …</div>}
      {newVisible.map((line, i) => (
        <div key={`+${i}`} className="truncate bg-green-500/10 px-3.5 text-green-700 dark:text-green-400">
          <span className="inline-block w-3 text-green-500/60 select-none">+</span>
          {line || " "}
        </div>
      ))}
      {newTruncated && <div className="px-3.5 text-green-500/60 select-none"> …</div>}
    </div>
  );
}

/** Vertical list of `file:line  content` for grep matches. */
function GrepMatchList({
  matches,
  maxCount = 4,
}: {
  matches: Array<{ file: string; line: number; content: string }>;
  maxCount?: number;
}) {
  const visible = matches.slice(0, maxCount);
  return (
    <div className="space-y-0.5 font-mono text-[11px] leading-snug">
      {visible.map((m, i) => (
        <div key={i} className="flex min-w-0 items-baseline gap-2">
          <span className="text-muted-foreground/70 shrink-0 truncate">
            {basename(m.file)}:{m.line}
          </span>
          <span className="text-foreground/85 min-w-0 flex-1 truncate">{m.content}</span>
        </div>
      ))}
    </div>
  );
}

// ── Search-family helper ──────────────────────────────────────

function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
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

/** Click-to-expand semantics. "none" = inline only. "panel" = workspace right side. */
export type ToolExpand = "none" | "panel";

/** Output of `toRow` — props passed to ToolCompactRow (T1). */
export interface ToolRowProps {
  primary: ReactNode;
  secondary?: ReactNode;
  iconColor?: string;
}

/** Output of `toCard` — props passed to ToolActivityCard (T2). */
export interface ToolCardProps {
  actionLabel: ReactNode;
  tone?: ToolActivityTone;
  primary?: ReactNode;
  secondary?: ReactNode;
  pills?: ReactNode;
  bodyExtra?: ReactNode;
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
  /** Tier — T1 row, T2 card, T3 custom component. Drives chat-side rendering. */
  tier: "T1" | "T2" | "T3";
  /** Functional family — drives Header microcomponent + identity styling. */
  family: ToolFamily;
  /** Click-to-expand semantics. "none" = not clickable; "panel" = expands in workspace. */
  expand: ToolExpand;
  /** Marks HITL — surfaces inputControl in AgentInput.headerSlot. */
  awaitsUser?: boolean;
  /** T1 data mapper. Required when tier === "T1" and no `component` is provided. */
  toRow?: (part: ZapvolToolPart, ctx: ToolMapperContext) => ToolRowProps;
  /** T2 data mapper. Required when tier === "T2" and no `component` is provided. */
  toCard?: (part: ZapvolToolPart, ctx: ToolMapperContext) => ToolCardProps;
  /** Component-driven chat-side render. Used by T3 always; by T1/T2 when hooks are needed. */
  component?(props: ToolComponentProps): ReactElement | null;
  /** Workspace/right-panel rich view. Required when expand === "panel". */
  panelComponent?(props: ToolComponentProps): ReactElement | null;
  /** HITL compact controls rendered into AgentInput.headerSlot. Used with awaitsUser=true. */
  inputControl?(props: ToolComponentProps): ReactElement | null;
}

/**
 * Derive the legacy `ToolDisplayMode` from the new orthogonal axes for
 * `ToolViewProvider`. Layout precedence: HITL banner takes priority over
 * panel/inline so that awaitsUser tools always get the primary banner.
 */
export function deriveDisplayMode(config: ClientToolConfig): ToolDisplayMode {
  if (config.awaitsUser) return "hitl";
  if (config.expand === "panel") return "panel";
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
    icon: FolderOpen,
    tier: "T1",
    family: "fs",
    expand: "panel",
    panelComponent: FsLsComponent,
    toRow: (part, { t }) => {
      const input = part.input as { path?: string; recursive?: boolean } | undefined;
      const output = part.output as { totalCount?: number } | undefined;
      return {
        primary: <span className="font-mono">{input?.path ?? "."}</span>,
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
    expand: "panel",
    panelComponent: FsReadFileComponent,
    toCard: (part, { t }) => {
      const input = part.input as { path?: string } | undefined;
      const output = part.output as { content?: string; linesRead?: number; totalLines?: number } | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const summary =
        output?.linesRead != null
          ? t("tools.fs.lines", { count: output.linesRead, defaultValue: "{{count}} lines" })
          : undefined;
      const bodyExtra =
        !isLoading && !isError && output?.content ? (
          <div>
            <CodePreview content={output.content} maxLines={5} />
            {summary && <p className="text-muted-foreground/70 mt-2 text-right text-[11px] leading-snug">{summary}</p>}
          </div>
        ) : !isLoading && !isError && summary ? (
          <p className="text-muted-foreground/70 text-right text-[11px] leading-snug">{summary}</p>
        ) : undefined;
      return {
        actionLabel: <span className="font-mono">{input?.path ?? "..."}</span>,
        tone: "neutral",
        bodyExtra,
      };
    },
  },
  write_file: {
    name: "write_file",
    icon: FilePlus,
    tier: "T2",
    family: "fs",
    expand: "panel",
    panelComponent: FsWriteFileComponent,
    toCard: (part, { t }) => {
      const input = part.input as { path?: string; content?: string } | undefined;
      const output = part.output as { bytesWritten?: number; created?: boolean } | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const sizeLabel = output?.bytesWritten != null ? formatBytes(output.bytesWritten) : undefined;
      const summary = sizeLabel
        ? output?.created
          ? t("tools.fs.created", { size: sizeLabel, defaultValue: "Created · {{size}}" })
          : t("tools.fs.overwritten", { size: sizeLabel, defaultValue: "Overwritten · {{size}}" })
        : undefined;

      const bodyExtra =
        !isLoading && !isError && input?.content ? (
          <div>
            <CodePreview content={input.content} maxLines={5} />
            {summary && <p className="text-muted-foreground/70 mt-2 text-right text-[11px] leading-snug">{summary}</p>}
          </div>
        ) : !isLoading && !isError && summary ? (
          <p className="text-muted-foreground/70 text-right text-[11px] leading-snug">{summary}</p>
        ) : undefined;

      return {
        actionLabel: <span className="font-mono">{input?.path ?? "..."}</span>,
        tone: "neutral",
        bodyExtra,
      };
    },
  },
  edit_file: {
    name: "edit_file",
    icon: FileEdit,
    tier: "T2",
    family: "fs",
    expand: "panel",
    panelComponent: FsEditFileComponent,
    toCard: (part, { t }) => {
      const input = part.input as { path?: string; old_string?: string; new_string?: string } | undefined;
      const output = part.output as { operationsApplied?: number; linesChanged?: number } | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const ops = output?.operationsApplied;
      const lines = output?.linesChanged;
      const summary =
        ops != null && lines != null
          ? t("tools.fs.editStats", {
              ops,
              lines,
              defaultValue: "{{ops}} edits · {{lines}} lines changed",
            })
          : undefined;

      const bodyExtra =
        !isLoading && !isError && (input?.old_string || input?.new_string) ? (
          <div>
            <MiniDiff oldStr={input.old_string ?? ""} newStr={input.new_string ?? ""} maxPerSide={3} />
            {summary && <p className="text-muted-foreground/70 mt-2 text-right text-[11px] leading-snug">{summary}</p>}
          </div>
        ) : !isLoading && !isError && summary ? (
          <p className="text-muted-foreground/70 text-right text-[11px] leading-snug">{summary}</p>
        ) : undefined;

      return {
        actionLabel: <span className="font-mono">{input?.path ?? "..."}</span>,
        tone: "neutral",
        bodyExtra,
      };
    },
  },
  grep: {
    name: "grep",
    icon: FileSearch,
    tier: "T2",
    family: "fs",
    expand: "panel",
    panelComponent: FsGrep,
    toCard: (part, { t }) => {
      const input = part.input as { pattern?: string } | undefined;
      const output = part.output as
        | {
            matches?: Array<{ file: string; line: number; content: string }>;
            files?: string[];
            totalMatches?: number;
            filesSearched?: number;
          }
        | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const matches = output?.matches ?? [];
      const files = output?.files ?? [];
      const totalMatches = output?.totalMatches ?? 0;

      const summary =
        !isLoading && !isError && output
          ? t("tools.fs.grepStats", {
              matches: totalMatches,
              files: output.filesSearched ?? 0,
              defaultValue: "{{matches}} matches in {{files}} files",
            })
          : undefined;

      // Prefer match-content view; fall back to file list (files_with_matches mode);
      // count-only mode → just summary.
      const bodyExtra =
        !isLoading && !isError && matches.length > 0 ? (
          <div>
            <GrepMatchList matches={matches} maxCount={4} />
            {summary && <p className="text-muted-foreground/70 mt-2 text-right text-[11px] leading-snug">{summary}</p>}
          </div>
        ) : !isLoading && !isError && files.length > 0 ? (
          <ToolGridBody
            cells={files.slice(0, 4).map((f, i) => (
              <ToolGridCell
                key={i}
                flat
                icon={<FileText className="text-muted-foreground/60 size-3.5" />}
                title={<span className="font-mono">{basename(f)}</span>}
              />
            ))}
            summary={summary ?? ""}
          />
        ) : !isLoading && !isError && summary ? (
          // 0 matches 空态：跟 kanban 0 cards、系统 inline empty 同款居中 Inbox + 文案
          <div className="flex items-center justify-center gap-1.5 py-0.5">
            <Inbox className="text-muted-foreground/40 size-3.5" strokeWidth={1.5} />
            <span className="text-muted-foreground/60 text-xs">{summary}</span>
          </div>
        ) : undefined;

      return {
        actionLabel: input?.pattern ? (
          <span className="font-mono">/{input.pattern}/</span>
        ) : (
          t("tools.fs.grep", { defaultValue: "Grep" })
        ),
        tone: "neutral",
        bodyExtra,
      };
    },
  },
  glob: {
    name: "glob",
    icon: Search,
    tier: "T2",
    family: "fs",
    expand: "panel",
    panelComponent: FsGlob,
    toCard: (part, { t }) => {
      const input = part.input as { pattern?: string } | undefined;
      const output = part.output as
        | {
            matches?: Array<{ relativePath: string; type: "file" | "directory" }>;
            totalMatches?: number;
            truncated?: boolean;
          }
        | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const matches = output?.matches ?? [];
      const visible = matches.slice(0, 4);

      const bodyExtra =
        !isLoading && !isError && matches.length > 0 ? (
          <ToolGridBody
            cells={visible.map((m, i) => (
              <ToolGridCell
                key={i}
                flat
                icon={
                  m.type === "directory" ? (
                    <FolderOpen className="text-muted-foreground/60 size-3.5" />
                  ) : (
                    <FileText className="text-muted-foreground/60 size-3.5" />
                  )
                }
                title={<span className="font-mono">{m.relativePath}</span>}
              />
            ))}
            summary={t("tools.fs.globStats", {
              count: output?.totalMatches ?? matches.length,
              defaultValue: "{{count}} matches{{truncated}}",
              truncated: output?.truncated ? " (truncated)" : "",
            })}
          />
        ) : !isLoading && !isError && output ? (
          // 0 matches 空态：显式语义 "0 matches" 而非系统兜底的 "No result"——
          // glob 成功跑完、pattern 有效、只是没匹配到，是有意义的 0 结果。
          <div className="flex items-center justify-center gap-1.5 py-0.5">
            <Inbox className="text-muted-foreground/40 size-3.5" strokeWidth={1.5} />
            <span className="text-muted-foreground/60 text-xs">
              {t("tools.fs.globStats", {
                count: 0,
                defaultValue: "{{count}} matches{{truncated}}",
                truncated: "",
              })}
            </span>
          </div>
        ) : undefined;

      return {
        actionLabel: input?.pattern ? (
          <span className="font-mono">{input.pattern}</span>
        ) : (
          t("tools.fs.glob", { defaultValue: "Glob" })
        ),
        tone: "neutral",
        bodyExtra,
      };
    },
  },

  // ── System — execute ──
  execute: {
    name: "execute",
    icon: Terminal,
    tier: "T2",
    family: "exec",
    expand: "panel",
    panelComponent: ShellComponent,
    toCard: (part, { t }) => {
      const input = part.input as { command?: string } | undefined;
      const output = part.output as { exitCode?: number; executionTime?: number; result?: string } | undefined;
      const { isLoading } = getToolPhase(part.state);
      const elapsed = output?.executionTime != null ? `${(output.executionTime / 1000).toFixed(1)}s` : undefined;
      const exitOk = output?.exitCode === 0;
      const summary = (() => {
        if (!output || output.exitCode == null) return undefined;
        if (!exitOk) return t("tools.exec.exit", { code: output.exitCode, defaultValue: "Exit {{code}}" });
        if (elapsed) return t("tools.exec.okElapsed", { elapsed, defaultValue: "Completed · {{elapsed}}" });
        return t("tools.exec.ok", { defaultValue: "Completed" });
      })();

      const trimmedResult = output?.result?.replace(/\n+$/, "") ?? "";
      const hasOutput = trimmedResult.length > 0;

      const bodyExtra =
        !isLoading && hasOutput ? (
          <div>
            <CodePreview content={trimmedResult} maxLines={6} />
            {summary && (
              <p
                className={cn(
                  "mt-2 text-right text-[11px] leading-snug",
                  !exitOk ? "text-warning" : "text-muted-foreground/70",
                )}
              >
                {summary}
              </p>
            )}
          </div>
        ) : !isLoading && summary ? (
          <p
            className={cn("text-right text-[11px] leading-snug", !exitOk ? "text-warning" : "text-muted-foreground/70")}
          >
            {summary}
          </p>
        ) : undefined;

      return {
        actionLabel: (
          <span className="font-mono">
            <span className="text-muted-foreground/60">$ </span>
            {input?.command ?? "..."}
          </span>
        ),
        tone: output && !exitOk ? "warning" : "neutral",
        bodyExtra,
      };
    },
  },

  // ── System — search ──
  tavily_search: {
    name: "tavily_search",
    icon: Globe,
    tier: "T2",
    family: "search",
    expand: "panel",
    panelComponent: TavilySearchComponent,
    toCard: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as
        | { results?: Array<{ title?: string; url?: string; favicon?: string }>; responseTime?: number }
        | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const results = output?.results ?? [];
      const visible = results.slice(0, 4);

      const actionLabel = input?.query
        ? `“${input.query}”`
        : isLoading
          ? t("tools.search.searching", { defaultValue: "Searching…" })
          : t("tools.search.web", { defaultValue: "Web search" });

      const bodyExtra =
        !isLoading && !isError && results.length > 0 ? (
          <ToolGridBody
            cells={visible.map((r, i) => {
              const icon = r.favicon ? (
                <img src={r.favicon} alt="" className="size-3.5 rounded-sm" />
              ) : (
                <Globe className="text-muted-foreground/60 size-3.5" />
              );
              return <ToolGridCell key={i} icon={icon} title={truncate(r.title ?? r.url ?? "—", 32)} />;
            })}
            summary={
              output?.responseTime != null
                ? `${t("tools.search.foundCount", { count: results.length, defaultValue: "{{count}} results" })} · ${output.responseTime.toFixed(2)}s`
                : t("tools.search.foundCount", { count: results.length, defaultValue: "{{count}} results" })
            }
          />
        ) : undefined;

      return {
        actionLabel,
        tone: isError ? "warning" : "neutral",
        bodyExtra,
      };
    },
  },

  exa_people_search: {
    name: "exa_people_search",
    icon: User,
    tier: "T2",
    family: "search",
    expand: "panel",
    panelComponent: SearchPeopleComponent,
    toCard: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as { results?: Array<{ title?: string; person?: { name?: string } }> } | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const results = output?.results ?? [];
      const visible = results.slice(0, 4);

      const actionLabel = input?.query
        ? `“${input.query}”`
        : isLoading
          ? t("tools.search.searching", { defaultValue: "Searching…" })
          : t("tools.search.people", { defaultValue: "People search" });

      const bodyExtra =
        !isLoading && !isError && results.length > 0 ? (
          <ToolGridBody
            cells={visible.map((r, i) => {
              const name = r.person?.name ?? r.title ?? "—";
              const icon = (
                <span className="bg-muted text-muted-foreground flex size-4 items-center justify-center rounded-full text-[8px] font-semibold">
                  {getInitials(name)}
                </span>
              );
              return <ToolGridCell key={i} icon={icon} title={truncate(name, 32)} />;
            })}
            summary={t("tools.search.foundPeople", { count: results.length, defaultValue: "{{count}} people" })}
          />
        ) : undefined;

      return {
        actionLabel,
        tone: isError ? "warning" : "neutral",
        bodyExtra,
      };
    },
  },
  exa_company_search: {
    name: "exa_company_search",
    icon: Building2,
    tier: "T2",
    family: "search",
    expand: "panel",
    panelComponent: SearchCompaniesComponent,
    toCard: (part, { t }) => {
      const input = part.input as { query?: string } | undefined;
      const output = part.output as { results?: Array<{ title?: string; company?: { name?: string } }> } | undefined;
      const { isLoading, isError } = getToolPhase(part.state);
      const results = output?.results ?? [];
      const visible = results.slice(0, 4);

      const actionLabel = input?.query
        ? `“${input.query}”`
        : isLoading
          ? t("tools.search.searching", { defaultValue: "Searching…" })
          : t("tools.search.companies", { defaultValue: "Company search" });

      const bodyExtra =
        !isLoading && !isError && results.length > 0 ? (
          <ToolGridBody
            cells={visible.map((r, i) => {
              const name = r.company?.name ?? r.title ?? "—";
              const icon = (
                <span className="bg-muted text-muted-foreground flex size-4 items-center justify-center rounded-sm text-[8px] font-semibold">
                  {getInitials(name)}
                </span>
              );
              return <ToolGridCell key={i} icon={icon} title={truncate(name, 32)} />;
            })}
            summary={t("tools.search.foundCompanies", { count: results.length, defaultValue: "{{count}} companies" })}
          />
        ) : undefined;

      return {
        actionLabel,
        tone: isError ? "warning" : "neutral",
        bodyExtra,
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
      const count = output?.tools?.length;
      return {
        primary: input?.query ? `"${input.query}"` : t("tools.toolSearch.title", { defaultValue: "Tool search" }),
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
    icon: Bot,
    tier: "T2",
    family: "team",
    expand: "panel",
    panelComponent: TaskComponent,
    toCard: (part, { t }) => {
      const input = part.input as { subagent_type?: string; description?: string } | undefined;
      const output = part.output as { steps?: number; status?: "completed" | "aborted" | "error" } | undefined;
      const { isLoading } = getToolPhase(part.state);
      const isError = output?.status === "error" || output?.status === "aborted";
      const actionLabel = input?.description
        ? input.description
        : isLoading
          ? t("tools.task.title", { defaultValue: "Subagent task" })
          : input?.subagent_type
            ? t("tools.task.subagent", { type: input.subagent_type, defaultValue: "{{type}} subagent" })
            : t("tools.task.title", { defaultValue: "Subagent task" });
      const bodyExtra =
        !isLoading && output?.steps != null ? (
          <p className="text-muted-foreground/70 text-right text-[11px] leading-snug">
            {t("tools.task.steps", { count: output.steps, defaultValue: "{{count}} steps" })}
          </p>
        ) : undefined;
      return {
        actionLabel,
        tone: output && isError ? "warning" : "neutral",
        bodyExtra,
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
      const { isLoading } = getToolPhase(part.state);

      const primary = input?.name
        ? input.name
        : isLoading
          ? t("tools.memory.saving", { defaultValue: "Saving…" })
          : t("tools.memory.saveAction", { defaultValue: "Save memory" });

      // Secondary: memory type as plain text — no chip, T1 only carries text
      const secondary =
        !isLoading && input?.type ? t(`tools.memory.type.${input.type}`, { defaultValue: input.type }) : undefined;

      return { primary, secondary };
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
      const { isLoading } = getToolPhase(part.state);
      const memories = output?.memories ?? [];

      const primary = input?.query
        ? `“${input.query}”`
        : isLoading
          ? t("tools.memory.searching", { defaultValue: "Searching…" })
          : t("tools.memory.recallAction", { defaultValue: "Recall memory" });

      // Secondary: count summary. 0 results stays silent (no secondary) —
      // primary alone conveys "searched, nothing matched" when paired with the
      // "completed silently" T1 visual.
      const secondary =
        !isLoading && memories.length > 0
          ? t("tools.memory.foundCount", {
              count: memories.length,
              defaultValue: "{{count}} memories",
            })
          : undefined;

      return { primary, secondary };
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
      const verb = a?.type ?? "browser";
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
      return {
        primary: target ? `${verb} ${target}` : t(`tools.browser.${verb}`, { defaultValue: verb }),
      };
    },
  },

  // ── Advanced — Agent Team (4 unified tools, shared by Lead and Member) ──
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
  // team_task is a discriminated-union tool over write actions (create | claim | complete).
  // The inline dispatcher branches on input.action and renders the variant-specific row;
  // when input is still streaming and action hasn't arrived, it shows a generic placeholder.
  team_task: {
    name: "team_task",
    icon: ClipboardPlus,
    tier: "T1",
    family: "team",
    expand: "none",
    component: TeamTaskInline,
  },
  // team_status is its own tool — separate from team_task because its scope is
  // team-wide and it's the only read+blocking action. Inline renders a small ack
  // (no detail surface) while writing fresh data into teamStateStore — the
  // team_create live card consumes that and re-renders with full state.
  team_status: {
    name: "team_status",
    icon: Activity,
    tier: "T1",
    family: "team",
    expand: "none",
    component: TeamStatusInline,
  },
  team_mail: {
    name: "team_mail",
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
    if (config.tier === "T2" && !config.toCard && !config.component) {
      violations.push(`${name}: tier="T2" requires either \`toCard\` or \`component\``);
    }
    if (config.tier === "T3" && !config.component) {
      violations.push(`${name}: tier="T3" requires \`component\``);
    }
    if (config.expand === "panel" && !config.panelComponent) {
      violations.push(`${name}: expand="panel" requires \`panelComponent\``);
    }
    if (config.tier === "T1" && config.toCard) {
      violations.push(`${name}: tier="T1" cannot define \`toCard\` (use \`toRow\` instead)`);
    }
    if (config.tier === "T2" && config.toRow) {
      violations.push(`${name}: tier="T2" cannot define \`toRow\` (use \`toCard\` instead)`);
    }
  }
  if (violations.length > 0) {
    throw new Error(
      `clientToolConfigs invariant violations:\n${violations.map((v) => `  - ${v}`).join("\n")}\n` +
        `  Fix: see @/tools/client-tool-configs.tsx for tier/family/expand contract.`,
    );
  }
}
