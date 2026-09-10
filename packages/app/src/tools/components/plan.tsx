import type { ComponentType } from "react";
import { CircleCheck, Flag, Square, XCircle } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AppMessagePart, ToolComponentProps } from "@aibuddy/common";

import { cn, decodeModelText } from "@/lib/utils";
import {
  QueueItemContent,
  QueueSection,
  QueueSectionContent,
  QueueSectionLabel,
  QueueSectionTrigger,
} from "@/components/ai-elements/queue";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { useToolActions, useToolExpandOverride } from "@/stores/tool-store";

/** Renders a nested message part (a stage's subpart: text / tool / file / reasoning). */
export type MessagePartRenderer = ComponentType<{ part: AppMessagePart; isStreaming?: boolean }>;

/** Render status of a single plan stage. `aborted`/`error` are terminal-stream fallbacks. */
export type StageRenderStatus = "pending" | "in_progress" | "done" | "aborted" | "error";

/**
 * Synthetic per-stage part input, built by `useAgentMessage` from the authoritative
 * PlanState plus the work parts that ran while the stage was in_progress. The component
 * is purely presentational — every field is already resolved server-side.
 */
export interface StagePartInput {
  stageId: string;
  stageIndex: number;
  total: number;
  content: string;
  deliverable: string;
  /** This stage's deliverable needs a human decision at close — declared in the plan, visible before execution. */
  gate?: boolean;
  status: StageRenderStatus;
  /**
   * This is the execution frontier — the stage the agent is (or was last) working on: raw
   * `in_progress`, i.e. `stages[pointer]`. Stays true even after a clean turn-end converts its
   * rendered `status` to `done` (models often skip the final `advance`). Distinct from
   * `status === "in_progress"`: a genuinely completed plan (final advance ticked → pointer past
   * the end) has NO frontier, so every stage collapses. Used to keep the frontier expanded.
   */
  isCurrent?: boolean;
  /** Completion receipt supplied at `advance` time (done stages only). */
  evidence?: string;
  subparts: AppMessagePart[];
  hasNext: boolean;
  isStreaming?: boolean;
}

export const PlanStageComponent = (props: ToolComponentProps & { renderMessagePart?: MessagePartRenderer }) => {
  const { part, renderMessagePart: MessagePart } = props;
  const { t } = useTranslation("common");
  const input = part.input as StagePartInput | undefined;

  // Expand state keyed by toolCallId (stage parts have stable ids `${plan}_stage_${id}`).
  // Hooks must run before any early return.
  const expandOverride = useToolExpandOverride(part.toolCallId);
  const { toggleExpand } = useToolActions();

  // A raw `plan` part can reach us mid-stream, before useAgentMessage folds it into a
  // synthetic stage part (its input is still partial JSON / empty). Folded stage parts
  // always carry `subparts`; a raw one doesn't. Show a planning placeholder until the
  // stages parse and the timeline replaces this with real stage rows.
  if (!input || input.subparts === undefined) {
    return (
      // Mirror a pending stage row (heartbeat dot + gap-2 + text-sm) so this
      // placeholder is a seamless precursor to the real stages — no font-size
      // jump or vertical shift when the plan parses and stage rows replace it.
      <div className="flex items-start gap-2 py-0.5">
        <span className="flex size-4 items-center justify-center">
          <span className="bg-muted-foreground size-2 animate-[var(--animate-heartbeat)] rounded-full" />
        </span>
        <Shimmer as="span" className="text-muted-foreground text-sm">
          {t("tools.plan.planning")}
        </Shimmer>
      </div>
    );
  }

  const status = input.status;
  const isDone = status === "done";
  const isAborted = status === "aborted";
  const isError = status === "error";
  const isActive = status === "in_progress";

  const showHeartbeat = isActive && input.isStreaming !== false;
  const isMuted = !isActive;

  const hasSubparts = input.subparts.length > 0;
  const hasEvidence = isDone && Boolean(input.evidence);
  const expandable = hasSubparts || hasEvidence;

  // Expand the execution frontier, not just the live-active stage: when the turn ends without a
  // final `advance` the frontier renders `done` (isActive=false) but should still show its work.
  const open = expandOverride ?? (isActive || input.isCurrent === true);

  const icon = isError ? (
    <XCircle className="text-destructive size-3.5" />
  ) : isAborted ? (
    <Square className="text-muted-foreground size-3.5" />
  ) : isDone ? (
    <CircleCheck className="size-3.5" />
  ) : showHeartbeat ? (
    <span className="flex size-4 items-center justify-center">
      <span className="bg-muted-foreground size-2 animate-[var(--animate-heartbeat)] rounded-full" />
    </span>
  ) : (
    <span className="flex size-4 items-center justify-center">
      <span className="bg-muted-foreground size-2 rounded-full" />
    </span>
  );

  return (
    <QueueSection showLine={input.hasNext} open={open} onOpenChange={(next) => toggleExpand(part.toolCallId, next)}>
      <QueueSectionTrigger
        className={cn(
          "bg-transparent px-0 py-0.5 font-normal hover:bg-transparent focus:ring-0",
          expandable ? "cursor-pointer" : "cursor-default",
          isMuted && !expandable ? "text-muted-foreground" : "text-foreground",
        )}
        disabled={!expandable}
      >
        <QueueSectionLabel
          hideArrow={!expandable}
          icon={icon}
          label={
            <QueueItemContent className={isMuted && !expandable ? "text-muted-foreground" : "text-foreground"}>
              {input.content ? (
                <span className="inline-flex items-center gap-1.5">
                  {decodeModelText(input.content)}
                  {/* Only unfinished gated stages are badged — once done, the human has already
                      signed off, so the badge becomes noise. */}
                  {input.gate && !isDone && (
                    <span className="text-muted-foreground border-border/60 inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-px text-xs">
                      <Flag className="size-3" />
                      {t("tools.plan.gate")}
                    </span>
                  )}
                </span>
              ) : (
                // text-sm to match the resolved stage content (QueueItemContent),
                // so an empty in-progress stage doesn't shrink then grow.
                <Shimmer as="span" className="text-muted-foreground text-sm">
                  {t("tools.plan.planning")}
                </Shimmer>
              )}
            </QueueItemContent>
          }
        />
      </QueueSectionTrigger>

      <QueueSectionContent className={cn("!pl-0", input.isStreaming === false && "!animate-none")}>
        {/* Execution first (text / tools done while the stage was in progress) … */}
        {MessagePart && hasSubparts && (
          <div className="space-y-1.5 pb-1">
            {input.subparts.map((sub, i) => (
              <MessagePart key={i} part={sub} isStreaming={input.isStreaming} />
            ))}
          </div>
        )}
        {/* … then the advance receipt (evidence) that CLOSED the stage — always last. */}
        {hasEvidence && input.evidence && (
          <p className="text-muted-foreground mt-1 text-xs">{decodeModelText(input.evidence)}</p>
        )}
      </QueueSectionContent>
    </QueueSection>
  );
};
