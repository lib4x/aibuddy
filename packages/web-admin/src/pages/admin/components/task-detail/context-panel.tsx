import { useMemo, useRef, useState } from "react";
import { experimental_useObject as useObject } from "@ai-sdk/react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Bot,
  ChevronRight,
  Layers,
  Loader2,
  RefreshCw,
  Scale,
  Square,
  ToolCase,
  UserPen,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { compactionEvalSchema, type CompactionEval } from "@aibuddy/common";
import { getAuthToken } from "@aibuddy/app/api/auth-token";
import { Button } from "@aibuddy/app/components/ui/button";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { cn } from "@aibuddy/app/lib/utils";
import type {
  AdminCompactionPass,
  AdminContextInspection,
  AdminContextPart,
  AdminContextPartState,
  AdminContextSummaryGen,
  AdminTaskStep,
} from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminTaskContext } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { formatTokens } from "../task-format";
import { StepsPanel } from "./steps-panel";

// State → chip color. kept=sky (unchanged), trimmed=amber, llm=violet (rewritten),
// dropped=rose (lossy pointer), folded=emerald (absorbed into the Task Context summary).
const STATE_STYLE: Record<AdminContextPartState, string> = {
  kept: "text-sky-600 dark:text-sky-400 bg-sky-500/10",
  trimmed: "text-amber-600 dark:text-amber-400 bg-amber-500/10",
  llm: "text-violet-600 dark:text-violet-400 bg-violet-500/10",
  dropped: "text-rose-600 dark:text-rose-400 bg-rose-500/10",
  folded: "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10",
};

// Solid dot/bar color per state — shared by the tool-tab chips, pass nav, and the aside bars.
const STATE_DOT: Record<AdminContextPartState, string> = {
  kept: "bg-sky-500",
  trimmed: "bg-amber-500",
  llm: "bg-violet-500",
  dropped: "bg-rose-500",
  folded: "bg-emerald-500",
};

function StateChip({ state }: { state: AdminContextPartState }) {
  const { t } = useTranslation("admin");
  return (
    <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", STATE_STYLE[state])}>
      {t(`tasks.detail.context.state.${state}`)}
    </span>
  );
}

/** "active/compacted as of the selected pass" marker — cumulative: shown on every reduction applied
 *  through the selected pass (an earlier pass's reductions keep it while viewing a later pass). */
function ActivePassBadge() {
  const { t } = useTranslation("admin");
  return (
    <span className="text-primary bg-primary/15 text-2xs rounded px-1.5 py-0.5 font-semibold tracking-wide uppercase">
      {t("tasks.detail.context.activeThroughPass")}
    </span>
  );
}

/** `tool · browser` for tool I/O (the SDK type is already `tool-<name>`, so don't repeat it);
 *  otherwise the plain part type (`text` / `reasoning` / `step-start`). */
function partLabel(p: AdminContextPart): string {
  if (p.toolName) return `tool · ${p.toolName}`;
  return p.type;
}

const firstLine = (s: string): string => {
  const line = s.split("\n", 1)[0] ?? "";
  return line.length > 160 ? `${line.slice(0, 160)}…` : line;
};

/** Σ of one token field over parts in a given state — token-weighted views (composition bar, reductions). */
const sumByState = (
  parts: AdminContextPart[],
  state: AdminContextPartState,
  field: "rawTokens" | "compactedTokens",
): number => parts.reduce((a, p) => a + (p.state === state ? p[field] : 0), 0);

// ── pass navigator ─────────────────────────────────────────────────────────────

/** The progression spine: one chip per compaction pass (a step where compaction fired). Picking a
 *  pass replays reductions ≤ it and highlights ALL of them (cumulative) — so an earlier pass's
 *  reductions stay lit while viewing a later pass (pass 2 = pass 1 + pass 2). Stepping forward
 *  accretes highlight. Clicking the active pass again → latest full state (no highlight). */
function PassNav({
  passes,
  atStep,
  onSelect,
}: {
  passes: AdminCompactionPass[];
  atStep: number | null;
  onSelect: (step: number | undefined) => void;
}) {
  const { t } = useTranslation("admin");
  return (
    <div
      className="flex min-w-0 flex-1 gap-1.5 overflow-x-auto pb-1"
      role="group"
      aria-label={t("tasks.detail.context.passesHint")}
    >
      {passes.map((r) => {
        const on = atStep === r.step;
        return (
          <button
            key={r.index}
            type="button"
            onClick={() => onSelect(on ? undefined : r.step)}
            aria-pressed={on}
            className={cn(
              // Active = a single crisp primary border + faint tint + subtle shadow. No ring on top of
              // the border — a border and a ring in the same hue stack into a fuzzy double edge.
              "shrink-0 cursor-pointer rounded-lg border px-2.5 py-1.5 text-left transition-all",
              on ? "border-primary bg-primary/5 shadow-sm" : "border-border hover:border-muted-foreground/40",
            )}
          >
            <div className="flex items-center gap-2">
              <span className={cn("text-xs font-semibold tracking-wide uppercase", on && "text-primary")}>
                {t("tasks.detail.context.pass", { n: r.index })}
              </span>
              <span className="flex items-center gap-1.5">
                {r.foldedGen != null && <FateDot state="folded" label={`gen ${r.foldedGen + 1}`} />}
                {r.trimmed > 0 && <FateDot state="trimmed" count={r.trimmed} />}
                {r.llm > 0 && <FateDot state="llm" count={r.llm} />}
                {r.dropped > 0 && <FateDot state="dropped" count={r.dropped} />}
              </span>
            </div>
            {/* This pass's own before→after: pre-compaction peak → reduce landing. Engine budget estimate
                — a different measure from the per-part char estimates in the diff, so `title` flags it. */}
            <div className="mt-0.5 text-sm tabular-nums" title={t("tasks.detail.context.beforeAfterHint")}>
              {r.beforeTokens != null && r.afterTokens != null ? (
                <>
                  <span className="text-muted-foreground">{formatTokens(r.beforeTokens)}</span>
                  <span className="text-muted-foreground/50"> → </span>
                  <span className="font-semibold">{formatTokens(r.afterTokens)}</span>
                </>
              ) : (
                <span className="text-muted-foreground/50">—</span>
              )}
            </div>
          </button>
        );
      })}
    </div>
  );
}

