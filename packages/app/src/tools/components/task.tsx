"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  getToolName,
  isReasoningUIPart,
  isTextUIPart,
  isToolUIPart,
  readUIMessageStream,
  type UIMessageChunk,
} from "ai";
import { CheckCircle, CircleOff, Network, ShieldAlert } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  AgentStreamChunk,
  AppMessage,
  AppMessagePart,
  AppToolPart,
  ToolComponentProps,
  ToolStreamChunk,
} from "@aibuddy/common";
import { TOOL_NAME_TO_KEY } from "@aibuddy/common";
import type { Artifact } from "@aibuddy/common/tools/complete.tool";
import type { TaskInput, TaskOutput } from "@aibuddy/common/tools/task.tool";

import { FILE_GLYPH_CLASS, fileTypeColor, fileTypeIcon, splitFileName } from "@/lib/file-format";
import { cn, getToolStatus, truncate } from "@/lib/utils";
import { Message } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { ToolBarHeader, ToolHeaderAgent } from "@/components/ai-elements/tool-view";
import { MessageBody } from "@/components/message/message-body";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { findStageChainEnd, findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";
import { useToolMetaMap, type LocalizedToolMeta } from "@/hooks/use-tool-meta";
import { useSubagentTrace, useToolActions, useToolStreamChunks } from "@/stores/tool-store";
import { iconForAgentType, memberTint } from "@/tools/member-identity";

// ─── Helpers ─────────────────────────────────────────────────────────────────

// The subagent's display kind — its per-type i18n label ("知识库检索" …), falling back to
// the raw type slug, or the generic task title when untyped. Shared by the result block
// and the panel so both read the same label.
type TFn = (key: string, opts?: Record<string, unknown>) => string;
function subagentKindLabel(input: TaskInput | undefined, t: TFn): string {
  return input?.subagent_type
    ? t(`tools.task.kind.${input.subagent_type}`, { defaultValue: input.subagent_type })
    : t("tools.task.title");
}

// The subagent's live "current step" — scans assembled parts from the end for the most recent
// meaningful activity: text (narration) > tool label > reasoning ("thinking"). Returns undefined
// before any activity lands, so the caller falls back to a static line.
function latestStepLabel(
  parts: readonly AppMessagePart[],
  metaMap: Record<string, LocalizedToolMeta>,
  t: TFn,
): string | undefined {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (isTextUIPart(p)) {
      const text = p.text?.trim();
      if (text) return truncate(text, 52);
    } else if (isToolUIPart(p)) {
      const name = getToolName(p);
      return metaMap[TOOL_NAME_TO_KEY[name]]?.label ?? name;
    } else if (isReasoningUIPart(p)) {
      const text = p.text?.trim();
      if (text) return t("tools.task.thinking");
    }
  }
  return undefined;
}

/** Terminal render status for a subagent card — derived purely from the tool part
 *  (state + the complete tool's reported status). No stream subscription needed. */
type TaskStatus = "running" | "done" | "failed" | "aborted";

function taskStatusOf(part: AppToolPart): TaskStatus {
  const { isPending, isError, isCancelled } = getToolStatus(part);
  if (isPending) return "running";
  const out = part.output as TaskOutput | undefined;
  if (out?.status === "error" || isError) return "failed";
  if (out?.status === "aborted" || isCancelled) return "aborted";
  return "done";
}

// Liveness dot for the running badge — a small pulsing dot (motion-safe). Local to avoid
// a task→team-panel import; visually equivalent to the roster's HeartbeatDot.
function HeartbeatDot() {
  return <span className="inline-block size-1.5 rounded-full bg-current motion-safe:animate-pulse" />;
}

