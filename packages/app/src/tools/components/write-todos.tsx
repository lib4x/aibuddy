import { useMemo } from "react";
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

  if (!data || (!input.todos?.length && input.statusOverride !== "done")) {
    return null;
  }

  const hasSubparts = !!input.subparts?.length;
  const isDone = input.statusOverride === "done";
  const hasCorrection = !!correction;

  return (
    <QueueSection showLine={input.hasNext} defaultOpen={!isDone}>
      <QueueSectionTrigger
        className={cn(
          "bg-transparent px-0 hover:bg-transparent focus:ring-0",
          hasSubparts ? "cursor-pointer" : "cursor-default",
          isDone && !hasSubparts ? "text-muted-foreground" : "text-foreground",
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
            ) : (
              <span className="flex size-4 items-center justify-center">
                <span className="bg-primary size-2 animate-[var(--animate-heartbeat)] rounded-full" />
              </span>
            )
          }
          label={
            <QueueItemContent className={isDone && !hasSubparts ? "text-muted-foreground" : "text-foreground"}>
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
  switch (correction.type) {
    case "restored_done":
      return "auto-restored";
    case "restored_in_progress":
      return "auto-restored, was skipped";
    case "status_rollback_blocked":
      return "rollback blocked";
  }
}
