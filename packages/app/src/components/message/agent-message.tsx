import { memo } from "react";
import { Zap } from "lucide-react";

import type { MessageData, ToolComponentProps, ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { Message, MessageBranch, MessageBranchContent } from "@/components/ai-elements/message";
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
  /** 是否是最后一条消息且正在流式传输 */
  isStreaming?: boolean;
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
  isStreaming,
  addToolOutput,
  addToolApprovalResponse,
}: AgentMessageProps) {
  if (message) {
    return (
      <AgentMessageView
        message={message}
        isStreaming={isStreaming}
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
  isStreaming = false,
  addToolOutput,
  addToolApprovalResponse,
}: {
  message: ZapvolMessage;
  isStreaming?: boolean;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}) {
  const parts = useAgentMessage(message);

  return (
    <MessageBranch defaultBranch={0} key={message.id}>
      <MessageBranchContent>
        <Message from={message.role as "user" | "assistant"} key={message.id}>
          {message.role === "assistant" && (
            <div className="text-foreground/80 mb-2 flex items-center text-sm">
              <Zap className="text-primary size-5" />
            </div>
          )}
          <div className="flex flex-col gap-1.5 text-sm">
            {parts.map((part: ZapvolMessagePart, i: number) => (
              <MessagePart
                key={i}
                part={part}
                role={message.role as "user" | "assistant"}
                isStreaming={isStreaming}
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
          <Zap className="text-primary size-5" />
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