function FateDot({ state, count, label }: { state: AdminContextPartState; count?: number; label?: string }) {
  return (
    <span className="text-muted-foreground text-2xs flex items-center gap-1 tabular-nums">
      <span className={cn("size-1.5 rounded-sm", STATE_DOT[state])} />
      {label ?? count}
    </span>
  );
}

// ── before/after diff panes ────────────────────────────────────────────────────

function Pane({ side, tokens, text, fill }: { side: "orig" | "comp"; tokens: number; text: string; fill?: boolean }) {
  const { t } = useTranslation("admin");
  return (
    <div
      className={cn(
        "border-border/60 bg-background overflow-hidden rounded-md border",
        fill && "flex min-h-0 flex-col",
      )}
    >
      <div
        className={cn(
          "text-2xs flex items-center justify-between px-2.5 py-1 font-semibold tracking-wide uppercase",
          side === "orig"
            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
            : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
        )}
      >
        <span>{t(side === "orig" ? "tasks.detail.context.diff.original" : "tasks.detail.context.diff.compacted")}</span>
        <span className="tabular-nums">{formatTokens(tokens)}</span>
      </div>
      {/* fill: fill the fixed frame (single scroll, stable height). else: grow to a cap then scroll. */}
      <pre
        className={cn(
          "text-foreground/80 overflow-auto p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap",
          fill ? "min-h-0 flex-1" : "max-h-60",
        )}
      >
        {text || t("tasks.detail.context.diff.empty")}
      </pre>
    </div>
  );
}

/** The before→after body for one part — side-by-side panes when compaction changed it, a single raw
 *  block when kept. Shared by PartRow (natural height) and PartTabs (`fill` → occupy a fixed frame so
 *  switching tabs never jumps the height; content scrolls inside instead). */
export function DiffBody({ part, fill }: { part: AdminContextPart; fill?: boolean }) {
  const changed = part.state !== "kept";
  return (
    <div className={cn("flex flex-col gap-2", fill && "h-full")}>
      {changed ? (
        <div className={cn("grid gap-2.5 sm:grid-cols-2", fill && "min-h-0 flex-1")}>
          <Pane side="orig" tokens={part.rawTokens} text={part.rawText} fill={fill} />
          <Pane side="comp" tokens={part.compactedTokens} text={part.compactedText} fill={fill} />
        </div>
      ) : (
        <pre
          className={cn(
            "text-foreground/80 border-border/60 bg-background overflow-auto rounded-md border p-2.5 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap",
            fill ? "min-h-0 flex-1" : "max-h-60",
          )}
        >
          {part.rawText || "—"}
        </pre>
      )}
      {part.offloadRef && (
        <p className="text-muted-foreground/70 text-2xs shrink-0 font-mono">
          recover: <span className="text-rose-500">read_file {part.offloadRef}</span>
        </p>
      )}
    </div>
  );
}

/** One part. Group collapsed → a one-line peek (label · state · firstLine preview · tokens); group open →
 *  the full content (diff panes / raw pre, height-capped). No per-part toggle — the role group is the
 *  collapse unit; `open` is the group's state. A part active as of the selected pass gets a subtle wash +
 *  a badge so the pass's edits stand out in place. */
function PartRow({ part, open }: { part: AdminContextPart; open: boolean }) {
  const changed = part.state !== "kept";
  // Peek preview only for content still in context. A dropped part's rawText is the ORIGINAL (now a
  // pointer in-context), so previewing it collapsed is redundant with expand + misleading — skip it.
  const showPreview = !open && part.state !== "dropped";
  return (
    <div
      className={cn(
        "border-border/60 border-b px-3 py-2 pl-8 last:border-b-0",
        part.activeThroughPass && "bg-primary/[0.04]",
      )}
    >
      <div className={cn("flex items-center gap-2", open && "mb-1.5")}>
        <span className="text-muted-foreground shrink-0 text-xs">{partLabel(part)}</span>
        <StateChip state={part.state} />
        {part.activeThroughPass && <ActivePassBadge />}
        {showPreview && (
          <span className="text-muted-foreground/70 min-w-0 flex-1 truncate text-xs">{firstLine(part.rawText)}</span>
        )}
        <span className={cn("text-muted-foreground/60 shrink-0 text-xs tabular-nums", !showPreview && "ml-auto")}>
          {changed
            ? `${formatTokens(part.rawTokens)} → ${formatTokens(part.compactedTokens)}`
            : formatTokens(part.rawTokens)}
        </span>
      </div>
      {open && <DiffBody part={part} />}
    </div>
  );
}

