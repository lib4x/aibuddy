import { memo, useEffect, useMemo, useRef } from "react";
import { isTextUIPart, isToolUIPart } from "ai";
import { useTranslation } from "react-i18next";

import type { AppMessage, AppMessagePart, AppToolPart, MessageData, ToolComponentProps } from "@aibuddy/common";
import { extractToolName, isHiddenPart, TOOL_NAME_REPORT_SECURITY_VIOLATION } from "@aibuddy/common";

import { Message, MessageBranch, MessageBranchContent, MessageCopyButton } from "@/components/ai-elements/message";
import {
  computeProcessStats,
  findStageChainEnd,
  findStageChainStart,
  useAgentMessage,
} from "@/hooks/use-agent-message";
import { clientToolConfigs } from "@/tools/client-tool-configs";

import { AgentThinkingIndicator } from "./agent-thinking-indicator";
import { MessageBody } from "./message-body";
import { MessageFooter } from "./message-footer";
import { MessageStatusBlock } from "./message-status-block";
import { hasLeadingSkill, SkillText } from "./skill-text";

/**
 * Custom part renderer that paints a user message's leading `/skill` tokens as
 * chips (SkillText) instead of raw slash prose — the task-stream analog of how
 * chat's MessageRow substitutes `<MentionText>` for `@mention` text. Only user
 * text parts that begin with a slash are touched; everything else falls back to
 * the default `MessagePart` rendering. Same-layer factory (no hook) so both the
 * live and legacy message views can share it.
 */
function skillTextRenderer(role: "user" | "assistant") {
  return (part: AppMessagePart) =>
    role === "user" && isTextUIPart(part) && hasLeadingSkill(part.text) ? <SkillText text={part.text} /> : null;
}

// ============================================================================
// AgentMessage — 渲染单条消息
// ============================================================================

export interface AgentMessageProps {
  /** AppMessage (from useChat) */
  message?: AppMessage;
  /** Server MessageData (from React Query, fallback) */
  legacyMessage?: MessageData;
  /** 该消息是否正在被活跃地流式传输（仅最后一条 assistant 消息在流式期间为 true） */
  isActiveStream?: boolean;
  /** 是否是对话中的最后一条消息 —— 决定 `suggest_actions` chips 是否仍是"当前决策点"（非最新则隐藏）。 */
  isLast?: boolean;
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
  isLast,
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
        isLast={isLast}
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

/**
 * 该 assistant 轮次是否仍在等待用户回应(HITL) —— 存在某个 `awaitsUser` 工具 part 停在
 * `input-available`(用户尚未作答)即为 true。HITL 暂停也会写 `completedAt`,故 MessageFooter
 * 需额外用它把反馈按到用户作答之后再显示。用 RAW parts(未折叠)判定,与 phase 判定同源。
 */
function isAwaitingUser(parts: AppMessagePart[]): boolean {
  return parts.some((part) => {
    if (!isToolUIPart(part)) return false;
    if ((part as AppToolPart & { state?: string }).state !== "input-available") return false;
    return clientToolConfigs[extractToolName(part.type)]?.awaitsUser ?? false;
  });
}

// 拼接消息里的纯文本 part —— 供 user 消息的复制动作取文（附件 / 工具 / 隐藏上下文 part 不进剪贴板）。
function collectText(parts: AppMessagePart[]): string {
  return parts
    .filter((p): p is Extract<AppMessagePart, { type: "text" }> => p.type === "text" && !isHiddenPart(p))
    .map((p) => p.text)
    .join("\n\n")
    .trim();
}

/**
 * User 消息的复制动作 —— size-7 幽灵图标,右对齐(self-end)贴在气泡下方,间距由 Message 的
 * `gap-1`(4px)决定。**鼠标移到整条 user 消息区域即显形**:用 `group-hover:opacity-100`
 * (与 assistant footer 的反馈动作同款,Message 容器带 `group`),而非按钮自身的 hover。
 * 复用 MessageCopyButton(内部即 MessageAction),不新造。无可复制文本(纯附件消息)时不渲染。
 */
function UserCopyToolbar({ parts }: { parts: AppMessagePart[] }) {
  const { t } = useTranslation("common");
  const text = collectText(parts);
  if (!text) return null;

  return (
    <MessageCopyButton
      text={text}
      tooltip={t("copy")}
      copiedTooltip={t("copied")}
      className="text-muted-foreground/60 hover:text-foreground size-7 self-end opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
    />
  );
}

// ============================================================================
// AgentMessageView — 渲染 useChat 的 UIMessage
// ============================================================================

function AgentMessageView({
  message,
  isActiveStream = false,
  thinkingBetween = false,
  isLast = true,
  taskId,
  addToolOutput,
  addToolApprovalResponse,
}: {
  message: AppMessage;
  isActiveStream?: boolean;
  thinkingBetween?: boolean;
  isLast?: boolean;
  taskId?: string | null;
  addToolOutput?: ToolComponentProps["addToolOutput"];
  addToolApprovalResponse?: ToolComponentProps["addToolApprovalResponse"];
}) {
  const parts = useAgentMessage(message, isActiveStream);
  const metadata = message.metadata as Record<string, unknown> | undefined;
  // 第一个 write_todos 之后的 text/reasoning 套 ChainBridge 补虚线，保持 stage chain 视觉连贯。
  // 不再判定 idx < last：会让流式中"紧贴当前 stage 之后的叙述"短暂没缩进，下一 stage 到达时突然跳。
  const chainStart = useMemo(() => findStageChainStart(parts), [parts]);
  // 当最后一个 write_todos 全部 done 时，给 chain 收个尾——此后的 text/tool/text 是
  // post-completion 内容（complete 工具 + 收尾感言），不再走 ChainBridge 视觉嵌套。
  // terminal（流已终止）也收尾：末阶段即便仍 in_progress，交付文本已被抬到顶层，收口让它
  // 以干净顶层答案渲染。判定须与 useAgentMessage 内的 terminal 一致——只认权威的 finishReason，
  // 不认 isActiveStream===false：后台仍在跑、客户端此刻没在收流（resume 间隙 / 断流 / 旁观）时
  // finishReason 未定，末阶段应保持 in_progress，不能被误判成终态而收口。
  const terminal = metadata?.finishReason !== undefined;
  const chainEnd = useMemo(() => findStageChainEnd(parts, terminal), [parts, terminal]);

  // Process fold — collapse this turn's process into a summary header once it's terminal.
  // `wasStreamingRef` distinguishes "just finished live" (open then auto-collapse) from
  // "loaded from history" (mount collapsed, no flash). Metrics come from the RAW parts, not
  // the merged `parts` (folded stage parts hide the real tool calls inside subparts).
  const wasStreamingRef = useRef(false);
  useEffect(() => {
    if (isActiveStream) wasStreamingRef.current = true;
  }, [isActiveStream]);
  const processStats = useMemo(() => {
    if (message.role !== "assistant") return undefined;
    const stats = computeProcessStats(message.parts as AppMessagePart[]);
    const completedAt = metadata?.completedAt;
    const createdAt = metadata?.createdAt;
    const durationMs =
      typeof completedAt === "number" && typeof createdAt === "number" ? completedAt - createdAt : undefined;
    return { ...stats, durationMs };
  }, [message.role, message.parts, metadata?.completedAt, metadata?.createdAt]);
  const autoCollapse = wasStreamingRef.current && terminal;
  // RAW parts —— 折叠后的 `parts` 会把工具卡藏进 stage subparts,HITL 判定须看原始 parts。
  const awaitingUser = useMemo(
    () => message.role === "assistant" && isAwaitingUser(message.parts as AppMessagePart[]),
    [message.role, message.parts],
  );
  const hasSecurityWarning = message.parts.some((part) => {
    if (!isToolUIPart(part) || part.state !== "output-available") return false;
    const toolName = part.type === "dynamic-tool" ? part.toolName : extractToolName(part.type);
    const output = part.output;
    return (
      toolName === TOOL_NAME_REPORT_SECURITY_VIOLATION &&
      typeof output === "object" &&
      output !== null &&
      "noticeCode" in output &&
      output.noticeCode === "SECURITY_WARNING"
    );
  });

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
              isLastMessage={isLast}
              addToolOutput={addToolOutput}
              addToolApprovalResponse={addToolApprovalResponse}
              renderPart={skillTextRenderer(message.role as "user" | "assistant")}
              terminal={terminal}
              autoCollapse={autoCollapse}
              processStats={processStats}
            />
            {message.role === "assistant" && thinkingBetween && (
              <AgentThinkingIndicator taskId={taskId ?? null} phase="thinking-between" compact className="mt-1" />
            )}
            {message.role === "assistant" && <AssistantTerminalStatus metadata={metadata} />}
          </div>
          {message.role === "assistant" && !hasSecurityWarning && (
            <MessageFooter messageId={message.id} taskId={taskId} metadata={metadata} awaitingUser={awaitingUser} />
          )}
          {message.role === "user" && <UserCopyToolbar parts={parts} />}
        </Message>
      </MessageBranchContent>
    </MessageBranch>
  );
}

