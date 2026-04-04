import { useEffect, useRef } from "react";
import { useDebounce } from "ahooks";
import type { ChatStatus } from "ai";
import { ArrowDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useStickToBottom } from "use-stick-to-bottom";

import type { MessageData, ToolComponentProps, ZapvolMessage } from "@zapvol/common";

import { ConversationEmptyState } from "@/components/ai-elements/conversation";
import { Button } from "@/components/ui/button";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";

import { AgentMessage } from "./agent-message";

export interface AgentConversationProps {
  /** Live messages from useChat */
  messages?: ZapvolMessage[];
  /** Historic messages from React Query (fallback) */
  legacyMessages?: MessageData[];
  /** Chat status from useChat */
  status?: ChatStatus;
  isLoading?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * Agent 对话组件
 *
 * 对齐 myna：使用 useStickToBottom hook 手动绑定 ScrollAreaShadow 的 viewport，
 * 而非 StickToBottom 包装组件（它和自定义 ScrollArea 冲突）。
 */
export function AgentConversation({
  messages,
  legacyMessages,
  status,
  isLoading,
  addToolOutput,
  addToolApprovalResponse,
}: AgentConversationProps) {
  const { t } = useTranslation("task");
  const scrollAreaRootRef = useRef<HTMLDivElement>(null);
  const { scrollRef, contentRef, scrollToBottom, isAtBottom } = useStickToBottom({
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
  const isStreaming = status === "streaming" || status === "submitted";

  const hasMessages = messages && messages.length > 0;
  const hasLegacyMessages = legacyMessages && legacyMessages.length > 0;

  if (!isLoading && !hasMessages && !hasLegacyMessages) {
    return <ConversationEmptyState title={t("noMessages")} />;
  }

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <ScrollAreaShadow ref={scrollAreaRootRef} className="flex-1" scrollBarSize={0}>
        <div ref={contentRef} className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-6 py-4 pb-8">
          {hasMessages
            ? messages.map((msg, index) => {
                const isLast = index === messages.length - 1;
                const isLastAssistant = isLast && msg.role === "assistant";
                return (
                  <AgentMessage
                    key={msg.id}
                    message={msg}
                    isStreaming={isStreaming && isLastAssistant}
                    addToolOutput={addToolOutput}
                    addToolApprovalResponse={addToolApprovalResponse}
                  />
                );
              })
            : legacyMessages?.map((msg) => <AgentMessage key={msg.id} legacyMessage={msg} />)}
        </div>
      </ScrollAreaShadow>

      {debouncedShowScrollButton && (
        <Button
          className="absolute right-4 bottom-4 z-20 size-8 rounded-full shadow-lg"
          onClick={() => scrollToBottom()}
          size="icon"
          type="button"
          variant="outline"
        >
          <ArrowDown className="size-4" />
        </Button>
      )}
    </div>
  );
}