// Status badge — word + glyph, aligned to the team roster's MemberStatusBadge register:
// color reserved for the states that need attention (running heartbeat / failed destructive);
// done + aborted recede into muted.
function TaskStatusBadge({ status, t }: { status: TaskStatus; t: TFn }) {
  if (status === "running")
    return (
      <span className="text-foreground/80 text-2xs inline-flex items-center gap-1 font-medium">
        <HeartbeatDot />
        {t("tools.task.badgeRunning")}
      </span>
    );
  if (status === "failed")
    return (
      <span className="text-destructive text-2xs inline-flex items-center gap-1 font-medium">
        <ShieldAlert className="size-3" />
        {t("tools.task.failed")}
      </span>
    );
  if (status === "aborted")
    return (
      <span className="text-muted-foreground text-2xs inline-flex items-center gap-1">
        <CircleOff className="size-3" />
        {t("tools.task.aborted")}
      </span>
    );
  return (
    <span className="text-muted-foreground text-2xs inline-flex items-center gap-1">
      <CheckCircle className="size-3" />
      {t("tools.task.badgeDone")}
    </span>
  );
}

// ─── Live message assembly ─────────────────────────────────────────────────────
// A subagent is a full agent, so its execution is a standard UIMessage. The backend
// forwards its raw UIMessageChunks live (transient, buffered per toolCallId in the
// tool-store) and persists the ASSEMBLED parts once at the end. Live, we assemble the
// buffered chunks into parts with the same `readUIMessageStream` the chat transport
// uses — so the running and reloaded panels render the identical standard message.
// Re-assembles from scratch on each new chunk; a subagent's chunk count is bounded.

function useAssembledParts(chunks: ToolStreamChunk[]): AppMessagePart[] {
  const [parts, setParts] = useState<AppMessagePart[]>([]);
  const agentChunks = useMemo(
    () => chunks.filter((c): c is AgentStreamChunk => c.kind === "agent").map((c) => c.data as UIMessageChunk),
    [chunks],
  );
  useEffect(() => {
    if (agentChunks.length === 0) {
      setParts([]);
      return;
    }
    let cancelled = false;
    const stream = new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const ch of agentChunks) controller.enqueue(ch);
        controller.close();
      },
    });
    void (async () => {
      try {
        // Commit ONCE with the final assembled parts. readUIMessageStream yields an updated
        // message per consumed chunk; calling setParts on every yield floods React with
        // O(chunks) commits per pass — the dominant cost that freezes the page under
        // concurrent subagents. We re-parse the whole buffer each pass anyway, so only the
        // terminal state matters; intermediate yields are discarded.
        let latest: AppMessagePart[] | null = null;
        for await (const msg of readUIMessageStream({ stream })) {
          latest = msg.parts as AppMessagePart[];
        }
        if (!cancelled && latest) setParts(latest);
      } catch {
        // Best-effort live assembly — a partial/aborted buffer may not be a well-formed
        // stream. The persisted trace (written at run end) is the authoritative render.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentChunks]);
  return parts;
}

// Stable empty buffer — a fresh `[]` each render would defeat the throttle's memo / churn state.
const EMPTY_CHUNKS: ToolStreamChunk[] = [];

// Throttle a value to at most one update per `ms` (leading + trailing). Caps how often the
// live step re-assembles so a chunk storm can't drive O(M) assembly work per chunk.
function useThrottledValue<T>(value: T, ms: number): T {
  const [throttled, setThrottled] = useState(value);
  const lastRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => {
    const wait = ms - (Date.now() - lastRef.current);
    if (wait <= 0) {
      lastRef.current = Date.now();
      setThrottled(value);
    } else {
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        lastRef.current = Date.now();
        setThrottled(value);
      }, wait);
    }
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [value, ms]);
  return throttled;
}

// Live "current step" for a RUNNING card. Subscribes to the transient chunk buffer but caps
// re-assembly to ~500ms; a settled card passes no chunks and skips the work entirely. This
// restores the mid-run activity ticker without the per-chunk O(M) assembly storm.
function useLiveStepLabel(
  toolCallId: string,
  enabled: boolean,
  metaMap: Record<string, LocalizedToolMeta>,
  t: TFn,
): string | undefined {
  const chunks = useToolStreamChunks(toolCallId);
  const throttled = useThrottledValue(enabled ? chunks : EMPTY_CHUNKS, 500);
  const parts = useAssembledParts(throttled);
  return enabled ? latestStepLabel(parts, metaMap, t) : undefined;
}