// ============================================================================
// LegacyMessageView — 渲染服务端 MessageData (React Query fallback)
// ============================================================================

function LegacyMessageView({ message }: { message: MessageData }) {
  const metadata = message.metadata as Record<string, unknown> | undefined;
  return (
    <Message from={message.role as "user" | "assistant"}>
      <div className="flex flex-col gap-1.5 px-1 py-1 text-sm">
        <MessageBody
          parts={message.parts as AppMessagePart[]}
          chainStart={-1}
          role={message.role as "user" | "assistant"}
          renderPart={skillTextRenderer(message.role as "user" | "assistant")}
        />
        {message.role === "assistant" && <AssistantTerminalStatus metadata={metadata} />}
      </div>
      {message.role === "user" && <UserCopyToolbar parts={message.parts as AppMessagePart[]} />}
    </Message>
  );
}

/**
 * Terminal-state block for an assistant turn. Abort WINS over a stray error: a
 * user Stop after the stream started can leave BOTH `aborted:true` and an `error`
 * ("user_cancelled") on the metadata, but that's a cancellation, not a failure —
 * render it as `cancelled`. Only a non-aborted error renders as `error`.
 */
function AssistantTerminalStatus({ metadata }: { metadata: Record<string, unknown> | undefined }) {
  if (metadata?.aborted === true || metadata?.finishReason === "abort") {
    return <MessageStatusBlock variant="cancelled" />;
  }
  const errorValue = metadata?.error;
  if (errorValue !== undefined && errorValue !== null) {
    return <MessageStatusBlock variant="error" detail={formatError(errorValue)} />;
  }
  return null;
}

// ============================================================================
// Error formatting helper
// ============================================================================

function formatError(err: unknown): string {
  if (err == null) return "";
  if (typeof err === "string") return err;
  if (typeof err === "object") {
    // `metadata.error` holds a structured ErrorDetail object during live stream
    // (describeError) but a flat "message (cause)" string once persisted
    // (formatErrorLine). Reconstruct the same "message (cause)" one-liner from
    // the object so the live view and the after-refresh view render identically.
    const detail = err as { message?: unknown; cause?: unknown };
    if (typeof detail.message === "string" && detail.message.length > 0) {
      return typeof detail.cause === "string" && detail.cause.length > 0
        ? `${detail.message} (${detail.cause})`
        : detail.message;
    }
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}
