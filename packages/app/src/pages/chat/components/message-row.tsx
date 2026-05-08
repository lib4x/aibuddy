import { Fragment, memo, useCallback, useMemo } from "react";
import { isReasoningUIPart, isTextUIPart, type ChatAddToolOutputFunction } from "ai";
import { AlertCircle, BanIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { ChatMessageItem, ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { ChainBridge } from "@/components/ai-elements/queue";
import { MessagePart } from "@/components/message/message-part";
import { findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";
import { useSession } from "@/hooks/use-auth";

import { useChatContext } from "../chat-context";
import { hasMention, MentionText } from "./mention-text";

/** Compact terminal-state badge — error or cancelled (parallels AgentMessage's MessageErrorBlock). */
function MessageStatusBlock({ variant }: { variant: "error" | "cancelled" }) {
  const { t } = useTranslation("chat");
  if (variant === "error") {
    return (
      <div className="border-destructive/20 bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg border px-3 py-2 text-xs">
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
        <span>{t("status.error")}</span>
      </div>
    );
  }
  return (
    <div className="text-muted-foreground bg-muted/40 flex items-center gap-2 rounded-lg px-3 py-2 text-xs">
      <BanIcon className="size-3.5 shrink-0" />
      <span>{t("status.cancelled")}</span>
    </div>
  );
}

export interface MessageRowProps {
  message: ChatMessageItem;
  isFirst: boolean;
  isLast: boolean;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * Hybrid message row:
 *   - Agent (other): Slack-style — full-width left, avatar + name + time
 *     header, no bubble, markdown/code render at full column width
 *   - Self (user):   ChatGPT-style — right-aligned, narrow, soft bubble
 *     gives a visual anchor without WhatsApp-heavy cushioning
 *
 * The asymmetry matches reality: agent output is long-form (needs width),
 * user messages are typically short prompts (need identity, not width).
 */
function MessageRowComponent({ message, isFirst, isLast }: MessageRowProps) {
  const isAgent = message.senderType === "agent";
  const isSelf = !isAgent;
  const isStreaming = message.status === "streaming";
  const { agentMembers, addToolOutput: chatAddToolOutput } = useChatContext();
  const { data: user } = useSession();

  // Adapter: tool components call AI SDK's `({ tool, toolCallId, output })`
  // signature, but our chat hook signature is `(messageId, toolCallId, output)`
  // so we curry messageId from the row's message.
  const addToolOutput = useCallback<ChatAddToolOutputFunction<ZapvolMessage>>(
    ({ toolCallId, output }) => {
      chatAddToolOutput(message.id, toolCallId, output);
    },
    [chatAddToolOutput, message.id],
  );

  // Resolve sender identity
  const senderName = isAgent
    ? (agentMembers.find((a) => a.id === message.senderId)?.name ?? "Agent")
    : (user?.name ?? "You");
  const senderAvatar = isAgent
    ? (agentMembers.find((a) => a.id === message.senderId)?.avatar ?? null)
    : (user?.avatar ?? null);

  // Agent message hooks (write_todos merge + stage chain bridge).
  // Always called for hook-order consistency; user messages just pass through.
  const zapvolMessage = useMemo<ZapvolMessage>(
    () =>
      ({
        id: message.id,
        role: isAgent ? "assistant" : "user",
        parts: (message.parts ?? []) as ZapvolMessagePart[],
        metadata: message.metadata ?? undefined,
      }) as ZapvolMessage,
    [message.id, message.parts, message.metadata, isAgent],
  );
  // Pass isStreaming so the hook applies the correct write_todos merge mode
  // (matches AgentMessage in task pipeline — see components/message/agent-message.tsx).
  const mergedParts = useAgentMessage(zapvolMessage, isStreaming);
  const parts = isAgent ? mergedParts : ((message.parts ?? []) as ZapvolMessagePart[]);
  const chainStart = useMemo(() => (isAgent ? findStageChainStart(parts) : -1), [parts, isAgent]);

  const isError = message.status === "error";
  const isCancelled = message.status === "cancelled";

  const renderedBody =
    parts.length > 0 ? (
      <div className="flex flex-col gap-1.5 text-sm">
        {parts.map((part, idx) => {
          const isNarrative = isTextUIPart(part) || isReasoningUIPart(part);
          const inChain = isAgent && isNarrative && chainStart !== -1 && idx > chainStart;
          const partNode =
            isTextUIPart(part) && hasMention(part.text) ? (
              <MentionText text={part.text} />
            ) : (
              <MessagePart
                part={part}
                role={isAgent ? "assistant" : "user"}
                isStreaming={isStreaming}
                addToolOutput={addToolOutput}
              />
            );
          return inChain ? <ChainBridge key={idx}>{partNode}</ChainBridge> : <Fragment key={idx}>{partNode}</Fragment>;
        })}
        {isError && <MessageStatusBlock variant="error" />}
        {isCancelled && <MessageStatusBlock variant="cancelled" />}
      </div>
    ) : isStreaming ? (
      <div className="flex items-center gap-1.5 py-1">
        <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:0ms]" />
        <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:150ms]" />
        <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:300ms]" />
      </div>
    ) : isError ? (
      <MessageStatusBlock variant="error" />
    ) : isCancelled ? (
      <MessageStatusBlock variant="cancelled" />
    ) : null;

  // ─── Self (user) — right-aligned soft bubble + avatar mirror ────────────
  if (isSelf) {
    return (
      <div className={cn("group flex justify-end gap-3 px-4 py-0.5", isFirst && "mt-4", isLast && "mb-1")}>
        <div className="flex max-w-[75%] min-w-0 flex-col items-end">
          {isFirst && (
            <div className="mb-0.5 flex items-baseline gap-2">
              <span className="text-muted-foreground text-xs">{formatTime(message.createdAt)}</span>
              <span className="text-foreground text-sm font-semibold">{senderName}</span>
            </div>
          )}
          <div className="bg-primary/8 text-foreground rounded-2xl rounded-tr-sm px-3.5 py-2">{renderedBody}</div>
        </div>
        <div className="w-9 shrink-0 pt-0.5">
          {isFirst ? (
            <AgentAvatar size="default" name={senderName} avatar={senderAvatar} />
          ) : (
            <span className="text-muted-foreground/0 group-hover:text-muted-foreground/60 block text-left text-[10px] tabular-nums transition-colors">
              {formatTime(message.createdAt)}
            </span>
          )}
        </div>
      </div>
    );
  }

  // ─── Agent (other) — full-width left, Slack-style ──────────────────────
  return (
    <div className={cn("group flex gap-3 px-4 py-0.5", isFirst && "mt-4", isLast && "mb-1")}>
      <div className="w-9 shrink-0 pt-0.5">
        {isFirst ? (
          <AgentAvatar size="default" name={senderName} avatar={senderAvatar} />
        ) : (
          <span className="text-muted-foreground/0 group-hover:text-muted-foreground/60 block text-right text-[10px] tabular-nums transition-colors">
            {formatTime(message.createdAt)}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        {isFirst && (
          <div className="mb-0.5 flex items-baseline gap-2">
            <span className="text-foreground text-sm font-semibold">{senderName}</span>
            <span className="text-muted-foreground text-xs">{formatTime(message.createdAt)}</span>
          </div>
        )}
        {renderedBody}
      </div>
    </div>
  );
}

/**
 * Memoize on message ref + isFirst/isLast booleans. During streaming the
 * `messages` array gets a new ref each chunk, but only the streaming message
 * object's ref changes — non-streaming history rows skip re-render entirely
 * when context updates ripple through MessageList.
 *
 * Note: `useChatContext` inside this component still subscribes to context
 * changes; React re-renders the component when context value changes even with
 * memo. The internal hooks (useAgentMessage, MessagePart memo) ensure the
 * actual rendering work is cached, so the re-render is cheap.
 */
export const MessageRow = memo(MessageRowComponent, (prev, next) => {
  return prev.message === next.message && prev.isFirst === next.isFirst && prev.isLast === next.isLast;
});