// ─── Deliverables ──────────────────────────────────────────────────────────────
// A finished subagent's whole point is often the files it produced — TaskOutput.artifacts,
// already path-translated to the main workspace. Surface them inline so the operator sees
// WHAT came out without opening the trace. Display-only manifest: full preview / download
// lives one click away in TaskPanel (the subagent's own `complete` card, which owns the
// correct task context for fetching). Reuses the file-color language shared with complete.tsx.

const INLINE_FILE_CAP = 4;

// A single static file token: type-colored glyph + name (extension stays, dimmed).
function FileToken({ path, iconClass }: { path: string; iconClass: string }) {
  const Icon = fileTypeIcon(path);
  const { stem, ext } = splitFileName(path);
  return (
    <>
      <Icon className={cn("shrink-0", iconClass, FILE_GLYPH_CLASS[fileTypeColor(path)])} />
      <span className="min-w-0 truncate">
        {stem}
        {ext && <span className="text-muted-foreground/70">{ext}</span>}
      </span>
    </>
  );
}

// Standalone-card strip: a thin divider then wrapped file chips, capped with a "+N more" tail.
// The whole card opens the trace panel, so chips are plain manifest items — not their own targets.
function TaskDeliverables({ artifacts, t }: { artifacts: Artifact[]; t: TFn }) {
  const shown = artifacts.slice(0, INLINE_FILE_CAP);
  const rest = artifacts.length - shown.length;
  return (
    <div className="px-2.5 pb-2">
      <div className="border-border/60 flex flex-wrap items-center gap-1.5 border-t pt-2">
        {shown.map((a) => (
          <span
            key={a.path}
            title={a.path}
            className="bg-background/50 text-foreground/85 inline-flex max-w-full items-center gap-1.5 rounded-md px-2 py-1 text-xs"
          >
            <FileToken path={a.path} iconClass="size-3.5" />
          </span>
        ))}
        {rest > 0 && (
          <span className="text-muted-foreground/70 text-xs">{t("tools.task.moreFiles", { count: rest })}</span>
        )}
      </div>
    </div>
  );
}

// Batch-row one-liner: type-colored glyph + first filename + "+N" — the compressed form.
// A full chip strip per row would wall a 4-row batch; the row still opens its own panel.
function TaskFilesLine({ artifacts, t }: { artifacts: Artifact[]; t: TFn }) {
  const rest = artifacts.length - 1;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <FileToken path={artifacts[0].path} iconClass="size-3" />
      {rest > 0 && (
        <span className="text-muted-foreground/60 shrink-0">{t("tools.task.moreFiles", { count: rest })}</span>
      )}
    </span>
  );
}

// ─── TaskResultBlock — main-view card (identity + status, not a live ticker) ───
// One soft-filled block, aligned to the team roster's MemberCard register: left identity
// glyph (tinted), middle kind + subagent_type + brief/delivery line, right status badge +
// step metric. Deliberately does NOT subscribe to the live stream — the running state is
// carried by the pulsing badge, and the full real-time trace lives one click away in
// TaskPanel. This keeps N concurrent cards at zero per-chunk cost. `index` tints the glyph
// (roster-style); defaults to 0 for a standalone card.