// ── tool cluster → tabs (parallel / looped tool calls) ──────────────────────────

// ── per-part compaction evaluation (LLM-as-judge) ───────────────────────────────

// One entry per verdict — both facets (chip fill/text + card border) in one place so a recolor can't
// leave the chip and border disagreeing in hue.
const VERDICT_STYLE: Record<"ok" | "minor" | "major", { chip: string; border: string }> = {
  ok: { chip: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", border: "border-emerald-500/30" },
  minor: { chip: "bg-amber-500/15 text-amber-700 dark:text-amber-300", border: "border-amber-500/30" },
  major: { chip: "bg-rose-500/15 text-rose-700 dark:text-rose-300", border: "border-rose-500/30" },
};

/** "Evaluate" button + STREAMED verdict for one compacted part. The judge reads the FULL raw + compacted
 *  server-side and streams a structured object (partials render live via `useObject`). `useObject` is
 *  component-local and this block remounts per part, so the finished verdict is stashed in a caller-owned
 *  `cache` (keyed by partKey) → switching tabs and back keeps it without re-spending an LLM call. Only
 *  rendered for changed parts (a kept part has nothing to judge). */
function CompactionEvalBlock({
  taskId,
  partKey,
  initial,
  cache,
}: {
  taskId: string;
  partKey: string;
  /** Persisted verdict from the snapshot (survives reloads) — the baseline shown before any live run. */
  initial: CompactionEval | null;
  cache: Map<string, CompactionEval>;
}) {
  const { t } = useTranslation("admin");
  const queryClient = useQueryClient();
  const canManage = useAdminAction("tasks.evaluate");
  const evalApi = useObject({
    api: `/api/admin/tasks/${taskId}/context/evaluate`,
    schema: compactionEvalSchema,
    credentials: "include",
    headers: (): Record<string, string> => {
      const token = getAuthToken();
      return token ? { Authorization: `Bearer ${token}` } : {};
    },
    onFinish: ({ object }) => {
      if (!object) return;
      cache.set(partKey, object); // bridge until the refetched context carries it as part.eval
      // Server persists the verdict to the snapshot on finish; refetch the context so `part.eval`
      // (the durable, unmount-surviving source) reflects it instead of only the in-memory cache.
      void queryClient.invalidateQueries({ queryKey: ["admin", "tasks", "context", taskId] });
    },
  });

  const start = () => {
    if (canManage) evalApi.submit({ partKey });
  };
  const isLoading = evalApi.isLoading;
  // Priority: live partial stream → (only when NOT streaming) session cache → persisted `initial`. Gating
  // the fallbacks on !isLoading means a re-run shows the "evaluating" state, not the stale prior verdict.
  const data = evalApi.object ?? (isLoading ? undefined : (cache.get(partKey) ?? initial ?? undefined));

  if (evalApi.error) {
    return (
      <button
        type="button"
        disabled={!canManage}
        onClick={start}
        className="text-destructive hover:bg-destructive/10 flex items-center gap-1.5 rounded-md px-2 py-1 text-xs"
      >
        <RefreshCw className="size-3" />
        {t("tasks.detail.context.evalFailed")} · {t("tasks.detail.context.evalRetry")}
      </button>
    );
  }

  if (!data && !isLoading) {
    return (
      <button
        type="button"
        disabled={!canManage}
        onClick={start}
        className="text-muted-foreground hover:text-foreground hover:bg-muted/50 border-border flex items-center gap-1.5 rounded-md border border-dashed px-2.5 py-1 text-xs"
      >
        <Scale className="size-3" />
        {t("tasks.detail.context.evaluate")}
      </button>
    );
  }

  const lost = data?.lostItems?.filter((it): it is string => Boolean(it)) ?? [];
  // Prompt-attributable defects + their fixes — only summary folds populate this (a fold is produced by a
  // tunable prompt); per-part evals leave it empty. Guard against streamed-partial holes.
  const promptFindings = (data?.promptFindings ?? []).filter((f) => Boolean(f?.problem));
  return (
    <div
      className={cn("rounded-md border p-2.5", data?.verdict ? VERDICT_STYLE[data.verdict].border : "border-border")}
    >
      <div className="flex items-center gap-2">
        {data?.verdict ? (
          <span
            className={cn(
              "text-2xs flex items-center gap-1 rounded px-1.5 py-0.5 font-bold tracking-wide uppercase",
              VERDICT_STYLE[data.verdict].chip,
            )}
          >
            <Scale className="size-3" />
            {t(`tasks.detail.context.verdict.${data.verdict}`)}
          </span>
        ) : (
          <span className="text-muted-foreground text-2xs flex items-center gap-1 font-medium tracking-wide uppercase">
            <Loader2 className="size-3 animate-spin" />
            {t("tasks.detail.context.evaluating")}
          </span>
        )}
        {data?.faithful === false && (
          <span className="text-2xs font-medium text-rose-600 dark:text-rose-400">
            {t("tasks.detail.context.evalUnfaithful")}
          </span>
        )}
        {isLoading ? (
          <button
            type="button"
            onClick={() => evalApi.stop()}
            className="text-muted-foreground/60 hover:text-foreground ml-auto"
          >
            <Square className="size-3" />
          </button>
        ) : (
          <button
            type="button"
            disabled={!canManage}
            onClick={start}
            className="text-muted-foreground/60 hover:text-foreground ml-auto"
            title={t("tasks.detail.context.evalRetry")}
          >
            <RefreshCw className="size-3" />
          </button>
        )}
      </div>
      {data?.reasoning && <p className="text-foreground/80 mt-1.5 text-xs leading-snug">{data.reasoning}</p>}
      {lost.length > 0 && (
        <div className="mt-1.5">
          <p className="text-muted-foreground text-2xs font-medium tracking-wider uppercase">
            {t("tasks.detail.context.evalLostItems")}
          </p>
          <ul className="mt-0.5 space-y-0.5">
            {lost.map((it, i) => (
              <li key={i} className="text-foreground/70 text-2xs flex items-start gap-1.5 leading-snug">
                <span className="text-rose-500">•</span>
                <span>{it}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {promptFindings.length > 0 && (
        <div className="border-primary/15 mt-2 border-t pt-2">
          <p className="text-primary/80 text-2xs mb-1 flex items-center gap-1 font-medium tracking-wider uppercase">
            <Wrench className="size-3" />
            {t("tasks.detail.context.evalPromptFindings")}
          </p>
          <ul className="space-y-1.5">
            {promptFindings.map((f, i) => (
              <li key={i} className="border-border/60 bg-background/40 rounded border p-1.5 leading-snug">
                <p className="text-foreground/80 text-2xs">{f?.problem}</p>
                {f?.suggestion && (
                  <p className="text-foreground/70 text-2xs mt-1">
                    <span className="text-primary font-medium">{t("tasks.detail.context.evalPromptFix")} </span>
                    {f.suggestion}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The assistant's whole response to a turn, as ONE tab strip: one chip per part — text, reasoning, and
 *  every tool call — in chronological order (tab order = time order, so nothing is re-sequenced). Each
 *  chip carries its label (tool name, or `text` / `reasoning`) + state color + raw→compacted delta; the
 *  active tab shows that part's diff. Opens on the first part active as of the selected pass. */
function PartTabs({
  parts,
  defaultOpen,
  taskId,
  evalCache,
  compact = false,
}: {
  compact?: boolean;
  parts: Array<{ part: AdminContextPart; idx: number }>;
  defaultOpen: boolean;
  taskId: string;
  evalCache: Map<string, CompactionEval>;
}) {
  const { t } = useTranslation("admin");
  const [open, setOpen] = useState(defaultOpen);
  const firstNew = parts.findIndex((p) => p.part.activeThroughPass);
  // Land on the part the selected pass changed (if any) so the highlight is what you see on open.
  const [active, setActive] = useState(firstNew >= 0 ? firstNew : 0);
  const cur = parts[Math.min(active, parts.length - 1)].part;
  const sumRaw = parts.reduce((a, p) => a + p.part.rawTokens, 0);
  const sumComp = parts.reduce((a, p) => a + p.part.compactedTokens, 0);
  return (
    <div className="border-border bg-card overflow-hidden rounded-lg border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="hover:bg-muted/40 border-border/60 flex w-full items-center gap-2 border-b px-3 py-2 text-left"
        aria-expanded={open}
      >
        <ChevronRight
          className={cn("text-muted-foreground size-3 shrink-0 transition-transform", open && "rotate-90")}
        />
        <span
          className={cn(
            "text-2xs flex items-center gap-1 rounded px-2 py-0.5 font-bold tracking-wide uppercase",
            ROLE_STYLE.assistant,
          )}
        >
          <Bot className="size-3" />
          {t("tasks.detail.context.role.assistant")}
          {parts.length > 1 && ` · ${parts.length}`}
        </span>
        {firstNew >= 0 && <ActivePassBadge />}
        {!compact && (
          <span className="text-muted-foreground/60 ml-auto text-xs tabular-nums">
            {formatTokens(sumRaw)} → {formatTokens(sumComp)}
          </span>
        )}
      </button>
      {/* Tab strip — a horizontal scroller with left/right nav buttons that appear only when it overflows
          (a long multi-step response). Always visible: the collapsed peek of the response's parts +
          deltas, in order. Clicking a chip opens that part's content below. */}
      <ScrollAreaShadow
        orientation="horizontal"
        showNavButtons
        scrollStep={220}
        className={cn(open && "border-border/60 border-b")}
      >
        <div className="flex gap-1.5 p-1.5">
          {parts.map((p, i) => {
            const pt = p.part;
            const on = open && i === active;
            const ch = pt.state !== "kept";
            return (
              <button
                key={p.idx}
                type="button"
                onClick={() => {
                  setActive(i);
                  setOpen(true);
                }}
                className={cn(
                  // state-colored chip (aligned with the reduction palette) — background is the state
                  // signal. "Active" (which tab is shown) is a CONSTANT indicator, independent of state:
                  // a SOLID primary inset ring + lift + shadow + full opacity — the accent hue reads
                  // clearly over any state tint (a neutral ring either vanishes or looks harsh), uniform
                  // across every tab; inactive tabs dim back. "Active through this pass" (when not active) is a
                  // FAINT primary inset ring — same hue, clearly weaker, so active stays dominant. Rings
                  // are 1px + inset so they never bleed into the gap and glue tabs.
                  "relative flex shrink-0 flex-col items-start gap-0.5 rounded-md px-2.5 py-1.5 text-left transition-all",
                  STATE_STYLE[pt.state],
                  on ? "ring-primary -translate-y-px shadow-sm ring-1 ring-inset" : "opacity-60 hover:opacity-100",
                  pt.activeThroughPass && !on && "ring-primary/40 opacity-100 ring-1 ring-inset",
                )}
              >
                <span className="flex items-center gap-1 text-xs font-medium">
                  {pt.toolName ?? pt.type}
                  {pt.activeThroughPass && <span className="bg-primary size-1.5 rounded-full" />}
                </span>
                {!compact && (
                  <span className="text-2xs tabular-nums opacity-70">
                    {ch
                      ? `${formatTokens(pt.rawTokens)}→${formatTokens(pt.compactedTokens)}`
                      : formatTokens(pt.rawTokens)}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </ScrollAreaShadow>
      {/* Fixed-height frame: switching tabs never resizes the card — a short text and a long tool output
          both occupy the same height, content scrolls inside. No flicker. */}
      {open && (
        <div className="h-72 p-3">
          <DiffBody part={cur} fill />
        </div>
      )}
      {/* Per-part compaction evaluation — only for changed parts (kept has nothing to judge). Keyed by
          the part so it resets on tab switch; a fetched verdict stays cached by partKey. */}
      {open && cur.state !== "kept" && (
        <div className="px-3 pb-3">
          <CompactionEvalBlock key={cur.key} taskId={taskId} partKey={cur.key} initial={cur.eval} cache={evalCache} />
        </div>
      )}
    </div>
  );
}

// ── message group (consecutive same-role parts) ─────────────────────────────────

/** Display role for the header chip / accent. Tool parts fold into the assistant's response tab strip,
 *  so `MessageGroup` only ever renders the `user` lane; `assistant` / `tool` styling is used by the
 *  response strip. */
type DisplayRole = "user" | "assistant" | "tool";

const ROLE_STYLE: Record<DisplayRole, string> = {
  user: "bg-muted text-foreground/70",
  assistant: "bg-primary/15 text-foreground/80",
  tool: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
};

// Role glyph in the header chip — user (person) / assistant (bot) / tool (wrench) so the lane
// reads at a glance before the label.
const ROLE_ICON: Record<DisplayRole, LucideIcon> = {
  user: UserPen,
  assistant: Bot,
  tool: ToolCase,
};

interface Group {
  role: DisplayRole;
  parts: Array<{ part: AdminContextPart; idx: number }>;
}

/** One conversational turn: a real user message (its prompt) and the assistant's whole response to it.
 *  A real user message (role "user", NOT a tool result) opens a turn; everything after — the assistant's
 *  text / reasoning AND its tool calls/results — is the response, kept in chronological order and shown
 *  as one tab strip (the tools are attributed to the assistant that called them). Tool results ride
 *  user-role model messages, hence the real-user test is `by !== "tool"`. */
interface Turn {
  userParts: Array<{ part: AdminContextPart; idx: number }>;
  responseParts: Array<{ part: AdminContextPart; idx: number }>;
}

function groupIntoTurns(parts: AdminContextPart[]): Turn[] {
  const turns: Turn[] = [];
  let cur: Turn | null = null;
  const open = (): Turn => {
    const turn: Turn = { userParts: [], responseParts: [] };
    turns.push(turn);
    return turn;
  };
  parts.forEach((part, idx) => {
    if (part.state === "folded") return; // folded parts live inside the Task Context card
    const isRealUser = part.by !== "tool" && part.role === "user";
    if (isRealUser) {
      // A real user message opens a new turn — unless we're still gathering the leading prompt of a
      // turn that hasn't produced a response yet (consecutive user parts stay in one turn).
      if (cur == null || cur.responseParts.length > 0) cur = open();
      cur.userParts.push({ part, idx });
    } else {
      if (cur == null) cur = open(); // transcript opening with a non-user part (rare)
      cur.responseParts.push({ part, idx });
    }
  });
  return turns;
}

/** A role group (user / assistant / tool) — the collapse unit. Defaults collapsed (parts show as one-line
 *  peeks); a group active as of the selected pass defaults open so the pass's edits surface without a click. */
function MessageGroup({ group, defaultOpen }: { group: Group; defaultOpen: boolean }) {
  const { t } = useTranslation("admin");
  const [open, setOpen] = useState(defaultOpen);
  const total = group.parts.reduce((a, p) => a + p.part.compactedTokens, 0);
  const hasNew = group.parts.some((p) => p.part.activeThroughPass);
  const RoleIcon = ROLE_ICON[group.role];
  return (
    <div className="border-border bg-card overflow-hidden rounded-lg border">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="hover:bg-muted/40 border-border/60 flex w-full items-center gap-2 border-b px-3 py-2 text-left"
        aria-expanded={open}
      >
        <ChevronRight
          className={cn("text-muted-foreground size-3 shrink-0 transition-transform", open && "rotate-90")}
        />
        <span
          className={cn(
            "text-2xs flex items-center gap-1 rounded px-2 py-0.5 font-bold tracking-wide uppercase",
            ROLE_STYLE[group.role],
          )}
        >
          <RoleIcon className="size-3" />
          {t(`tasks.detail.context.role.${group.role}`)}
        </span>
        {hasNew && <ActivePassBadge />}
        <span className="text-muted-foreground/60 ml-auto text-xs tabular-nums">{formatTokens(total)}</span>
      </button>
      {/* Parts are always listed — collapsed shows each as a one-line peek, open reveals full content. */}
      <div>
        {group.parts.map(({ part, idx }) => (
          <PartRow key={idx} part={part} open={open} />
        ))}
      </div>
    </div>
  );
}

// ── Task Context card (summarize / fold) ────────────────────────────────────────

/** One folded source part in the Task Context card's source list — struck + dimmed (its content now
 *  lives inside the summary above, not in context). */
function FoldedSourceRow({ part }: { part: AdminContextPart }) {
  return (
    <div className="flex items-center gap-2 py-0.5 text-xs opacity-70">
      <span className="text-muted-foreground/70 shrink-0 text-xs">{partLabel(part)}</span>
      <span className="text-muted-foreground/60 min-w-0 flex-1 truncate line-through">{firstLine(part.rawText)}</span>
      <span className="text-muted-foreground/50 text-2xs shrink-0 tabular-nums">{formatTokens(part.rawTokens)}</span>
    </div>
  );
}

function TaskContextCard({
  gen,
  chain,
  foldedParts,
  activeThroughPass,
  taskId,
  evalCache,
}: {
  gen: AdminContextSummaryGen;
  chain: AdminContextSummaryGen[];
  foldedParts: AdminContextPart[];
  activeThroughPass: boolean;
  taskId: string;
  evalCache: Map<string, CompactionEval>;
}) {
  const { t } = useTranslation("admin");
  const [open, setOpen] = useState(true);
  const [foldedOpen, setFoldedOpen] = useState(false);
  const [prevOpen, setPrevOpen] = useState(false);
  const foldedRaw = foldedParts.reduce((a, p) => a + p.rawTokens, 0);
  const previous = chain.filter((g) => g.seq < gen.seq);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border border-emerald-500/40 bg-emerald-500/[0.06]",
        // Active-pass emphasis = just a deeper emerald border, same hue as the card. (A primary ring here
        // would render gray and clash; the primary "active pass" signal is carried by the ActivePassBadge.)
        activeThroughPass && "border-emerald-500",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left"
      >
        <ChevronRight
          className={cn(
            "size-3.5 shrink-0 text-emerald-600 transition-transform dark:text-emerald-400",
            open && "rotate-90",
          )}
        />
        <Layers className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <span className="text-sm font-semibold">{t("tasks.detail.context.taskContext")}</span>
        <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-600 dark:text-emerald-400">
          {t("tasks.detail.context.gen", { seq: gen.seq + 1 })}
        </span>
        {activeThroughPass && <ActivePassBadge />}
        <span className="text-muted-foreground text-xs">
          {t("tasks.detail.context.folded", { count: foldedParts.length })}
        </span>
        <span className="ml-auto shrink-0 font-mono text-xs">
          <span className="text-muted-foreground/60 line-through">{formatTokens(foldedRaw)}</span>
          <span className="text-emerald-600 dark:text-emerald-400"> → {formatTokens(gen.reducedTokens)}</span>
        </span>
      </button>

      {open && (
        <div className="border-t border-emerald-500/20">
          <pre className="text-foreground/80 px-4 py-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">
            {gen.content}
          </pre>

          {/* Per-fold evaluation — judge the summary (right above) against the folded source parts. Keyed
              by this generation so a re-fold resets it; a fetched verdict stays cached by the summary key. */}
          <div className="border-t border-emerald-500/15 px-4 py-3">
            <CompactionEvalBlock key={gen.key} taskId={taskId} partKey={gen.key} initial={gen.eval} cache={evalCache} />
          </div>

          {foldedParts.length > 0 && (
            <div className="border-t border-emerald-500/15">
              <button
                type="button"
                onClick={() => setFoldedOpen((v) => !v)}
                className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 px-4 py-2 text-left text-xs"
              >
                <ChevronRight className={cn("size-3 shrink-0 transition-transform", foldedOpen && "rotate-90")} />
                {t("tasks.detail.context.foldedSources", { count: foldedParts.length })}
              </button>
              {foldedOpen && (
                <div className="flex flex-col gap-1 px-4 pb-3">
                  {foldedParts.map((p, i) => (
                    <FoldedSourceRow key={i} part={p} />
                  ))}
                </div>
              )}
            </div>
          )}

          {previous.length > 0 && (
            <div className="border-t border-emerald-500/15">
              <button
                type="button"
                onClick={() => setPrevOpen((v) => !v)}
                className="text-muted-foreground hover:text-foreground flex w-full items-center gap-2 px-4 py-2 text-left text-xs"
              >
                <ChevronRight className={cn("size-3 shrink-0 transition-transform", prevOpen && "rotate-90")} />
                {t("tasks.detail.context.prevGens", { count: previous.length })}
              </button>
              {prevOpen && (
                <div className="flex flex-col gap-2 px-4 pb-3">
                  {previous.map((g) => (
                    <div key={g.seq} className="border-border/60 bg-background/50 rounded-md border p-2.5">
                      <p className="text-muted-foreground/70 text-2xs mb-1 font-mono">
                        {t("tasks.detail.context.gen", { seq: g.seq + 1 })} · {formatTokens(g.reducedTokens)}
                      </p>
                      <pre className="text-foreground/70 text-2xs max-h-40 overflow-auto font-mono leading-relaxed break-words whitespace-pre-wrap">
                        {g.content}
                      </pre>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── aside: reductions + per-tool ─────────────────────────────────────────────────

const BAR_ORDER: AdminContextPartState[] = ["folded", "dropped", "trimmed", "llm", "kept"];

function Aside({ inspection }: { inspection: AdminContextInspection }) {
  const { t } = useTranslation("admin");
  // Token-weighted (raw tokens each fate governed), not part counts — 1 dropped huge tool matters more
  // than 5 kept tiny parts. The part count rides along as a muted suffix on the label.
  const rawByState = Object.fromEntries(
    BAR_ORDER.map((s) => [s, sumByState(inspection.parts, s, "rawTokens")]),
  ) as Record<AdminContextPartState, number>;
  const max = Math.max(1, ...Object.values(rawByState));
  return (
    <div className="flex flex-col gap-4">
      <div className="border-border bg-card rounded-lg border p-3.5">
        <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wide uppercase">
          {t("tasks.detail.context.reductions")}
        </h3>
        <div className="flex flex-col gap-2.5">
          {BAR_ORDER.map((state) => (
            <div key={state} className="flex items-center gap-2.5">
              <span className="text-foreground/80 flex w-24 shrink-0 items-center gap-1.5 text-xs">
                <span className={cn("size-2 rounded-sm", STATE_DOT[state])} />
                {t(`tasks.detail.context.state.${state}`)}
                {inspection.reductions[state] > 0 && (
                  <span className="text-muted-foreground/40 tabular-nums">{inspection.reductions[state]}</span>
                )}
              </span>
              <span className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
                <span
                  className={cn("block h-full rounded-full", STATE_DOT[state])}
                  style={{ width: `${(rawByState[state] / max) * 100}%` }}
                />
              </span>
              <span className="text-muted-foreground w-12 shrink-0 text-right text-xs tabular-nums">
                {formatTokens(rawByState[state])}
              </span>
            </div>
          ))}
        </div>
      </div>

      {inspection.toolReductions.length > 0 && (
        <div className="border-border bg-card rounded-lg border p-3.5">
          <h3 className="text-muted-foreground mb-3 text-xs font-semibold tracking-wide uppercase">
            {t("tasks.detail.context.toolReductions")}
          </h3>
          <div className="flex flex-col gap-1.5">
            {inspection.toolReductions.map((tr) => (
              <div key={tr.toolCallId} className="flex items-center gap-2 text-xs">
                <span className="min-w-0 flex-1 truncate text-sky-600 dark:text-sky-400">
                  {tr.toolName ?? tr.toolCallId}
                </span>
                <span className="shrink-0 tabular-nums">
                  <span className="text-muted-foreground/60 line-through">{formatTokens(tr.rawTokens)}</span>
                  <span className="text-emerald-600 dark:text-emerald-400"> {formatTokens(tr.compactedTokens)}</span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── panel ────────────────────────────────────────────────────────────────────────

function CompressionDetails({ id, enabled, poll }: { id: string; enabled: boolean; poll?: boolean }) {
  const { t } = useTranslation("admin");
  // Selected compaction pass, by its step ordinal. undefined = latest full state (all reductions, no
  // highlight). The pass nav sets / clears it directly — discrete clicks, no debounce.
  const [step, setStep] = useState<number | undefined>(undefined);
  // Per-part eval verdicts survive tab switches (useObject is component-local + the block remounts per
  // part). Task-scoped, GC'd when the panel unmounts.
  const evalCache = useRef(new Map<string, CompactionEval>()).current;

  const { data, isLoading, isError, refetch } = useAdminTaskContext(id, { enabled, poll, step });

  const inspection = data?.inspection ?? null;
  const passes = data?.passes ?? [];
  const atStep = data?.atStep ?? null;
  // Remount groups on pass change so `defaultOpen` (active-this-pass auto-expand) re-evaluates.
  const passKey = atStep ?? "latest";
  const turns = useMemo(() => (inspection ? groupIntoTurns(inspection.parts) : []), [inspection]);
  const foldedParts = useMemo(
    () => (inspection ? inspection.parts.filter((p) => p.state === "folded") : []),
    [inspection],
  );

  if (isLoading && !data) {
    return (
      <div className="flex justify-center py-8">
        <Loader2 className="text-muted-foreground size-5 animate-spin" />
      </div>
    );
  }

  if (isError)
    return (
      <Button variant="outline" onClick={() => void refetch()}>
        {t("tasks.detail.execution.retry")}
      </Button>
    );

  if (!data || !data.supported) {
    return <p className="text-muted-foreground py-8 text-center text-sm">{t("tasks.detail.context.unsupported")}</p>;
  }
  if (!inspection || inspection.parts.length === 0) {
    return <p className="text-muted-foreground py-8 text-center text-sm">{t("tasks.detail.context.empty")}</p>;
  }

  // Cumulative highlight: the Task Context card is active whenever a pass is selected (its folded
  // summary is part of that pass's applied state); the latest/overview view leaves it un-highlighted.
  const summaryActive = atStep != null && inspection.taskContext != null;

  return (
    <div className="space-y-4">
      {/* Pass navigator (the progression spine) — each pass carries its own before→after inside its chip
          (that's per-pass data). The trigger line is the single global reference all passes relate to. */}
      <div className="flex items-center gap-3">
        {data.budget?.trigger != null && (
          <span className="text-muted-foreground/70 shrink-0 text-xs tabular-nums">
            {t("tasks.detail.context.trigger")} {formatTokens(data.budget.trigger)}
          </span>
        )}
        {passes.length > 0 && <PassNav passes={passes} atStep={atStep} onSelect={setStep} />}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="flex min-w-0 flex-col gap-2.5">
          {inspection.taskContext && (
            <TaskContextCard
              gen={inspection.taskContext}
              chain={inspection.summaryChain}
              foldedParts={foldedParts}
              activeThroughPass={summaryActive}
              taskId={id}
              evalCache={evalCache}
            />
          )}
          {/* One section per conversational turn: the user prompt, then the assistant's whole response
              as a single tab strip (text / reasoning / tools, in order). Divider between turns. */}
          {turns.map((turn, ti) => (
            <section
              key={`${passKey}:t${ti}`}
              className={cn("flex flex-col gap-2.5", ti > 0 && "border-border/40 border-t pt-2.5")}
            >
              {turn.userParts.length > 0 && (
                <MessageGroup
                  group={{ role: "user", parts: turn.userParts }}
                  defaultOpen={turn.userParts.some((p) => p.part.activeThroughPass)}
                />
              )}
              {turn.responseParts.length > 0 && (
                <PartTabs
                  parts={turn.responseParts}
                  defaultOpen={turn.responseParts.some((p) => p.part.activeThroughPass)}
                  taskId={id}
                  evalCache={evalCache}
                />
              )}
            </section>
          ))}
        </div>
        <Aside inspection={inspection} />
      </div>
    </div>
  );
}

export function ContextPanel({
  id,
  enabled,
  poll,
  steps,
  stepsLoading,
}: {
  id: string;
  enabled: boolean;
  poll?: boolean;
  steps: AdminTaskStep[] | undefined;
  stepsLoading: boolean;
}) {
  const { t } = useTranslation("admin");
  const query = useAdminTaskContext(id, { enabled, poll });
  const [compressionOpen, setCompressionOpen] = useState(false);
  const [metricsOpen, setMetricsOpen] = useState(false);
  const evalCache = useRef(new Map<string, CompactionEval>()).current;
  const transcript = query.data?.transcript;
  const turns = useMemo(() => (transcript ? groupIntoTurns(transcript.parts) : []), [transcript]);
  const hasCompression = query.data?.supported === true;
  return (
    <div className="space-y-5">
      {query.isLoading && (
        <div className="flex justify-center py-8">
          <Loader2 className="text-muted-foreground size-5 animate-spin" />
        </div>
      )}
      {query.isError && (
        <div role="alert" className="flex items-center gap-3">
          <p className="text-destructive text-sm">{t("tasks.detail.execution.loadError")}</p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {t("tasks.detail.execution.retry")}
          </Button>
        </div>
      )}
      {!query.isLoading && !query.isError && turns.length === 0 && (
        <p className="text-muted-foreground py-6 text-center text-sm">{t("tasks.detail.execution.empty")}</p>
      )}
      {turns.map((turn, index) => (
        <section key={turn.userParts[0]?.part.key ?? turn.responseParts[0]?.part.key ?? index} className="space-y-2">
          <h3 className="text-muted-foreground text-xs font-medium">
            {t("tasks.detail.execution.turn", { index: index + 1 })}
          </h3>
          {turn.userParts.map(({ part }) => (
            <details key={part.key} className="card p-3">
              <summary className="cursor-pointer text-sm leading-relaxed">{firstLine(part.rawText)}</summary>
              <pre className="mt-3 max-h-72 overflow-auto text-sm leading-relaxed break-words whitespace-pre-wrap">
                {part.rawText}
              </pre>
            </details>
          ))}
          {turn.responseParts.length > 0 && (
            <PartTabs
              parts={turn.responseParts}
              defaultOpen={turns.length === 1}
              taskId={id}
              evalCache={evalCache}
              compact
            />
          )}
        </section>
      ))}
      {hasCompression && (
        <details onToggle={(event) => setCompressionOpen(event.currentTarget.open)}>
          <summary className="text-muted-foreground cursor-pointer text-sm">
            {t("tasks.detail.execution.compression")}
            {query.data!.passes.length > 0 ? " · " + query.data!.passes.length : ""}
          </summary>
          <div className="mt-4">
            {compressionOpen && <CompressionDetails id={id} enabled={enabled && compressionOpen} poll={poll} />}
          </div>
        </details>
      )}
      {(stepsLoading || (steps?.length ?? 0) > 0) && (
        <details onToggle={(event) => setMetricsOpen(event.currentTarget.open)}>
          <summary className="text-muted-foreground cursor-pointer text-sm">
            {t("tasks.detail.execution.metrics")}
            {steps?.length ? " · " + steps.length : ""}
          </summary>
          <div className="mt-4">{metricsOpen && <StepsPanel steps={steps} loading={stepsLoading} />}</div>
        </details>
      )}
    </div>
  );
}
