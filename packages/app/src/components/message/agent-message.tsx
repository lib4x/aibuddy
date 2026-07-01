import { memo, useMemo } from "react";

import type { MessageData, ToolComponentProps, ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { Message, MessageBranch, MessageBranchContent } from "@/components/ai-elements/message";
import { findStageChainEnd, findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";

import { AgentThinkingIndicator } from "./agent-thinking-indicator";
import { MessageBody } from "./message-body";
import { MessageFooter } from "./message-footer";
import { MessageStatusBlock } from "./message-status-block";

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
  /** 是否处于"工具完成、等下一轮 token"的思考间隔态 —— 末尾追加 inline 思考指示 */
  thinkingBetween?: boolean;
  /** Task id —— 思考指示读取 agentStatus 用 */
  taskId?: string | null;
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
  thinkingBetween,
  taskId,
  addToolOutput,
  addToolApprovalResponse,
}: AgentMessageProps) {
  if (message) {
    return (
      <AgentMessageView
        message={message}
        isActiveStream={isActiveStream}
        thinkingBetween={thinkingBetween}
        taskId={taskId}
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
  thinkingBetween = false,
  taskId,
  addToolOutput,
  addToolApprovalResponse,
}: {
  message: ZapvolMessage;
  isActiveStream?: boolean;
  thinkingBetween?: boolean;
  taskId?: string | null;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}) {
  const parts = useAgentMessage(message, isActiveStream);
  const metadata = message.metadata as Record<string, unknown> | undefined;
  const errorValue = metadata?.error;
  // 第一个 write_todos 之后的 text/reasoning 套 ChainBridge 补虚线，保持 stage chain 视觉连贯。
  // 不再判定 idx < last：会让流式中"紧贴当前 stage 之后的叙述"短暂没缩进，下一 stage 到达时突然跳。
  const chainStart = useMemo(() => findStageChainStart(parts), [parts]);
  // 当最后一个 write_todos 全部 done 时，给 chain 收个尾——此后的 text/tool/text 是
  // post-completion 内容（complete 工具 + 收尾感言），不再走 ChainBridge 视觉嵌套。
  const chainEnd = useMemo(() => findStageChainEnd(parts), [parts]);

  return (
    <MessageBranch defaultBranch={0} key={message.id}>
      <MessageBranchContent>
        <Message from={message.role as "user" | "assistant"} key={message.id}>
          <div className="flex flex-col gap-1.5 px-1 py-1 text-sm">
            <MessageBody
              parts={parts}
              chainStart={chainStart}
              chainEnd={chainEnd}
              role={message.role as "user" | "assistant"}
              isStreaming={isActiveStream}
              addToolOutput={addToolOutput}
              addToolApprovalResponse={addToolApprovalResponse}
            />
            {message.role === "assistant" && thinkingBetween && (
              <AgentThinkingIndicator taskId={taskId ?? null} compact className="mt-1" />
            )}
            {message.role === "assistant" && errorValue !== undefined && errorValue !== null && (
              <MessageStatusBlock variant="error" detail={formatError(errorValue)} />
            )}
          </div>
          {message.role === "assistant" && (
            <MessageFooter messageId={message.id} taskId={taskId} metadata={metadata} />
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
  const errorValue = (message.metadata as Record<string, unknown> | undefined)?.error;
  return (
    <Message from={message.role as "user" | "assistant"}>
      <div className="flex flex-col gap-1.5 px-1 py-1 text-sm">
        <MessageBody parts={message.parts as ZapvolMessagePart[]} chainStart={-1} role={message.role as "user" | "assistant"} />
        {message.role === "assistant" && errorValue !== undefined && errorValue !== null && (
          <MessageStatusBlock variant="error" detail={formatError(errorValue)} />
        )}
      </div>
    </Message>
  );
}

// ============================================================================
// Error formatting helper
// ============================================================================

function formatError(err: unknown): string {
  if (err == null) return "";
  if (typeof err === "string") return err;
  if (typeof err === "object") {
    const maybeMessage = (err as { message?: unknown }).message;
    if (typeof maybeMessage === "string" && maybeMessage.length > 0) return maybeMessage;
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}
