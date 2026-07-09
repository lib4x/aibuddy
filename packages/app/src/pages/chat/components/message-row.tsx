import { memo, useCallback, useMemo } from "react";
import { isTextUIPart, type ChatAddToolOutputFunction } from "ai";

import type { ChatMessageItem, AppMessage, AppMessagePart, AppUIMessage } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { MessageBody } from "@/components/message/message-body";
import { MessageStatusBlock } from "@/components/message/message-status-block";
import { RelativeTime } from "@/components/relative-time";
import { findStageChainEnd, findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";
import { useSession } from "@/hooks/use-auth";

import { useChatContext } from "../chat-context";
import { hasMention, MentionText } from "./mention-text";

export interface MessageRowProps {
  message: ChatMessageItem;
  isFirst: boolean;
  isLast: boolean;
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * ChatGPT-style hybrid row:
 *   - Self (user):   right-aligned soft bubble (`bg-primary/8`, max-w-[75%]),
 *                    avatar on the right — visual anchor for "this is me"
 *                    without going full WhatsApp-bubble heaviness
 *   - Agent (other): left avatar + name/time header, no bubble, content fills
 *                    the column up to a phantom right slot that mirrors the
 *                    user avatar column — both senders' content stops at the
 *                    same right-side column line
 *
 * The asymmetry matches reality: agent output is long-form (markdown / code /
 * tool results — needs width); user messages are typically short prompts
 * (need identity, not width). Mainstream agent products (ChatGPT, Claude,
 * Cursor) all use this layout.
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
  const addToolOutput = useCallback<ChatAddToolOutputFunction<AppUIMessage>>(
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
  const zapvolMessage = useMemo<AppMessage>(
    () =>
      ({
        id: message.id,
        role: isAgent ? "assistant" : "user",
        parts: (message.parts ?? []) as AppMessagePart[],
        metadata: message.metadata ?? undefined,
      }) as AppMessage,
    [message.id, message.parts, message.metadata, isAgent],
  );
  // Pass isStreaming so the hook applies the correct write_todos merge mode
  // (matches AgentMessage in task pipeline — see components/message/agent-message.tsx).
  const mergedParts = useAgentMessage(zapvolMessage, isStreaming);
  const parts = isAgent ? mergedParts : ((message.parts ?? []) as AppMessagePart[]);
  // User-side never enters a write_todos chain — gate the computation so user
  // text never gets ChainBridge-wrapped.
  const chainStart = useMemo(() => (isAgent ? findStageChainStart(parts) : -1), [parts, isAgent]);
  // Chain conclusion: when the LAST write_todos has all todos done, close
  // out the chain so post-completion narrative renders standalone instead
  // of nested under the visual chain (avoids the bug where complete + closing
  // text get indented as if subparts of the final write_todos card).
  // terminal（流已终止）也收口：末阶段即便仍 in_progress，交付文本已被 useAgentMessage 抬到
  // 顶层，收口让它以干净顶层答案渲染。terminal 判定须与 useAgentMessage 内保持一致。
  const terminal =
    (message.metadata as { finishReason?: string } | undefined)?.finishReason !== undefined || !isStreaming;
  const chainEnd = useMemo(() => (isAgent ? findStageChainEnd(parts, terminal) : -1), [parts, isAgent, terminal]);

  const isError = message.status === "error";
  const isCancelled = message.status === "cancelled";

  // Custom renderer: substitute MentionText for text parts containing @mentions.
  // Falls back to default MessagePart for everything else.
  const renderPart = useCallback(
    (part: AppMessagePart) =>
      isTextUIPart(part) && hasMention(part.text) ? <MentionText text={part.text} /> : null,
    [],
  );

  const renderedBody =
    parts.length > 0 ? (
      <div className="flex flex-col gap-1.5 text-sm">
        <MessageBody
          parts={parts}
          chainStart={chainStart}
          chainEnd={chainEnd}
          role={isAgent ? "assistant" : "user"}
          isStreaming={isStreaming}
          addToolOutput={addToolOutput}
          renderPart={renderPart}
        />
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
              <RelativeTime iso={message.createdAt} className="text-muted-foreground text-xs" />
              <span className="text-foreground text-sm font-semibold">{senderName}</span>
            </div>
          )}
          <div className="bg-primary/8 text-foreground rounded-2xl rounded-tr-sm px-3.5 py-2">{renderedBody}</div>
        </div>
        <div className="w-9 shrink-0 pt-0.5">
          {isFirst ? (
            <AgentAvatar size="default" shape="circle" name={senderName} avatar={senderAvatar} />
          ) : (
            <span className="text-muted-foreground/0 group-hover:text-muted-foreground/60 text-2xs block text-left tabular-nums transition-colors">
              {formatTime(message.createdAt)}
            </span>
          )}
        </div>
      </div>
    );
  }

  // ─── Agent (other) — left avatar, right phantom slot mirrors user avatar
  //     column so agent content's right boundary lines up with where user
  //     avatars sit. Without the phantom, agent text extends ~48px past that
  //     column line and the two-column visual frame breaks. ────────────────
  return (
    <div className={cn("group flex gap-3 px-4 py-0.5", isFirst && "mt-4", isLast && "mb-1")}>
      <div className="w-9 shrink-0 pt-0.5">
        {isFirst ? (
          <AgentAvatar size="default" shape="circle" name={senderName} avatar={senderAvatar} />
        ) : (
          <span className="text-muted-foreground/0 group-hover:text-muted-foreground/60 text-2xs block text-right tabular-nums transition-colors">
            {formatTime(message.createdAt)}
          </span>
        )}
      </div>

      <div className="min-w-0 flex-1">
        {isFirst && (
          <div className="mb-0.5 flex items-baseline gap-2">
            <span className="text-foreground text-sm font-semibold">{senderName}</span>
            <RelativeTime iso={message.createdAt} className="text-muted-foreground text-xs" />
          </div>
        )}
        {renderedBody}
      </div>

      <div aria-hidden className="w-9 shrink-0" />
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
