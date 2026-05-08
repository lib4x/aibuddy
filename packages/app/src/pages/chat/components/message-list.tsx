import { useMemo } from "react";
import { useStickToBottom } from "use-stick-to-bottom";

import type { ChatMessageItem } from "@zapvol/common";

import { useChatContext } from "../chat-context";
import { ChannelEmptyState } from "./channel-empty-state";
import { MessageRow } from "./message-row";

const GROUP_GAP_MS = 5 * 60 * 1000;

/**
 * Pre-compute groupings into stable booleans so MessageRow's memo (which
 * compares by `===`) works — passing functions as props would force re-render
 * every chunk because closures recreate.
 */
function computeGroupings(messages: ChatMessageItem[]): { isFirst: boolean; isLast: boolean }[] {
  return messages.map((message, i) => {
    let isFirst = true;
    if (i > 0) {
      const prev = messages[i - 1];
      if (prev.senderId === message.senderId && prev.senderType === message.senderType) {
        const gap = new Date(message.createdAt).getTime() - new Date(prev.createdAt).getTime();
        isFirst = gap > GROUP_GAP_MS;
      }
    }
    let isLast = true;
    if (i < messages.length - 1) {
      const next = messages[i + 1];
      if (next.senderId === message.senderId && next.senderType === message.senderType) {
        const gap = new Date(next.createdAt).getTime() - new Date(message.createdAt).getTime();
        isLast = gap > GROUP_GAP_MS;
      }
    }
    return { isFirst, isLast };
  });
}

export function MessageList() {
  const { messages, conversationId, conversation } = useChatContext();

  // Library auto-scrolls when content height changes AND user is at bottom.
  // No manual scroll triggers — the library's ResizeObserver handles streaming
  // chunks, new messages, and conversation switches automatically.
  const { scrollRef, contentRef } = useStickToBottom({
    initial: "instant",
    resize: "smooth",
  });

  // Recompute groupings only when messages reference changes. During streaming,
  // messages ref changes per chunk so this re-runs — but the booleans for
  // history rows stay identical, so MessageRow.memo skips re-render for them.
  const groupings = useMemo(() => computeGroupings(messages), [messages]);

  return (
    <div
      ref={scrollRef}
      data-conversation-panel
      data-conversation-panel-id={conversationId}
      className="grow overflow-y-auto py-3 [&::-webkit-scrollbar]:w-2 [&::-webkit-scrollbar-thumb]:rounded"
    >
      <div ref={contentRef} className="font-prose mx-auto max-w-5xl">
        {messages.length === 0 && conversation?.type === "channel" ? (
          <ChannelEmptyState />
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
    </div>
  );
}