export const TaskResultBlock = ({
  part,
  index = 0,
  dense = false,
}: ToolComponentProps<TaskOutput> & { index?: number; dense?: boolean }) => {
  const { t } = useTranslation("common");
  const metaMap = useToolMetaMap();
  const input = part.input as TaskInput | undefined;
  const output = part.output;
  const status = taskStatusOf(part);

  // Live activity ticker while running — the last meaningful step, re-derived from the
  // throttled chunk buffer (settled cards skip it). The static description stays above it
  // as the identity/differentiator; this line shows what it's doing right now.
  const liveStep = useLiveStepLabel(part.toolCallId, status === "running", metaMap, t);

  const Icon = iconForAgentType(input?.subagent_type);
  const tint = memberTint(index);
  const kind = subagentKindLabel(input, t);

  // Running → show the delegated brief (what it's for); settled → the delivery summary.
  const summaryLine = output?.summary
    ?.split("\n")
    .find((l) => l.trim())
    ?.trim()
    // A plain-text preview line: collapse Markdown links (e.g. `kb://` knowledge citations) to their label.
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  const descText = status === "running" ? input?.description : summaryLine;
  const descLabel =
    status === "running" ? t("tools.task.labelBrief") : status === "done" ? t("tools.task.labelDelivery") : undefined;

  // Deliverables surface only on success — an aborted / errored run carries no complete() artifacts.
  const artifacts = status === "done" ? (output?.artifacts ?? []) : [];
  const hasFiles = artifacts.length > 0;

  return (
    <div className="bg-muted hover:bg-accent rounded-md text-left transition-colors">
      <div className="flex w-full items-start gap-2.5 px-2.5 py-2">
        <span className={cn("mt-px flex size-6 shrink-0 items-center justify-center rounded-md", tint.bg)}>
          <Icon className={cn("size-3.5", tint.icon)} />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="text-foreground shrink-0 text-xs font-semibold">{kind}</span>
            {input?.subagent_type && (
              <span className="text-muted-foreground/70 text-2xs truncate font-mono">{input.subagent_type}</span>
            )}
          </div>
          {/* Dense (batch) done rows compress deliverables to one line in place of the summary —
              files are the higher-signal payload; the full summary is one click away in the panel. */}
          {dense && hasFiles ? (
            <div className="text-muted-foreground text-2xs mt-0.5 min-w-0">
              <TaskFilesLine artifacts={artifacts} t={t} />
            </div>
          ) : descText ? (
            <div className="text-muted-foreground text-2xs mt-0.5 truncate">
              {descLabel && <span className="text-muted-foreground/50">{descLabel} </span>}
              {descText}
            </div>
          ) : null}
          {status === "running" && liveStep && (
            <div className="mt-0.5 min-w-0 truncate">
              <Shimmer as="span" className="text-muted-foreground/70 text-2xs">
                {liveStep}
              </Shimmer>
            </div>
          )}
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1 pt-px">
          <TaskStatusBadge status={status} t={t} />
          {status !== "running" && output?.steps ? (
            <span className="text-muted-foreground/70 text-2xs tabular-nums">
              {t("tools.task.steps", { count: output.steps })}
            </span>
          ) : null}
        </div>
      </div>

      {/* Standalone card: the full deliverable manifest as a chip strip below the summary. */}
      {!dense && hasFiles && <TaskDeliverables artifacts={artifacts} t={t} />}
    </div>
  );
};

// ─── TaskBatchGroup — same-step parallel fan-out ───────────────────────────────
// Wraps ≥2 task calls emitted in ONE step (a genuine parallel dispatch) into one card:
// a header with collective progress over stacked member cards. Grouping is decided by the
// message-body iterator (STRICT adjacency — a lone task, or tasks separated by any content,
// never reach here). Each card opens its own TaskPanel; grouping is purely presentational
// and adds no stream cost.

export const TaskBatchGroup = ({ parts }: { parts: AppToolPart[] }) => {
  const { t } = useTranslation("common");
  const { setActiveToolCallId } = useToolActions();

  let running = 0;
  let done = 0;
  let failed = 0;
  for (const p of parts) {
    const s = taskStatusOf(p);
    if (s === "running") running++;
    else if (s === "failed" || s === "aborted") failed++;
    else done++;
  }

  return (
    <div className="border-border/60 bg-muted/30 mb-2 rounded-lg border px-3 pt-2.5 pb-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-foreground flex items-center gap-2 text-xs font-semibold">
          <Network className="text-muted-foreground size-3.5" />
          {t("tools.task.batchTitle", { count: parts.length })}
        </span>
        <span className="text-muted-foreground text-2xs flex items-center gap-2.5 tabular-nums">
          {running > 0 && (
            <span className="text-foreground/80">{t("tools.task.batchRunning", { count: running })}</span>
          )}
          {done > 0 && <span>{t("tools.task.batchDone", { count: done })}</span>}
          {failed > 0 && <span className="text-destructive">{t("tools.task.batchFailed", { count: failed })}</span>}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {parts.map((p, i) => (
          <div key={p.toolCallId} className="cursor-pointer" onClick={() => setActiveToolCallId(p.toolCallId)}>
            <TaskResultBlock part={p as ToolComponentProps<TaskOutput>["part"]} index={i} dense />
          </div>
        ))}
      </div>
    </div>
  );
};

