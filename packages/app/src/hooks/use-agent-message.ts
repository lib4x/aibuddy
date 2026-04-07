import { useRef } from "react";
import { getToolName, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";

import type { ZapvolMessage, ZapvolMessagePart, ZapvolToolPart } from "@zapvol/common";
import { TOOL_NAME_WRITE_TODOS } from "@zapvol/common/ai/constants";
import {
  getDisplayTodo,
  type TodoItem,
  type WriteTodosInput,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import type { WriteTodosInputWithSubparts } from "@/tools/components/write-todos";

// ─────────────────────────────────────────────
// 类型辅助
// ─────────────────────────────────────────────

/** 带有可选 state 字段的 tool part（AI SDK 的流式状态） */
type ToolPartWithState = ZapvolToolPart & { state?: string };

function isStreamingPart(part: ZapvolToolPart): boolean {
  return (part as ToolPartWithState).state === "input-streaming";
}

function isWriteTodosPart(part: ZapvolMessagePart): part is ZapvolToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_WRITE_TODOS;
}

/** Extract authoritative todos: prefer output.todos (server-merged) over input.todos (model raw) */
function getTodos(part: ZapvolToolPart): TodoItem[] | undefined {
  return (part.output as WriteTodosOutput | undefined)?.todos ?? (part.input as WriteTodosInput | undefined)?.todos;
}

function computeAllDone(part: ZapvolToolPart): boolean {
  return getTodos(part)?.every((t) => t.status === "done") ?? false;
}

// ─────────────────────────────────────────────
// WriteTodos 合并逻辑
// ─────────────────────────────────────────────

/**
 * 将 currentGroup + subparts 构建为合并后的 ZapvolToolPart。
 */
function buildMergedPart(
  group: ZapvolToolPart,
  subparts: readonly ZapvolMessagePart[],
  hasNextGroup: boolean,
  allDone: boolean,
): ZapvolToolPart {
  const input = (group.input ?? {}) as WriteTodosInput;
  const authoritativeTodos = getTodos(group);
  const statusOverride: "done" | "in_progress" = hasNextGroup || allDone ? "done" : "in_progress";

  return {
    ...group,
    input: {
      ...input,
      // Use server-merged todos as authoritative source for display
      ...(authoritativeTodos && { todos: authoritativeTodos }),
      subparts,
      hasNext: hasNextGroup,
      statusOverride,
    } as WriteTodosInputWithSubparts,
  };
}

// ─────────────────────────────────────────────
// 引用稳定化
// ─────────────────────────────────────────────

function stabilizeToolPart(item: ZapvolToolPart, prev: ZapvolToolPart): ZapvolToolPart {
  if (item.toolCallId !== prev.toolCallId) return item;

  const itemInput = item.input as WriteTodosInputWithSubparts | undefined;
  const prevInput = prev.input as WriteTodosInputWithSubparts | undefined;

  const isMergedItem = itemInput?.subparts !== undefined;

  if (!isMergedItem) {
    const sameState = (item as ToolPartWithState).state === (prev as ToolPartWithState).state;
    return sameState && item.input === prev.input ? prev : item;
  }

  if (itemInput?.statusOverride !== prevInput?.statusOverride) return item;
  if (itemInput?.todos !== prevInput?.todos) return item;

  const itemSubs = itemInput?.subparts ?? [];
  const prevSubs = prevInput?.subparts ?? [];
  if (itemSubs.length !== prevSubs.length) return item;
  for (let j = 0; j < itemSubs.length; j++) {
    if (itemSubs[j] !== prevSubs[j]) return item;
  }

  return prev;
}

function stabilizeRefs(result: ZapvolMessagePart[], prevResult: ZapvolMessagePart[]): ZapvolMessagePart[] {
  const sharedLen = Math.min(result.length, prevResult.length);
  const lengthChanged = result.length !== prevResult.length;
  const stable: ZapvolMessagePart[] = lengthChanged ? [...result] : new Array(result.length);
  let changed = lengthChanged;

  for (let i = 0; i < sharedLen; i++) {
    const item = result[i];
    const prev = prevResult[i];

    let stabilized: ZapvolMessagePart;

    if (item === prev) {
      stabilized = prev;
    } else if (item.type !== prev.type) {
      stabilized = item;
    } else if (isToolUIPart(item)) {
      stabilized = stabilizeToolPart(item as ZapvolToolPart, prev as ZapvolToolPart);
    } else if (item.type === "text" || item.type === "reasoning") {
      stabilized = (item as { text: string }).text === (prev as { text: string }).text ? prev : item;
    } else {
      stabilized = item;
    }

    stable[i] = stabilized;
    if (!changed && stabilized !== prev) changed = true;
  }

  return changed ? stable : prevResult;
}

// ─────────────────────────────────────────────
// 核心合并逻辑
// ─────────────────────────────────────────────

function computeMergedParts(parts: ZapvolMessagePart[]): ZapvolMessagePart[] {
  const result: ZapvolMessagePart[] = [];
  let currentGroup: ZapvolToolPart | null = null;
  let currentAllDone = false;
  let subparts: ZapvolMessagePart[] = [];

  const setCurrentGroup = (part: ZapvolToolPart): void => {
    currentGroup = part;
    currentAllDone = computeAllDone(part);
  };

  const flushGroup = (hasNextGroup: boolean): void => {
    if (!currentGroup) return;
    result.push(buildMergedPart(currentGroup, subparts, hasNextGroup, currentAllDone));
    currentGroup = null;
    currentAllDone = false;
    subparts = [];
  };

  for (const part of parts) {
    if (!isWriteTodosPart(part)) {
      if (!currentGroup) {
        result.push(part);
        continue;
      }

      if (currentAllDone) {
        flushGroup(false);
        result.push(part);
      } else {
        if (isTextUIPart(part) || isToolUIPart(part) || isFileUIPart(part) || isReasoningUIPart(part)) {
          subparts.push(part);
        }
      }
      continue;
    }

    // write_todos part
    const toolPart = part as ZapvolToolPart;

    if (isStreamingPart(toolPart)) {
      const group = currentGroup as ToolPartWithState | null;
      if (group && toolPart.toolCallId === group.toolCallId) {
        setCurrentGroup(toolPart);
      }
      continue;
    }

    const group = currentGroup as ZapvolToolPart | null;
    if (group) {
      const isSameDisplayTodo =
        subparts.length === 0 && getDisplayTodo(getTodos(group))?.id === getDisplayTodo(getTodos(toolPart))?.id;

      if (isSameDisplayTodo) {
        setCurrentGroup(toolPart);
      } else {
        flushGroup(true);

        // 检测被跳过的 todo
        const prevTodos = getTodos(group);
        const nextTodos = getTodos(toolPart);

        if (prevTodos && nextTodos) {
          const prevDisplayId = getDisplayTodo(prevTodos)?.id;
          const nextDisplayId = getDisplayTodo(nextTodos)?.id;
          if (prevDisplayId !== nextDisplayId) {
            const prevStatusById = new Map(prevTodos.map((t) => [t.id, t.status]));
            for (const todo of nextTodos) {
              if (todo.status !== "done") continue;
              if (todo.id === prevDisplayId || todo.id === nextDisplayId) continue;
              const prevStatus = prevStatusById.get(todo.id);

              if (prevStatus !== undefined && prevStatus !== "done") {
                result.push(
                  buildMergedPart(
                    {
                      ...toolPart,
                      toolCallId: `${toolPart.toolCallId}_skip_${todo.id}`,
                      input: { todos: [{ ...todo }] },
                    } as ZapvolToolPart,
                    [],
                    true,
                    true,
                  ),
                );
              }
            }
          }
        }

        setCurrentGroup(toolPart);
      }
    } else {
      setCurrentGroup(toolPart);
    }
  }

  flushGroup(false);
  return result;
}

// ─────────────────────────────────────────────
// Hook
// ─────────────────────────────────────────────

interface PartsMemo {
  sourceParts: ZapvolMessagePart[];
  processedParts: ZapvolMessagePart[];
  everHadWriteTodos: boolean;
}

/**
 * 对单条消息的 parts 执行 WriteTodos 合并与引用稳定化处理。
 *
 * 性能策略：
 * - parts 引用未变 → 直接复用缓存，O(1)
 * - 从未出现过 write_todos → 跳过处理，直接透传
 * - 其他情况 → 执行完整合并 + 引用稳定化
 */
export function useAgentMessage(message: ZapvolMessage): ZapvolMessagePart[] {
  const memoRef = useRef<PartsMemo>({
    sourceParts: [],
    processedParts: [],
    everHadWriteTodos: false,
  });

  const memo = memoRef.current;
  const parts = message.parts as ZapvolMessagePart[];

  if (parts === memo.sourceParts) {
    return memo.processedParts;
  }

  const everHadWriteTodos = memo.everHadWriteTodos || parts.some(isWriteTodosPart);

  if (!everHadWriteTodos) {
    memoRef.current = {
      sourceParts: parts,
      processedParts: parts,
      everHadWriteTodos: false,
    };
    return parts;
  }

  const merged = computeMergedParts(parts);
  const processed = stabilizeRefs(merged, memo.processedParts);

  memoRef.current = {
    sourceParts: parts,
    processedParts: processed,
    everHadWriteTodos: true,
  };

  return processed;
}
