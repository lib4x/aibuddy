import { memo, useState } from "react";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { AssistantMetadata, MessageFeedback } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { MessageAction, MessageActions, MessageToolbar } from "@/components/ai-elements/message";
import { useSetMessageFeedback } from "@/hooks/queries/use-task";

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
    <MessageToolbar className="mt-0 justify-start opacity-0 transition-opacity group-hover:opacity-100">
      {taskId && <FeedbackActions feedback={feedback} onFeedback={handleFeedback} />}
    </MessageToolbar>
  );
}

export const MessageFooter = memo(MessageFooterComponent);