// ─── TaskPanel — workspace right-panel (execution process) ─────────────────────
// The analog of the team member's MemberStreamPane: the header projects the subagent
// identity; the body shows the delegated prompt then the subagent's COMPLETE standard
// UIMessage — text, tool calls (inputs + outputs), reasoning, and the final `complete`
// delivery — rendered by the same MessageBody + useAgentMessage pipeline the chat uses.
// While running it renders the live-assembled parts; after finish/reload the persisted
// trace parts. No hand-shaped step list — the subagent is a full agent, shown as one.

export const TaskPanel = ({ part }: ToolComponentProps<TaskOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as TaskInput | undefined;
  const { isPending } = getToolStatus(part);

  const persisted = useSubagentTrace(part.toolCallId);
  const liveChunks = useToolStreamChunks(part.toolCallId);
  // Throttle re-assembly: unthrottled, the panel re-parses the ENTIRE chunk buffer on every
  // incoming chunk (O(M) per chunk → O(M²) over the run). 250ms keeps it visibly live while
  // capping the parse rate; a settled panel passes EMPTY_CHUNKS and skips the work entirely.
  const throttledLiveChunks = useThrottledValue(isPending ? liveChunks : EMPTY_CHUNKS, 250);
  const liveParts = useAssembledParts(throttledLiveChunks);
  // Persisted trace (written at run end) is authoritative once present — it survives
  // reload, when the transient live chunks are gone. During the run it's absent, so
  // the live-assembled parts drive the view.
  const parts = persisted ?? liveParts;
  const isStreaming = isPending;

  // Same merge pipeline the chat's AgentMessageView uses — folds write_todos / plan
  // stage chains and collects each step's text + tool subparts. The subagent stream IS
  // an assistant-style message, so the merging applies identically (mirrors MemberStreamPane).
  const syntheticMessage = useMemo<AppMessage>(
    () => ({ id: part.toolCallId, role: "assistant", parts }),
    [part.toolCallId, parts],
  );
  const mergedParts = useAgentMessage(syntheticMessage, isStreaming);
  const chainStart = useMemo(() => findStageChainStart(mergedParts), [mergedParts]);
  const chainEnd = useMemo(() => findStageChainEnd(mergedParts, !isStreaming), [mergedParts, isStreaming]);

  const kind = subagentKindLabel(input, t);
  const headerTitle = input?.description ? `${kind} · ${truncate(input.description, 80)}` : kind;
  const HeaderIcon = iconForAgentType(input?.subagent_type);

  return (
    <>
      <ToolBarHeader>
        <HeaderIcon className="text-muted-foreground size-4 shrink-0" />
        <ToolHeaderAgent title={headerTitle} />
      </ToolBarHeader>

      <MaskScrollArea className="h-full">
        <div className="space-y-3 px-5 py-4 text-xs">
          {input?.prompt && (
            <div className="border-border/60 bg-muted/30 rounded-lg border p-3">
              <p className="text-muted-foreground text-xs leading-relaxed whitespace-pre-wrap">{input.prompt}</p>
            </div>
          )}

          {parts.length > 0 ? (
            <Message from="assistant">
              <div className="flex flex-col gap-1.5">
                <MessageBody
                  parts={mergedParts}
                  chainStart={chainStart}
                  chainEnd={chainEnd}
                  role="assistant"
                  isStreaming={isStreaming}
                  enableProcessFold={false}
                />
              </div>
            </Message>
          ) : (
            isPending && <Shimmer className="text-xs">{t("tools.task.running")}</Shimmer>
          )}
        </div>
      </MaskScrollArea>
    </>
  );
};
