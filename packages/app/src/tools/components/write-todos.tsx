import { useEffect, useMemo, useState } from "react";
import type { ComponentType } from "react";
import { AlertTriangle, CheckCircle, Square, XCircle } from "lucide-react";

import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";
import {
  getDisplayTodo,
  type TodoCorrection,
  type WriteTodosInput,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import { cn } from "@/lib/utils";
import {
  QueueItemContent,
  QueueSection,
  QueueSectionContent,
  QueueSectionLabel,
  QueueSectionTrigger,
} from "@/components/ai-elements/queue";

/**
 * 合并 part 的扩展状态：
 * - done / in_progress：来自 todo 自身的正常状态机
 * - dropped：模型 re-plan 时把 in_progress 项从列表中移除（server drop_in_progress）
 * - aborted / error：依据 message.metadata.finishReason 兜底（流终止时把残留的 in_progress 收尾）
 */
export type WriteTodosStatusOverride = "done" | "in_progress" | "dropped" | "aborted" | "error";

export type WriteTodosInputWithSubparts = WriteTodosInput & {
  subparts: ZapvolMessagePart[];
  statusOverride: WriteTodosStatusOverride;
  hasNext?: boolean;
  isStreaming?: boolean;
  /** 当 statusOverride='dropped' 时，server 在下一次 write_todos 调用里记录的解释信息 */
  droppedCorrection?: TodoCorrection;
};

/** 消息部分渲染器组件接口 */
export type MessagePartRenderer = ComponentType<{ part: ZapvolMessagePart; isStreaming?: boolean }>;

export const WriteTodosComponent = (
  props: ToolComponentProps<WriteTodosOutput> & { renderMessagePart?: MessagePartRenderer },
) => {
  const { part, renderMessagePart: MessagePart } = props;

  const input = part.input as WriteTodosInputWithSubparts;
  const data = part.output as WriteTodosOutput | undefined;

  // Use server-merged todos (authoritative) — already set by useAgentMessage via buildMergedPart
  const displayTodo = useMemo(() => getDisplayTodo(input.todos), [input.todos]);

  // Correction lookup优先级:
  // 1. droppedCorrection — 由 useAgentMessage 从下一次 write_todos 的 corrections 中提前取出
  // 2. data.corrections — 当前调用自身产生的其他 correction（restore_done / block_status_rollback 等）
  const correction = useMemo((): TodoCorrection | undefined => {
    if (input.droppedCorrection) return input.droppedCorrection;
    if (!data?.corrections || !displayTodo) return undefined;
    return data.corrections.find((c) => c.todoId === displayTodo.id);
  }, [input.droppedCorrection, data?.corrections, displayTodo]);

  const status = input.statusOverride;
  const isDone = status === "done";
  const isDropped = status === "dropped";
  const isAborted = status === "aborted";
  const isError = status === "error";
  const isTerminal = isDone || isDropped || isAborted || isError;

  // 心跳仅在流式传输中且未到终态时显示；终态或流结束后停止动画，展示静态灰点
  const showHeartbeat = !isTerminal && input.isStreaming !== false;
  const isMuted = isTerminal || !showHeartbeat;

  const [open, setOpen] = useState(!isTerminal);

  // Auto-collapse when todo enters any terminal state
  useEffect(() => {
    if (isTerminal) setOpen(false);
  }, [isTerminal]);

  if (!data || (!input.todos?.length && !isTerminal)) {
    return null;
  }

  const hasSubparts = !!input.subparts?.length;
  const hasCorrection = !!correction;

  return (
    <QueueSection showLine={input.hasNext} open={open} onOpenChange={setOpen}>
      <QueueSectionTrigger
        className={cn(
          "bg-transparent px-0 hover:bg-transparent focus:ring-0",
          hasSubparts ? "cursor-pointer" : "cursor-default",
          isMuted && !hasSubparts ? "text-muted-foreground" : "text-foreground",
        )}
        disabled={!hasSubparts}
      >
        <QueueSectionLabel
          hideArrow={!hasSubparts}
          icon={
            isDropped ? (
              <AlertTriangle className="text-warning size-4" />
            ) : isError ? (
              <XCircle className="text-destructive size-4" />
            ) : isAborted ? (
              <Square className="text-muted-foreground size-4" />
            ) : isDone ? (
              <CheckCircle className="text-muted-foreground size-4" />
            ) : hasCorrection ? (
              <AlertTriangle className="text-warning size-4" />
            ) : showHeartbeat ? (
              <span className="flex size-4 items-center justify-center">
                <span className="bg-muted-foreground size-2 animate-[var(--animate-heartbeat)] rounded-full" />
              </span>
            ) : (
              <span className="flex size-4 items-center justify-center">
                <span className="bg-muted-foreground size-2 rounded-full" />
              </span>
            )
          }
          label={
            <QueueItemContent className={isMuted && !hasSubparts ? "text-muted-foreground" : "text-foreground"}>
              {displayTodo?.content || "所有待办已完成"}
              {hasCorrection && (
                <span
                  className={cn(
                    "ml-1.5 text-xs font-normal",
                    isError ? "text-destructive" : isAborted ? "text-muted-foreground" : "text-warning",
                  )}
                >
                  ({correctionLabel(correction, status)})
                </span>
              )}
            </QueueItemContent>
          }
        />
      </QueueSectionTrigger>

      <QueueSectionContent className={cn("!pl-0", input.isStreaming === false && "!animate-none")}>
        {MessagePart && input.subparts?.length > 0 && (
          <div className="space-y-1.5 pb-1">
            {input.subparts.map((part, i) => (
              <MessagePart key={i} part={part} isStreaming={input.isStreaming} />
            ))}
          </div>
        )}
      </QueueSectionContent>
    </QueueSection>
  );
};

function correctionLabel(correction: TodoCorrection, status: WriteTodosStatusOverride): string {
  // finishReason 兜底态优先于 server correction action 的字面含义
  if (status === "aborted") return "aborted";
  if (status === "error") return "ended with error";
  switch (correction.action) {
    case "restore_done":
      return "auto-restored";
    case "drop_in_progress":
      return "replaced during re-planning";
    case "block_status_rollback":
      return "rollback blocked";
    case "block_content_change":
      return "content change blocked";
    case "demote_extra_active":
      return "duplicate in-progress, demoted";
    case "drop_duplicate_id":
      return "duplicate id, dropped";
    case "promote_next_pending":
      return "auto-advanced";
  }
}
