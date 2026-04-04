import { useMemo } from "react";

import type { ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { cn } from "@/lib/utils";
import { AgentAvatar } from "@/components/agent-avatar";
import { MessagePart } from "@/components/message/message-part";
import { useAgentMessage } from "@/hooks/use-agent-message";

import { useChatContext } from "../chat-context";
import type { MessageProps } from "./message-list";

export function ContactMessage(props: MessageProps) {
  const { message, i, isLastMessageOfGroup, isFirstMessageOfGroup } = props;
  const { agentMembers } = useChatContext();
  const isLast = isLastMessageOfGroup(message, i);
  const isFirst = isFirstMessageOfGroup(message, i);
  const isStreaming = message.status === "streaming";

  const agent = agentMembers.find((m) => m.id === message.senderId) ?? agentMembers[0];

  // Convert ChatMessageItem to ZapvolMessage for useAgentMessage (WriteTodos merging)
  const zapvolMessage = useMemo<ZapvolMessage>(
    () =>
      ({
        id: message.id,
        role: "assistant",
        parts: (message.parts ?? []) as ZapvolMessagePart[],
        metadata: message.metadata ?? undefined,
      }) as ZapvolMessage,
    [message.id, message.parts, message.metadata],
  );

  const parts = useAgentMessage(zapvolMessage);

  return (
    <div
      data-contact-message
      className={cn("flex items-start justify-start gap-2.5 sm:gap-5", isLast ? "mb-4" : "mb-1.5")}
    >
      <div className="size-10 max-sm:hidden">
        {isFirst && <AgentAvatar size="lg" name={agent?.name ?? null} avatar={agent?.avatar} emoji={agent?.emoji} />}
      </div>
      <div
        className={cn(
          "bg-muted/50 text-foreground max-w-lg rounded-2xl p-3",
          isLast && !isFirst && "ltr:rounded-tl-sm rtl:rounded-tr-sm",
          isFirst && !isLast && "ltr:rounded-bl-sm rtl:rounded-br-sm",
          !isFirst && !isLast && "ltr:rounded-l-sm rtl:rounded-r-sm",
        )}
      >
        {parts.length > 0 ? (
          <div className="flex flex-col gap-1.5 text-sm">
            {parts.map((part, idx) => (
              <MessagePart key={idx} part={part} role="assistant" isStreaming={isStreaming} />
            ))}
          </div>
        ) : isStreaming ? (
          <div className="flex items-center gap-1.5">
            <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:0ms]" />
            <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:150ms]" />
            <span className="bg-muted-foreground/40 size-1.5 animate-bounce rounded-full [animation-delay:300ms]" />
          </div>
        ) : null}
      </div>
    </div>
  );
}
