import { useEffect, useRef } from "react";
import { useDebounce } from "ahooks";
import type { ChatAddToolOutputFunction, ChatStatus } from "ai";
import { ArrowDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useStickToBottom } from "use-stick-to-bottom";

import type { AppMessage, AppUIMessage, MessageData, ToolComponentProps } from "@aibuddy/common";

import { ConversationEmptyState } from "@/components/ai-elements/conversation";
import { ReleaseAutoScrollProvider } from "@/components/message/auto-scroll-control";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { isVisiblePart, type TaskActivityPhase } from "@/pages/task/hooks/use-task-activity-phase";

import { AgentMessage } from "./agent-message";
import { AgentThinkingIndicator } from "./agent-thinking-indicator";

export interface AgentConversationProps {
  /** Live messages from useChat */
  messages?: AppMessage[];
  /** Historic messages from React Query (fallback) */
  legacyMessages?: MessageData[];
  /** Chat status from useChat */
  status?: ChatStatus;
  isLoading?: boolean;
  addToolOutput?: ChatAddToolOutputFunction<AppUIMessage>;
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
  /** Current activity phase — drives in-conversation thinking indicators */
  activityPhase?: TaskActivityPhase;
  /** Task id — required for reading agentStatus when rendering indicators */
  taskId?: string | null;
}

/**
 * Agent 对话组件
 *
 * 使用 useStickToBottom hook 手动绑定 ScrollAreaShadow 的 viewport，
 */
export function AgentConversation({
  messages,
  legacyMessages,
  status,
  isLoading,
  addToolOutput,
  addToolApprovalResponse,
  activityPhase,
  taskId,
}: AgentConversationProps) {
  const { t } = useTranslation("task");
  const scrollAreaRootRef = useRef<HTMLDivElement>(null);
  const { scrollRef, contentRef, scrollToBottom, isAtBottom, stopScroll } = useStickToBottom({
    initial: "smooth",
    resize: "smooth",
  });

  // 将 scrollRef 绑定到 ScrollAreaShadow 内部的 viewport
  useEffect(() => {
    const viewport = scrollAreaRootRef.current?.querySelector(
      '[data-slot="scroll-area-viewport"]',
    ) as HTMLElement | null;

    scrollRef(viewport);

    return () => {
      scrollRef(null);
    };
  }, [scrollRef]);

  // 流式开始时自动滚到底部
  useEffect(() => {
    if (status === "streaming" || status === "submitted") {
      scrollToBottom();
    }
  }, [scrollToBottom, status]);

  const debouncedShowScrollButton = useDebounce(!isAtBottom, { wait: 200 });
  const isChatStreaming = status === "streaming" || status === "submitted";

  const hasMessages = messages && messages.length > 0;
  const hasLegacyMessages = legacyMessages && legacyMessages.length > 0;

  if (!isLoading && !hasMessages && !hasLegacyMessages) {
    return <ConversationEmptyState title={t("noMessages")} />;
  }

  return (
    <ReleaseAutoScrollProvider value={stopScroll}>
      <div className="relative flex min-h-0 flex-1 flex-col">
        <ScrollAreaShadow ref={scrollAreaRootRef} className="flex-1" scrollBarSize={0}>
          <div className="px-6 py-4 pb-8">
            {/* gap-2 between message blocks. The hidden footers (user copy /
                assistant feedback) reserve their row height below each message,
                which already carries most of the turn separation — so the inter-
                block gap itself stays tight. */}
            <div ref={contentRef} className="font-prose mx-auto flex w-full max-w-3xl flex-col gap-2">
              {hasMessages
                ? messages.map((msg, index) => {
                    const isLast = index === messages.length - 1;
                    const isActiveStream = isChatStreaming && isLast && msg.role === "assistant";
                    // Skip assistant bubbles with no visible content. Two cases:
                    //  - Active stream: AI SDK calls `write()` on its "start" event,
                    //    materializing an empty `parts: []` assistant message before any
                    //    text/tool/reasoning arrives. Rendering it would push the outer
                    //    thinking indicator down by the bubble's padding the moment
                    //    "start" fires; this gate keeps the indicator's slot through setup.
                    //  - Settled: an early abort (Stop before any output) leaves a
                    //    permanent empty shell in useChat state — the server no longer
                    //    persists it, but the live session still holds it. Don't paint an
                    //    empty bubble once streaming ends.
                    if (msg.role === "assistant" && !msg.parts?.some(isVisiblePart)) return null;
                    const thinkingBetween = activityPhase === "thinking-between" && isLast && msg.role === "assistant";
                    return (
                      <AgentMessage
                        key={msg.id}
                        message={msg}
                        isActiveStream={isActiveStream}
                        thinkingBetween={thinkingBetween}
                        isLast={isLast}
                        taskId={taskId ?? null}
                        addToolOutput={addToolOutput}
                        addToolApprovalResponse={addToolApprovalResponse}
                      />
                    );
                  })
                : legacyMessages?.map((msg) => <AgentMessage key={msg.id} legacyMessage={msg} />)}
              {activityPhase === "thinking-pre" && (
                <AgentThinkingIndicator taskId={taskId ?? null} phase={activityPhase} className="px-1" />
              )}
            </div>
          </div>
        </ScrollAreaShadow>

        {debouncedShowScrollButton && (
          <Button
            className="absolute right-4 bottom-4 z-20 size-8 rounded-full shadow-lg"
            onClick={() => scrollToBottom()}
            size="sm"
            type="button"
            variant="outline"
          >
            <ArrowDown className="size-4" />
          </Button>
        )}
      </div>
    </ReleaseAutoScrollProvider>
  );
}
