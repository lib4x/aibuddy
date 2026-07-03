import { useMemo } from "react";
import type { ComponentType } from "react";
import { AlertTriangle, CircleCheck, Square, XCircle } from "lucide-react";

import type { ToolComponentProps, ZapvolMessagePart } from "@zapvol/common";
import {
  getDisplayTodo,
  type TodoCorrection,
  type WriteTodosInput,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import { cn } from "@/lib/utils";
import { useToolActions, useToolExpandOverride } from "@/stores/tool-store";
import { Shimmer } from "@/components/ai-elements/shimmer";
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

  // 展开态按 toolCallId 派生，不用 instance-local state。
  //
  // 为什么不用 useState：合并后的 parts 数组每次 render 从头重建，长度/顺序会因 skipped
  // 占位、re-plan 静默丢弃、前导叙述空→有内容而漂移；而 message-body 以数组下标 key={i}
  // 渲染，下标漂移时 React 会把某个槽位的 component 实例复用给“另一个逻辑 todo”，instance
  // 本地的 open 就被错配过去（active 的后续 stage 继承到已折叠实例 → 打不开）。第一个 stage
  // 位置稳定不受影响，后续 stage 在易变区之后才暴露——这就是“第一个没问题第二个出问题”。
  //
  // 改成「override ?? !isTerminal」后：active 自动展开、终态自动折叠，且无 instance 状态
  // 可被错配；用户手动切换写进按 toolCallId 键的 override，下标怎么漂都跟对。
  const expandOverride = useToolExpandOverride(part.toolCallId);
  const { toggleExpand } = useToolActions();
  const open = expandOverride ?? !isTerminal;

  // 乐观渲染：不等 output（server 合并结果）。input.todos 一旦有内容就渲染，output 到达后
  // 由 useAgentMessage 的 authoritativeTodos（output ?? input）自动 reconcile。data 仅用于
  // corrections 徽章，是增强信息，缺失不阻塞渲染。终态安全性由 statusOverride 不变式保证
  // （见 use-agent-message.ts buildMergedPart）：流式期间恒为 in_progress，不会抢画错误终态。
  if (!input.todos?.length && !isTerminal) {
    return null;
  }

  const hasSubparts = !!input.subparts?.length;
  const hasCorrection = !!correction;

  return (
    <QueueSection
      showLine={input.hasNext}
      open={open}
      onOpenChange={(next) => toggleExpand(part.toolCallId, next)}
    >
      <QueueSectionTrigger
        className={cn(
          // py-0.5(而非 base 的 py-2)——让相邻 todo 的行距对齐 T1 工具旁白行的节奏:
          // 单行 py + 父容器 gap-1.5 ≈ 10px,而不是 py-2 带来的 ~22px「两个不相干工具」感。
          // font-normal 覆盖 QueueSectionTrigger 基类的 font-medium —— 字重也对齐 T1 旁白行
          //(常规字重),待办的「是个待办」语义由行首状态图标表达,不靠字重喊。
          "bg-transparent px-0 py-0.5 font-normal hover:bg-transparent focus:ring-0",
          hasSubparts ? "cursor-pointer" : "cursor-default",
          isMuted && !hasSubparts ? "text-muted-foreground" : "text-foreground",
        )}
        disabled={!hasSubparts}
      >
        <QueueSectionLabel
          hideArrow={!hasSubparts}
          icon={
            isDropped ? (
              <AlertTriangle className="text-warning size-3.5" />
            ) : isError ? (
              <XCircle className="text-destructive size-3.5" />
            ) : isAborted ? (
              <Square className="text-muted-foreground size-3.5" />
            ) : isDone ? (
              // 无显式颜色 —— 继承 trigger 的字色(见下方 isMuted 逻辑),让完成态的
              // 勾选图标与其标题文字同色:有 subparts 时同为 foreground,否则同为 muted。
              <CircleCheck className="size-3.5" />
            ) : hasCorrection ? (
              <AlertTriangle className="text-warning size-3.5" />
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
              {/* 内容优先于一切。流式早期 input 半解析、content 尚未到达时，displayTodo?.content
                  为空：非终态显示「规划中…」shimmer（与 reasoning/工具流式同语域），绝不回落到
                  「所有待办已完成」——那是终态语义，流式期误报会让用户以为任务已结束。 */}
              {displayTodo?.content ? (
                displayTodo.content
              ) : isTerminal ? (
                "所有待办已完成"
              ) : (
                <Shimmer as="span" className="text-muted-foreground">
                  规划中…
                </Shimmer>
              )}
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
