import { Fragment, useMemo, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useStickToBottom } from "use-stick-to-bottom";

import type { ChatMessageItem } from "@aibuddy/common";

import { ReleaseAutoScrollProvider } from "@/components/message/auto-scroll-control";
import { Skeleton } from "@/components/ui/skeleton";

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

function sameDay(a: string, b: string): boolean {
  const da = new Date(a);
  const db = new Date(b);
  return da.getFullYear() === db.getFullYear() && da.getMonth() === db.getMonth() && da.getDate() === db.getDate();
}

/**
 * Pre-compute groupings into stable booleans so MessageRow's memo (which
 * compares by `===`) works — passing functions as props would force re-render
 * every chunk because closures recreate.
 */
function computeGroupings(messages: ChatMessageItem[]): { isFirst: boolean; isLast: boolean; showDate: boolean }[] {
  return messages.map((message, i) => {
    // A crossed day is a hard break: it both draws a divider AND reopens the group
    // so the first message under the divider re-shows its avatar + name (otherwise a
    // divider would slice a same-sender group in half, leaving the lower half unlabeled).
    // `i === 0` short-circuits before messages[i - 1] is read — the original safety holds.
    const newDay = i === 0 || !sameDay(messages[i - 1].createdAt, message.createdAt);
    return {
      isFirst: newDay || !sameGroup(messages[i - 1], message),
      isLast:
        i === messages.length - 1 ||
        !sameGroup(messages[i + 1], message) ||
        !sameDay(message.createdAt, messages[i + 1].createdAt),
      showDate: newDay,
    };
  });
}

/**
 * Cross-day hard break. Centered date + hairline rules on both sides: the divider is
 * STRUCTURE, not CONTENT — no background block, no bold, muted down to just a rhythm cue.
 */
function DateDivider({ iso }: { iso: string }) {
  const { i18n, t } = useTranslation("chat");
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);

  const label = sameDay(iso, today.toISOString())
    ? t("dateDivider.today")
    : sameDay(iso, yesterday.toISOString())
      ? t("dateDivider.yesterday")
      : date.toLocaleDateString(i18n.language, {
          month: "long",
          day: "numeric",
          year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
        });

  return (
    <div className="flex items-center gap-3 px-4 py-4">
      <span aria-hidden className="border-border/60 h-0 flex-1 border-t" />
      <span className="text-muted-foreground shrink-0 text-xs">{label}</span>
      <span aria-hidden className="border-border/60 h-0 flex-1 border-t" />
    </div>
  );
}

function UserMessageSkeleton() {
  return (
    <div className="mt-4 flex justify-end gap-3 px-4 py-0.5">
      <div className="flex max-w-[75%] flex-col items-end">
        <div className="mb-1 flex items-baseline gap-2">
          <Skeleton className="h-3 w-10" />
          <Skeleton className="h-3 w-16" />
        </div>
        <div className="bg-primary/8 rounded-2xl rounded-tr-sm px-3.5 py-2">
          <Skeleton className="h-4 w-52" />
        </div>
      </div>
      <Skeleton className="mt-0.5 h-9 w-9 shrink-0 rounded-full" />
    </div>
  );
}

function AgentMessageSkeleton({ lines }: { lines: string[] }) {
  return (
    <div className="mt-4 flex gap-3 px-4 py-0.5">
      <Skeleton className="mt-0.5 h-9 w-9 shrink-0 rounded-md" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-baseline gap-2">
          <Skeleton className="h-3 w-20" />
          <Skeleton className="h-3 w-10" />
        </div>
        {lines.map((w, i) => (
          <Skeleton key={i} className="h-4" style={{ width: w }} />
        ))}
      </div>
      <div className="w-9 shrink-0" />
    </div>
  );
}

function MessageListSkeleton() {
  return (
    <div className="py-3">
      <UserMessageSkeleton />
      <AgentMessageSkeleton lines={["85%", "70%"]} />
      <AgentMessageSkeleton lines={["60%"]} />
      <AgentMessageSkeleton lines={["75%", "55%", "40%"]} />
    </div>
  );
}

export function MessageList({ footer }: { footer?: ReactNode }) {
  const { messages, conversationId, conversation, isLoading } = useChatContext();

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
            {isLoading ? (
              <MessageListSkeleton />
            ) : messages.length === 0 && conversation?.type === "channel" ? (
              <ChannelEmptyState />
            ) : messages.length === 0 && conversation?.type === "direct" ? (
              <DirectEmptyState />
            ) : (
              messages.map((message, i) => (
                <Fragment key={message.id}>
                  {groupings[i].showDate && <DateDivider iso={message.createdAt} />}
                  <MessageRow message={message} isFirst={groupings[i].isFirst} isLast={groupings[i].isLast} />
                </Fragment>
              ))
            )}
          </div>
          {footer && <div className="bg-background sticky bottom-0 z-10 pt-2">{footer}</div>}
        </div>
      </div>
    </ReleaseAutoScrollProvider>
  );
}
