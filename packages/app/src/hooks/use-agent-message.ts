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

/**
 * 获取权威的任务项列表。
 * 优先使用 output.todos（经过服务端合并校正），回退到 input.todos（模型原始输出）。
 */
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
 * 将当前 group（一个 write_todos part）与其收集的 subparts 构建为最终展示用的合并 part。
 *
 * @param group         当前 write_todos tool part（可能已被同 displayTodo 的后续调用更新）
 * @param subparts      该 group 期间产生的非 write_todos 内容（文本、工具调用等）
 * @param hasNextGroup  后续是否还有其他 group（用于决定 statusOverride 和虚线连接）
 * @param allDone       该 group 的任务项是否已全部完成
 * @param isStreaming   消息是否仍在流式传输中（用于控制心跳动画）
 */
function buildMergedPart(
  group: ZapvolToolPart,
  subparts: readonly ZapvolMessagePart[],
  hasNextGroup: boolean,
  allDone: boolean,
  isStreaming?: boolean,
): ZapvolToolPart {
  const input = (group.input ?? {}) as WriteTodosInput;
  const authoritativeTodos = getTodos(group);
  // 有后续 group 或全部完成 → 标记为 done；否则为当前活跃项
  const statusOverride: "done" | "in_progress" = hasNextGroup || allDone ? "done" : "in_progress";

  return {
    ...group,
    input: {
      ...input,
      ...(authoritativeTodos && { todos: authoritativeTodos }),
      subparts,
      hasNext: hasNextGroup,
      statusOverride,
      isStreaming,
    } as WriteTodosInputWithSubparts,
  };
}

// ─────────────────────────────────────────────
// 引用稳定化
// ─────────────────────────────────────────────

/**
 * 对比新旧 tool part，内容未变则复用旧引用，避免不必要的 React 重渲染。
 * 对合并后的 write_todos part，需逐一比较 subparts 数组内容。
 */
function stabilizeToolPart(item: ZapvolToolPart, prev: ZapvolToolPart): ZapvolToolPart {
  if (item.toolCallId !== prev.toolCallId) return item;

  const itemInput = item.input as WriteTodosInputWithSubparts | undefined;
  const prevInput = prev.input as WriteTodosInputWithSubparts | undefined;

  // 非合并 part（普通 tool part）：比较 state + input 引用即可
  const isMergedItem = itemInput?.subparts !== undefined;

  if (!isMergedItem) {
    const sameState = (item as ToolPartWithState).state === (prev as ToolPartWithState).state;
    return sameState && item.input === prev.input ? prev : item;
  }

  // 合并 part：比较关键字段
  if (itemInput?.statusOverride !== prevInput?.statusOverride) return item;
  if (itemInput?.isStreaming !== prevInput?.isStreaming) return item;
  if (itemInput?.todos !== prevInput?.todos) return item;

  const itemSubs = itemInput?.subparts ?? [];
  const prevSubs = prevInput?.subparts ?? [];
  if (itemSubs.length !== prevSubs.length) return item;
  for (let j = 0; j < itemSubs.length; j++) {
    if (itemSubs[j] !== prevSubs[j]) return item;
  }

  return prev;
}

/**
 * 逐项对比新旧 parts 数组，内容未变的项复用旧引用。
 * 若整体无变化则直接返回旧数组引用，保证 React 的浅比较高效命中。
 */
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

/**
 * 将消息的扁平 parts 数组转换为按任务项分组的结构。
 *
 * 核心思路：
 * - 模型每次调用 write_todos 时传入完整的任务项列表，通过 getDisplayTodo 确定「当前活跃任务项」
 * - 活跃任务项相同的连续 write_todos 调用归入同一 group，期间的其他 part 作为 subparts 收集
 * - 活跃任务项变化时，前一个 group 被 flush 为合并 part，开始新 group
 * - 模型可能跳过某些任务项（pending→done 无 in_progress），需要为被跳过的项插入空的占位条目
 *
 * 产出的结构供 WriteTodosComponent 渲染为带虚线连接的任务项列表。
 */
