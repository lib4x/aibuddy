"use client";

import { useEffect, useMemo, useState } from "react";
import {
  getToolName,
  isReasoningUIPart,
  isTextUIPart,
  isToolUIPart,
  readUIMessageStream,
  type UIMessageChunk,
} from "ai";
import { LibraryBig, Network } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  AgentStreamChunk,
  AppMessage,
  AppMessagePart,
  ToolComponentProps,
  ToolStreamChunk,
} from "@aibuddy/common";
import { TOOL_NAME_TO_KEY } from "@aibuddy/common";
import type { TaskInput, TaskOutput } from "@aibuddy/common/tools/task.tool";

import { getToolStatus, truncate } from "@/lib/utils";
import { Message } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { buildVerbWithTarget, ToolCompactRow } from "@/components/ai-elements/tool-compact-row";
import { ToolBarHeader, ToolHeaderAgent } from "@/components/ai-elements/tool-view";
import { MessageBody } from "@/components/message/message-body";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { findStageChainEnd, findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";
import { useToolMetaMap, type LocalizedToolMeta } from "@/hooks/use-tool-meta";
import { useSubagentTrace, useToolStreamChunks } from "@/stores/tool-store";

// ─── Helpers ─────────────────────────────────────────────────────────────────

// The subagent icon for the result-block header: a per-type identity glyph. Knowledge
// gets the library icon; everything else the generic task/network glyph.
function iconForSubagentType(type?: string) {
  return type === "knowledge" ? LibraryBig : Network;
}

// The subagent's display kind — its per-type i18n label ("知识库检索" …), falling back to
// the raw type slug, or the generic task title when untyped. Shared by the result block
// and the panel so both read the same label.
type TFn = (key: string, opts?: Record<string, unknown>) => string;
function subagentKindLabel(input: TaskInput | undefined, t: TFn): string {
  return input?.subagent_type
    ? t(`tools.task.kind.${input.subagent_type}`, { defaultValue: input.subagent_type })
    : t("tools.task.title");
}

// The subagent's live "current step" — a one-line ticker for the main view while it runs.
// Scans the assembled parts from the end for the most recent meaningful activity:
//   text      → the agent's own narration (already localized) — the richest signal
//   tool call → the tool's capability label ("Search" / "Filesystem" …), via TOOL_NAME_TO_KEY
//   reasoning → a generic "Thinking…" (raw chain-of-thought isn't surfaced)
// Returns undefined before any activity lands, so the caller falls back to "Running…".
function latestStepLabel(
  parts: readonly AppMessagePart[],
  metaMap: Record<string, LocalizedToolMeta>,
  t: TFn,
): string | undefined {
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (isTextUIPart(p)) {
      const text = p.text?.trim();
      if (text) return truncate(text, 60);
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
        for await (const msg of readUIMessageStream({ stream })) {
          if (!cancelled) setParts(msg.parts as AppMessagePart[]);
        }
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

// ─── TaskResultBlock — main-view (one-line, process-then-result) ───────────────
// A single borderless narration row (same T1 language as memory / search / team_*),
// click-to-open into TaskPanel (wiring lives in message-part via `expand: "panel"`):
//   running  → live "current step" ticker, re-derived from the subagent's streamed
//              parts on every chunk (latestStepLabel) — the main view is no longer dumb.
//   done     → collapses to "已完成 · {summary first line}" with a step-count metric;
//              the FULL summary + step-by-step trace stay one click away in the panel.
// The live chunks are transient (gone after reload / for historical rows), so a settled
// block assembles nothing — only the actively-running row pays the assembly cost.

export const TaskResultBlock = ({ part }: ToolComponentProps<TaskOutput>) => {
  const { t } = useTranslation("common");
  const metaMap = useToolMetaMap();
  const input = part.input as TaskInput | undefined;
  const output = part.output;
  const { isPending } = getToolStatus(part);

  const liveChunks = useToolStreamChunks(part.toolCallId);
  const liveParts = useAssembledParts(liveChunks);

  const HeaderIcon = iconForSubagentType(input?.subagent_type);
  // The subagent finished but reported a non-clean semantic status — the tool part is
  // still `output-available` (getToolStatus sees no error), so surface it ourselves via
  // a truthful verb + warning-tinted identity icon instead of a misleading "Completed".
  const warn = output?.status === "error" || output?.status === "aborted";
  const doneVerb =
    output?.status === "error"
      ? t("tools.task.failed")
      : output?.status === "aborted"
        ? t("tools.task.aborted")
        : t("tools.task.completed");

  // Running → the live step ticker (falls back to "Running…" before the first part
  // lands). Done → "{verb} · {summary first line}", the deliverable kept readable inline
  // while the full text lives in the panel.
  const summaryLine = output?.summary
    ?.split("\n")
    .find((l) => l.trim())
    ?.trim();
  const primary = isPending
    ? (latestStepLabel(liveParts, metaMap, t) ?? t("tools.task.running"))
    : summaryLine
      ? buildVerbWithTarget(doneVerb, truncate(summaryLine, 60))
      : doneVerb;
  const secondary = !isPending && output?.steps ? t("tools.task.steps", { count: output.steps }) : undefined;

  return (
    <ToolCompactRow
      part={part}
      borderless
      icon={<HeaderIcon className="size-3.5" />}
      iconColor={warn ? "text-warning" : undefined}
      primary={primary}
      secondary={secondary}
    />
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
  const liveParts = useAssembledParts(liveChunks);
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
  const HeaderIcon = iconForSubagentType(input?.subagent_type);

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
