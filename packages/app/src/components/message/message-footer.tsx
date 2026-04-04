import { memo, useState } from "react";
import type { LanguageModelUsage } from "ai";
import { ThumbsDown, ThumbsUp } from "lucide-react";

import type { AggregatedUsage, AssistantMetadata } from "@zapvol/common";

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

type Feedback = "up" | "down" | null;

interface FeedbackActionsProps {
  messageId: string;
  feedback: Feedback;
  onFeedback: (feedback: Feedback) => void;
}

function FeedbackActions({ feedback, onFeedback }: FeedbackActionsProps) {
  const toggle = (value: "up" | "down") => {
    onFeedback(feedback === value ? null : value);
  };

  return (
    <MessageActions>
      <MessageAction
        tooltip="Good response"
        onClick={() => toggle("up")}
        className={cn("text-muted-foreground/60 hover:text-foreground size-7", feedback === "up" && "text-foreground")}
      >
        <ThumbsUp className="size-3.5" />
      </MessageAction>
      <MessageAction
        tooltip="Bad response"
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
  metadata?: Record<string, unknown>;
}

function MessageFooterComponent({ messageId, metadata }: MessageFooterProps) {
  const [feedback, setFeedback] = useState<Feedback>(null);

  const assistantMeta = metadata as AssistantMetadata | undefined;
  const totalUsage = assistantMeta?.totalUsage as LanguageModelUsage | undefined;
  const modelId = assistantMeta?.modelId;

  // 流式过程中或无 metadata 时不显示
  if (!assistantMeta?.completedAt) return null;

  return (
    <MessageToolbar className="mt-1 justify-start opacity-0 transition-opacity group-hover:opacity-100">
      {totalUsage && <UsageTrigger usage={totalUsage} modelId={modelId} />}
      <FeedbackActions messageId={messageId} feedback={feedback} onFeedback={setFeedback} />
    </MessageToolbar>
  );
}

export const MessageFooter = memo(MessageFooterComponent);