function computeMergedParts(parts: ZapvolMessagePart[], isStreaming?: boolean): ZapvolMessagePart[] {
  const result: ZapvolMessagePart[] = [];
  let currentGroup: ZapvolToolPart | null = null;
  let currentAllDone = false;
  let subparts: ZapvolMessagePart[] = [];

  const setCurrentGroup = (part: ZapvolToolPart): void => {
    currentGroup = part;
    currentAllDone = computeAllDone(part);
  };

  /** 将当前 group 构建为合并 part 并推入 result，重置状态 */
  const flushGroup = (hasNextGroup: boolean): void => {
    if (!currentGroup) return;
    result.push(buildMergedPart(currentGroup, subparts, hasNextGroup, currentAllDone, isStreaming));
    currentGroup = null;
    currentAllDone = false;
    subparts = [];
  };

  for (const part of parts) {
    // ── 非 write_todos part ──
    if (!isWriteTodosPart(part)) {
      if (!currentGroup) {
        result.push(part);
        continue;
      }

      // 当前 group 所有任务项已完成 → flush 后将该 part 作为独立项输出
      if (currentAllDone) {
        flushGroup(false);
        result.push(part);
      } else {
        // 否则作为当前活跃任务项的 subpart 收集（step-start 等无关类型会被过滤掉）
        if (isTextUIPart(part) || isToolUIPart(part) || isFileUIPart(part) || isReasoningUIPart(part)) {
          subparts.push(part);
        }
      }
      continue;
    }

    // ── write_todos part ──
    const toolPart = part as ZapvolToolPart;

    // 流式中：input 尚未完整，仅更新当前 group（不触发 displayTodo 比较）
    if (isStreamingPart(toolPart)) {
      const group = currentGroup as ToolPartWithState | null;
      if (group && toolPart.toolCallId === group.toolCallId) {
        setCurrentGroup(toolPart);
      }
      continue;
    }

    const group = currentGroup as ZapvolToolPart | null;
    if (group) {
      const isSameDisplayTodo = getDisplayTodo(getTodos(group))?.id === getDisplayTodo(getTodos(toolPart))?.id;

      if (isSameDisplayTodo) {
        // 同一活跃任务项 → 更新 group（保留已收集的 subparts）
        setCurrentGroup(toolPart);
      } else {
        // 活跃任务项变化 → flush 前一个 group
        flushGroup(true);

        // ── 检测被跳过的任务项 ──
        // 模型可能在两次 write_todos 之间把某些任务项从 pending 直接标为 done，
        // 没有经历 in_progress 阶段。为这些项插入无 subparts 的占位条目，
        // 确保 UI 上每个完成的任务项都有对应的展示项。
        const prevTodos = getTodos(group);
        const nextTodos = getTodos(toolPart);

        if (prevTodos && nextTodos) {
          const prevDisplayId = getDisplayTodo(prevTodos)?.id;
          const nextDisplayId = getDisplayTodo(nextTodos)?.id;
          if (prevDisplayId !== nextDisplayId) {
            const prevStatusById = new Map(prevTodos.map((t) => [t.id, t.status]));
            for (const todo of nextTodos) {
              if (todo.status !== "done") continue;
              // 排除前后两个活跃任务项自身（它们已有对应的 group）
              if (todo.id === prevDisplayId || todo.id === nextDisplayId) continue;
              const prevStatus = prevStatusById.get(todo.id);

              // 之前不是 done，现在是 done → 被跳过了
              if (prevStatus !== undefined && prevStatus !== "done") {
                const skippedTodos = [{ ...todo }];
                result.push(
                  buildMergedPart(
                    {
                      ...toolPart,
                      toolCallId: `${toolPart.toolCallId}_skip_${todo.id}`,
                      input: { todos: skippedTodos },
                      // 只保留 todos，不继承原 output 的 corrections 等无关字段
                      output: { todos: skippedTodos },
                    } as ZapvolToolPart,
                    [],
                    true,
                    true,
                    isStreaming,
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

  // 收尾：flush 最后一个 group（无后续 → hasNextGroup=false）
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
  lastIsStreaming?: boolean;
}

/**
 * 对单条消息的 parts 执行 WriteTodos 合并与引用稳定化处理。
 *
 * @param message     消息对象
 * @param isStreaming  该消息是否仍在流式传输中（控制心跳动画和停滞状态）
 *
 * 性能策略：
 * - parts 引用未变且 isStreaming 未变 → 直接复用缓存，O(1)
 * - 从未出现过 write_todos → 跳过处理，直接透传
 * - 其他情况 → 执行完整合并 + 引用稳定化
 */
export function useAgentMessage(message: ZapvolMessage, isStreaming?: boolean): ZapvolMessagePart[] {
  const memoRef = useRef<PartsMemo>({
    sourceParts: [],
    processedParts: [],
    everHadWriteTodos: false,
  });

  const memo = memoRef.current;
  const parts = message.parts as ZapvolMessagePart[];

  if (parts === memo.sourceParts && isStreaming === memo.lastIsStreaming) {
    return memo.processedParts;
  }

  const everHadWriteTodos = memo.everHadWriteTodos || parts.some(isWriteTodosPart);

  if (!everHadWriteTodos) {
    memoRef.current = {
      sourceParts: parts,
      processedParts: parts,
      everHadWriteTodos: false,
      lastIsStreaming: isStreaming,
    };
    return parts;
  }

  const merged = computeMergedParts(parts, isStreaming);
  const processed = stabilizeRefs(merged, memo.processedParts);

  memoRef.current = {
    sourceParts: parts,
    processedParts: processed,
    everHadWriteTodos: true,
    lastIsStreaming: isStreaming,
  };

  return processed;
}
