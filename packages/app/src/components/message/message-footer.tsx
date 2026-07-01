import { memo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { LanguageModelUsage } from "ai";
import { ThumbsDown, ThumbsUp } from "lucide-react";

import type { AggregatedUsage, AssistantMetadata, MessageFeedback } from "@zapvol/common";

import { useSetMessageFeedback } from "@/hooks/queries/use-task";
import { cn } from "@/lib/utils";
import {
  Context,
  ContextCacheUsage,
  ContextContent,
  ContextContentBody,
  ContextContentFooter,
  ContextInputUsage,
  ContextOutputUsage,
  ContextReasoningUsage,
  ContextTrigger,
} from "@/components/ai-elements/context";
import { MessageAction, MessageActions, MessageToolbar } from "@/components/ai-elements/message";
import { Button } from "@/components/ui/button";

// ============================================================================
// Usage 转换
// ============================================================================

function toAggregatedUsage(usage: LanguageModelUsage): AggregatedUsage {
  return {
    inputTokens: usage.inputTokens ?? 0,
    outputTokens: usage.outputTokens ?? 0,
    totalTokens: usage.totalTokens ?? 0,
    cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? 0,
    reasoningTokens: usage.outputTokenDetails?.reasoningTokens ?? 0,
  };
}

const compactNumber = new Intl.NumberFormat("en-US", { notation: "compact" });

// ============================================================================
// Usage 触发器（点击弹出详情）
// ============================================================================

interface UsageTriggerProps {
  usage: LanguageModelUsage;
  modelId?: string;
}

function UsageTrigger({ usage, modelId }: UsageTriggerProps) {
  const totalTokens = usage.totalTokens ?? 0;
  if (!totalTokens) return null;

  const aggregated = toAggregatedUsage(usage);

  return (
    <Context usedTokens={totalTokens} maxTokens={totalTokens} usage={aggregated} modelId={modelId}>
      <ContextTrigger>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground/60 hover:text-muted-foreground h-7 cursor-pointer px-2 text-xs font-normal"
        >
          {compactNumber.format(totalTokens)} tokens
        </Button>
      </ContextTrigger>
      <ContextContent align="start">
        <ContextContentBody className="space-y-1.5">
          <ContextInputUsage />
          <ContextOutputUsage />
          <ContextReasoningUsage />
          <ContextCacheUsage />
        </ContextContentBody>
        <ContextContentFooter />
      </ContextContent>
    </Context>
  );
}

// ============================================================================
// 反馈按钮
// ============================================================================

type Feedback = MessageFeedback | null;

interface FeedbackActionsProps {
  feedback: Feedback;
  onFeedback: (feedback: Feedback) => void;
}

function FeedbackActions({ feedback, onFeedback }: FeedbackActionsProps) {
  const { t } = useTranslation("task");
  const toggle = (value: MessageFeedback) => {
    onFeedback(feedback === value ? null : value);
  };

  return (
    <MessageActions>
      <MessageAction
        tooltip={t("feedback.good")}
        onClick={() => toggle("up")}
        className={cn("text-muted-foreground/60 hover:text-foreground size-7", feedback === "up" && "text-foreground")}
      >
        <ThumbsUp className="size-3.5" />
      </MessageAction>
      <MessageAction
        tooltip={t("feedback.bad")}
        onClick={() => toggle("down")}
        className={cn(
          "text-muted-foreground/60 hover:text-foreground size-7",
          feedback === "down" && "text-foreground",
        )}
      >
        <ThumbsDown className="size-3.5" />
      </MessageAction>
    </MessageActions>
  );
}

// ============================================================================
// MessageFooter
// ============================================================================

interface MessageFooterProps {
  messageId: string;
  /** Owning task — required to persist feedback. Feedback actions render only when set. */
  taskId?: string | null;
  metadata?: Record<string, unknown>;
}

function readFeedback(metadata?: Record<string, unknown>): Feedback {
  const raw = metadata?.feedback;
  return raw === "up" || raw === "down" ? raw : null;
}

function MessageFooterComponent({ messageId, taskId, metadata }: MessageFooterProps) {
  // Seed from the persisted value folded into metadata at hydration; the local
  // state then drives the instant toggle while the mutation writes it through.
  const [feedback, setFeedback] = useState<Feedback>(() => readFeedback(metadata));
  const setMessageFeedback = useSetMessageFeedback(taskId ?? "");

  const assistantMeta = metadata as AssistantMetadata | undefined;
  const totalUsage = assistantMeta?.totalUsage as LanguageModelUsage | undefined;
  const modelId = assistantMeta?.modelId;

  // 流式过程中或无 metadata 时不显示
  if (!assistantMeta?.completedAt) return null;

  const handleFeedback = (next: Feedback) => {
    if (!taskId) return;
    const prev = feedback;
    setFeedback(next); // optimistic
    setMessageFeedback.mutate(
      { messageId, feedback: next },
      {
        // Only revert if a newer click hasn't already superseded this value —
        // otherwise a failed earlier request would clobber the value a later
        // (successful) click just set.
        onError: () => setFeedback((cur) => (cur === next ? prev : cur)),
      },
    );
  };

  return (
    <MessageToolbar className="mt-1 justify-start opacity-0 transition-opacity group-hover:opacity-100">
      {totalUsage && <UsageTrigger usage={totalUsage} modelId={modelId} />}
      {taskId && <FeedbackActions feedback={feedback} onFeedback={handleFeedback} />}
    </MessageToolbar>
  );
}

export const MessageFooter = memo(MessageFooterComponent);
