"use client";

import { useEffect, useMemo, useState } from "react";
import { readUIMessageStream, type UIMessageChunk } from "ai";
import { ChevronRight, LibraryBig, Network } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AgentStreamChunk, AppMessage, AppMessagePart, ToolComponentProps, ToolStreamChunk } from "@zapvol/common";
import type { TaskInput, TaskOutput } from "@zapvol/common/tools/task.tool";

import { cn, getToolStatus, truncate } from "@/lib/utils";
import { Message } from "@/components/ai-elements/message";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { ToolBarHeader, ToolHeaderAgent } from "@/components/ai-elements/tool-view";
import { MessageBody } from "@/components/message/message-body";
import { MaskScrollArea } from "@/components/ui/mask-scroll-area";
import { findStageChainEnd, findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";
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

// ─── TaskResultBlock — main-view (result-first) ────────────────────────────────
// The subagent step in the chat stream shows its RESULT (the delivered answer),
// not a process label. A header line carries the source identity + a "查看执行过程"
// affordance; the body is the summary. The whole block is click-to-open — the panel
// (TaskPanel) shows the execution process. (Click wiring lives in message-part via
// `expand: "panel"`.)

export const TaskResultBlock = ({ part }: ToolComponentProps<TaskOutput>) => {
  const { t } = useTranslation("common");
  const input = part.input as TaskInput | undefined;
  const output = part.output;
  const { isPending, isError } = getToolStatus(part);
  const warn = isError || output?.status === "error" || output?.status === "aborted";

  const HeaderIcon = iconForSubagentType(input?.subagent_type);
  const kind = subagentKindLabel(input, t);

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border transition-colors",
        "group-hover/tool:border-border/80 group-hover/tool:shadow-sm",
        warn ? "border-warning/40" : "border-border/70",
      )}
    >
      <div className="border-border/50 bg-muted/30 flex items-center gap-2 border-b px-3 py-1.5 text-xs">
        <span className="text-muted-foreground flex items-center gap-1.5">
          <HeaderIcon
            className={cn("size-3.5", input?.subagent_type === "knowledge" && "text-amber-600 dark:text-amber-400")}
          />
          {kind}
        </span>
        <span className="text-muted-foreground/70 ml-auto flex items-center gap-1.5">
          {output?.steps != null && output.steps > 0 && (
            <span className="bg-muted rounded px-1.5 py-0.5 tabular-nums">
              {t("tools.task.steps", { count: output.steps })}
            </span>
          )}
          {t("tools.task.viewProcess")}
          <ChevronRight className="size-3.5" />
        </span>
      </div>
      <div className="px-3 py-2.5 text-sm leading-relaxed">
        {isPending ? (
          <Shimmer className="text-sm">{t("tools.task.running")}</Shimmer>
        ) : output?.summary ? (
          <p className="text-foreground whitespace-pre-wrap">{output.summary}</p>
        ) : (
          <span className="text-muted-foreground/70 italic">{t("tools.task.noResult", { defaultValue: "—" })}</span>
        )}
      </div>
    </div>
  );
};

// ─── TaskPanel — workspace right-panel (execution process) ─────────────────────
// The analog of the team worker's MemberStreamPane: the header projects the subagent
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

  return (
    <>
      <ToolBarHeader>
        <Network className="text-muted-foreground size-4 shrink-0" />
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
