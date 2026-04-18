import { memo } from "react";

import type { MessageData, ToolComponentProps, ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { Message, MessageBranch, MessageBranchContent } from "@/components/ai-elements/message";
import { ZapvolLogo } from "@/components/zapvol-logo";
import { useAgentMessage } from "@/hooks/use-agent-message";

import { MessageFooter } from "./message-footer";
import { MessagePart } from "./message-part";

// ============================================================================
// AgentMessage — 渲染单条消息
// ============================================================================

export interface AgentMessageProps {
  /** ZapvolMessage (from useChat) */
  message?: ZapvolMessage;
  /** Server MessageData (from React Query, fallback) */
  legacyMessage?: MessageData;
  /** 该消息是否正在被活跃地流式传输（仅最后一条 assistant 消息在流式期间为 true） */
  isActiveStream?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}

/**
 * Agent 消息组件
 *
 * 渲染单条消息，包括消息分支、消息内容和消息部分。
 * assistant 消息的 parts 会经过 WriteTodos 合并处理（useAgentMessage）。
 */
function AgentMessageComponent({
  message,
  legacyMessage,
  isActiveStream,
  addToolOutput,
  addToolApprovalResponse,
}: AgentMessageProps) {
  if (message) {
    return (
      <AgentMessageView
        message={message}
        isActiveStream={isActiveStream}
        addToolOutput={addToolOutput}
        addToolApprovalResponse={addToolApprovalResponse}
      />
    );
  }
  if (legacyMessage) return <LegacyMessageView message={legacyMessage} />;
  return null;
}

export const AgentMessage = memo(AgentMessageComponent);

// ============================================================================
// AgentMessageView — 渲染 useChat 的 UIMessage
// ============================================================================

function AgentMessageView({
  message,
  isActiveStream = false,
  addToolOutput,
  addToolApprovalResponse,
}: {
  message: ZapvolMessage;
  isActiveStream?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}) {
  const parts = useAgentMessage(message, isActiveStream);

  return (
    <MessageBranch defaultBranch={0} key={message.id}>
      <MessageBranchContent>
        <Message from={message.role as "user" | "assistant"} key={message.id}>
          {message.role === "assistant" && (
            <div className="text-foreground/80 mb-2 flex items-center text-sm">
              <ZapvolLogo animated={isActiveStream} className="size-5" />
            </div>
          )}
          <div className="flex flex-col gap-1.5 text-sm">
            {parts.map((part: ZapvolMessagePart, i: number) => (
              <MessagePart
                key={i}
                part={part}
                role={message.role as "user" | "assistant"}
                isStreaming={isActiveStream}
                addToolOutput={addToolOutput}
                addToolApprovalResponse={addToolApprovalResponse}
              />
            ))}
          </div>
          {message.role === "assistant" && (
            <MessageFooter messageId={message.id} metadata={message.metadata as Record<string, unknown> | undefined} />
          )}
        </Message>
      </MessageBranchContent>
    </MessageBranch>
  );
}

// ============================================================================
// LegacyMessageView — 渲染服务端 MessageData (React Query fallback)
// ============================================================================

function LegacyMessageView({ message }: { message: MessageData }) {
  return (
    <Message from={message.role}>
      {message.role === "assistant" && (
        <div className="text-foreground/80 mb-2 flex items-center text-sm">
          <ZapvolLogo className="size-5" />
        </div>
      )}
      <div className="flex flex-col gap-1.5 text-sm">
        {message.parts.map((part: ZapvolMessagePart, index: number) => (
          <MessagePart key={`${message.id}-${index}`} part={part} role={message.role} />
        ))}
      </div>
    </Message>
  );
}
