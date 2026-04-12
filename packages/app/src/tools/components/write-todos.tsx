import { useEffect, useMemo, useState } from "react";
import type { ComponentType } from "react";
import { AlertTriangle, CheckCircle } from "lucide-react";
import z from "zod";

import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";
import {
  getDisplayTodo,
  type TodoCorrection,
  type todoItemSchema,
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

export type WriteTodosInputWithSubparts = WriteTodosInput & {
  subparts: ZapvolMessagePart[];
  statusOverride: z.infer<typeof todoItemSchema>["status"];
  hasNext?: boolean;
  isStreaming?: boolean;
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

  // Check if this todo was auto-corrected
  const correction = useMemo((): TodoCorrection | undefined => {
    if (!data?.corrections || !displayTodo) return undefined;
    return data.corrections.find((c) => c.todoId === displayTodo.id);
  }, [data?.corrections, displayTodo]);

  const isDone = input.statusOverride === "done";
  // 心跳仅在流式传输中且未完成时显示；流结束后停止动画，展示静态灰点
  const showHeartbeat = !isDone && input.isStreaming !== false;
  const isMuted = isDone || !showHeartbeat;

  const [open, setOpen] = useState(!isDone);

  // Auto-collapse when todo transitions to done
  useEffect(() => {
    if (isDone) setOpen(false);
  }, [isDone]);

  if (!data || (!input.todos?.length && !isDone)) {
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
            hasCorrection ? (
              <AlertTriangle className="text-warning size-4" />
            ) : isDone ? (
              <CheckCircle className="text-muted-foreground size-4" />
            ) : showHeartbeat ? (
              <span className="flex size-4 items-center justify-center">
                <span className="bg-primary size-2 animate-[var(--animate-heartbeat)] rounded-full" />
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
                <span className="text-warning ml-1.5 text-xs font-normal">({correctionLabel(correction)})</span>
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

function correctionLabel(correction: TodoCorrection): string {
  switch (correction.action) {
    case "restore_done":
      return "auto-restored";
    case "drop_in_progress":
      return "replaced during re-planning";
    case "block_status_rollback":
      return "rollback blocked";
    case "demote_extra_active":
      return "duplicate in-progress, demoted";
    case "drop_duplicate_id":
      return "duplicate id, dropped";
    case "promote_next_pending":
      return "auto-advanced";
  }
}
