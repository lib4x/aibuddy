import { useMemo, type ReactNode } from "react";
import { useStickToBottom } from "use-stick-to-bottom";

import type { ChatMessageItem } from "@zapvol/common";

import { ReleaseAutoScrollProvider } from "@/components/message/auto-scroll-control";

import { useChatContext } from "../chat-context";
import { ChannelEmptyState } from "./channel-empty-state";
import { DirectEmptyState } from "./direct-empty-state";
import { MessageRow } from "./message-row";

/**
 * Two messages belong to the same visual group when they share a sender.
 * Unlike human chat, we deliberately do NOT split on a time gap: an agent's
 * consecutive replies are one continuous turn even when minutes pass between
 * tool calls, and any interleaving user message already breaks the group by
 * sender change. So the avatar + name header renders once per contiguous
 * same-sender run instead of repeating on every message.
 */
function sameGroup(a: ChatMessageItem, b: ChatMessageItem): boolean {
  return a.senderType === b.senderType && a.senderId === b.senderId;
}

/**
 * Pre-compute groupings into stable booleans so MessageRow's memo (which
 * compares by `===`) works — passing functions as props would force re-render
 * every chunk because closures recreate.
 */
function computeGroupings(messages: ChatMessageItem[]): { isFirst: boolean; isLast: boolean }[] {
  return messages.map((message, i) => ({
    isFirst: i === 0 || !sameGroup(messages[i - 1], message),
    isLast: i === messages.length - 1 || !sameGroup(messages[i + 1], message),
  }));
}

export function MessageList({ footer }: { footer?: ReactNode }) {
  const { messages, conversationId, conversation } = useChatContext();

  // Library auto-scrolls when content height changes AND user is at bottom.
  // No manual scroll triggers — the library's ResizeObserver handles streaming
  // chunks, new messages, and conversation switches automatically.
  const { scrollRef, contentRef, stopScroll } = useStickToBottom({
    initial: "instant",
    resize: "smooth",
  });

  // Recompute groupings only when messages reference changes. During streaming,
  // messages ref changes per chunk so this re-runs — but the booleans for
  // history rows stay identical, so MessageRow.memo skips re-render for them.
  const groupings = useMemo(() => computeGroupings(messages), [messages]);

  // Plan-C structural alignment: messages + footer share a single
  // `mx-auto max-w-4xl` container. The scroll lives on the outer div so the
  // scrollbar's width reservation reduces the same content-box for both
  // children — no compensation hack needed (was scrollbar-gutter).
  return (
    <ReleaseAutoScrollProvider value={stopScroll}>
      <div
        ref={scrollRef}
        data-conversation-panel
        data-conversation-panel-id={conversationId}
        className="grow overflow-y-auto [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded"
      >
        <div ref={contentRef} className="font-prose mx-auto flex min-h-full max-w-4xl flex-col">
          <div className="grow py-3">
            {messages.length === 0 && conversation?.type === "channel" ? (
              <ChannelEmptyState />
            ) : messages.length === 0 && conversation?.type === "direct" ? (
              <DirectEmptyState />
            ) : (
              messages.map((message, i) => (
                <MessageRow
                  key={message.id}
                  message={message}
                  isFirst={groupings[i].isFirst}
                  isLast={groupings[i].isLast}
                />
              ))
            )}
          </div>
          {footer && <div className="bg-background sticky bottom-0 z-10 pt-2">{footer}</div>}
        </div>
      </div>
    </ReleaseAutoScrollProvider>
  );
}
