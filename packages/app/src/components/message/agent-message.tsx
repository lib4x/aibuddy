import { Fragment, memo, useMemo } from "react";
import { isReasoningUIPart, isTextUIPart } from "ai";
import { AlertCircle } from "lucide-react";

import type { MessageData, ToolComponentProps, ZapvolMessage, ZapvolMessagePart } from "@zapvol/common";

import { Message, MessageBranch, MessageBranchContent } from "@/components/ai-elements/message";
import { ChainBridge } from "@/components/ai-elements/queue";
import { findStageChainStart, useAgentMessage } from "@/hooks/use-agent-message";

import { AgentThinkingIndicator } from "./agent-thinking-indicator";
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

  return (
    <MessageBranch defaultBranch={0} key={message.id}>
      <MessageBranchContent>
        <Message from={message.role as "user" | "assistant"} key={message.id}>
          <div className="flex flex-col gap-1.5 px-1 py-1 text-sm">
            {parts.map((part: ZapvolMessagePart, i: number) => {
              const isNarrative = isTextUIPart(part) || isReasoningUIPart(part);
              const inChain = isNarrative && chainStart !== -1 && i > chainStart;
              const partNode = (
                <MessagePart
                  part={part}
                  role={message.role as "user" | "assistant"}
                  isStreaming={isActiveStream}
                  addToolOutput={addToolOutput}
                  addToolApprovalResponse={addToolApprovalResponse}
                />
              );
              return inChain ? <ChainBridge key={i}>{partNode}</ChainBridge> : <Fragment key={i}>{partNode}</Fragment>;
            })}
            {message.role === "assistant" && thinkingBetween && (
              <AgentThinkingIndicator taskId={taskId ?? null} compact className="mt-1" />
            )}
            {message.role === "assistant" && errorValue !== undefined && errorValue !== null && (
              <MessageErrorBlock error={errorValue} />
            )}
          </div>
          {message.role === "assistant" && <MessageFooter messageId={message.id} metadata={metadata} />}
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
    <Message from={message.role}>
      <div className="flex flex-col gap-1.5 px-1 py-1 text-sm">
        {message.parts.map((part: ZapvolMessagePart, index: number) => (
          <MessagePart key={`${message.id}-${index}`} part={part} role={message.role} />
        ))}
        {message.role === "assistant" && errorValue !== undefined && errorValue !== null && (
          <MessageErrorBlock error={errorValue} />
        )}
      </div>
    </Message>
  );
}

// ============================================================================
// MessageErrorBlock — 渲染 assistant metadata.error
// ============================================================================

function MessageErrorBlock({ error }: { error: unknown }) {
  const text = formatError(error);
  if (!text) return null;
  return (
    <div className="border-destructive/20 bg-destructive/10 text-destructive flex items-start gap-2 rounded-lg border px-3 py-2 text-xs">
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
      <div className="min-w-0 font-mono leading-relaxed break-words">{text}</div>
    </div>
  );
}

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
