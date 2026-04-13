import { useRef } from "react";
import { getToolName, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";

import type { AssistantMetadata, ZapvolMessage, ZapvolMessagePart, ZapvolToolPart } from "@zapvol/common";
import { TOOL_NAME_WRITE_TODOS } from "@zapvol/common/ai/constants";
import {
  getDisplayTodo,
  type TodoCorrection,
  type TodoItem,
  type WriteTodosInput,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import type { WriteTodosInputWithSubparts, WriteTodosStatusOverride } from "@/tools/components/write-todos";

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
 * statusOverride 决策树（按优先级）：
 *  1. wasDropped     — 当前 displayTodo 在 next group 的 todos 中消失（server drop_in_progress）
 *  2. next/allDone   — 后续还有 group 或当前列表全部完成 → done
 *  3. finishReason   — 流已终止但 todo 还卡在 in_progress：abort/error 直接对应；其他终止原因按 done 兜底
 *  4. fallback       — 仍在流式中或没有终态信号 → in_progress
 *
 * @param group         当前 write_todos tool part（可能已被同 displayTodo 的后续调用更新）
 * @param subparts      该 group 期间产生的非 write_todos 内容（文本、工具调用等）
 * @param next          下一个 write_todos group（用于判定 dropped 和决定虚线连接）
 * @param allDone       该 group 的任务项是否已全部完成
 * @param isStreaming   消息是否仍在流式传输中（用于控制心跳动画）
 * @param finishReason  message.metadata.finishReason；流终止后用于兜底 in_progress 的残留态
 */
function buildMergedPart(
  group: ZapvolToolPart,
  subparts: readonly ZapvolMessagePart[],
  next: ZapvolToolPart | null,
  allDone: boolean,
  isStreaming: boolean | undefined,
  finishReason: string | undefined,
): ZapvolToolPart {
  const input = (group.input ?? {}) as WriteTodosInput;
  const authoritativeTodos = getTodos(group);
  const hasNextGroup = next !== null;

  // 检测 dropped：当前 displayTodo 是否在 next group 的合并 todos 中消失
  const prevDisplayId = getDisplayTodo(authoritativeTodos)?.id;
  const nextTodos = next ? getTodos(next) : undefined;
  const wasDropped =
    !!prevDisplayId && !!nextTodos && !nextTodos.some((t) => t.id === prevDisplayId);

  // 同步从 next.output.corrections 取出对应的解释（供 UI 显示提示文案）
  const droppedCorrection: TodoCorrection | undefined = wasDropped
    ? (next?.output as WriteTodosOutput | undefined)?.corrections?.find(
        (c) => c.todoId === prevDisplayId && c.action === "drop_in_progress",
      )
    : undefined;

  let statusOverride: WriteTodosStatusOverride;
  if (wasDropped) {
    statusOverride = "dropped";
  } else if (hasNextGroup || allDone) {
    statusOverride = "done";
  } else if (finishReason === "abort") {
    statusOverride = "aborted";
  } else if (finishReason === "error") {
    statusOverride = "error";
  } else if (finishReason) {
    // stop / tool-calls / length 等其他终止原因：模型未显式 done 但流已结束，按 done 兜底
    statusOverride = "done";
  } else {
    statusOverride = "in_progress";
  }

  return {
    ...group,
    input: {
      ...input,
      ...(authoritativeTodos && { todos: authoritativeTodos }),
      subparts,
      hasNext: hasNextGroup,
      statusOverride,
      ...(droppedCorrection && { droppedCorrection }),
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
  if (itemInput?.droppedCorrection !== prevInput?.droppedCorrection) return item;
  if (itemInput?.hasNext !== prevInput?.hasNext) return item;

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
 * - flush 时把【新 group】作为 next 传入 buildMergedPart：用于判定 dropped 和提取对应 correction
 * - 模型可能跳过某些任务项（pending→done 无 in_progress），需要为被跳过的项插入空的占位条目
 * - 对 dropped 且无 subparts 的 group 静默丢弃（plan 完即被替换、没产出实际工作的场景）
 *
 * 产出的结构供 WriteTodosComponent 渲染为带虚线连接的任务项列表。
 */
function computeMergedParts(
  parts: ZapvolMessagePart[],
  isStreaming?: boolean,
  finishReason?: string,
): ZapvolMessagePart[] {
  const result: ZapvolMessagePart[] = [];
  let currentGroup: ZapvolToolPart | null = null;
  let currentAllDone = false;
  let subparts: ZapvolMessagePart[] = [];

  const setCurrentGroup = (part: ZapvolToolPart): void => {
    currentGroup = part;
    currentAllDone = computeAllDone(part);
  };

  /**
   * 将当前 group 构建为合并 part 并推入 result，重置状态。
   * @param next 下一个 write_todos group（null 表示这是最后一个）
   */
  const flushGroup = (next: ZapvolToolPart | null): void => {
    if (!currentGroup) return;

    // dropped + 无 subparts → 静默丢弃（信息价值低，避免 UI 噪声）
    if (next) {
      const prevDisplayId = getDisplayTodo(getTodos(currentGroup))?.id;
      const nextTodos = getTodos(next);
      const wasDropped =
        !!prevDisplayId && !!nextTodos && !nextTodos.some((t) => t.id === prevDisplayId);
      if (wasDropped && subparts.length === 0) {
        currentGroup = null;
        currentAllDone = false;
        subparts = [];
        return;
      }
    }

    result.push(buildMergedPart(currentGroup, subparts, next, currentAllDone, isStreaming, finishReason));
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
        flushGroup(null);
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
        // 活跃任务项变化 → flush 前一个 group，把新 group 作为 next 透传
        flushGroup(toolPart);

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
                const synthetic = {
                  ...toolPart,
                  toolCallId: `${toolPart.toolCallId}_skip_${todo.id}`,
                  input: { todos: skippedTodos },
                  // 只保留 todos，不继承原 output 的 corrections 等无关字段
                  output: { todos: skippedTodos },
                } as ZapvolToolPart;
                // 占位条目都是已完成态：next=synthetic 自身保证 hasNext=true，且不会触发 dropped
                result.push(buildMergedPart(synthetic, [], synthetic, true, isStreaming, finishReason));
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

  // 收尾：flush 最后一个 group（无后续 → next=null，由 finishReason 决定终态）
  flushGroup(null);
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
  lastFinishReason?: string;
}

/**
 * 对单条消息的 parts 执行 WriteTodos 合并与引用稳定化处理。
 *
 * @param message     消息对象
 * @param isStreaming  该消息是否仍在流式传输中（控制心跳动画和停滞状态）
 *
 * finishReason 来源：assistant message.metadata.finishReason，由后端在 stream 终止时写入。
 * 它作为终态兜底信号——即使模型未把最后一项 write_todos 显式标 done，也能把残留的 in_progress
 * 收尾为 done / aborted / error。
 *
 * 性能策略：
 * - parts 引用未变 + isStreaming + finishReason 都未变 → 直接复用缓存，O(1)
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
  const finishReason =
    message.role === "assistant"
      ? (message.metadata as AssistantMetadata | undefined)?.finishReason
      : undefined;

  if (
    parts === memo.sourceParts &&
    isStreaming === memo.lastIsStreaming &&
    finishReason === memo.lastFinishReason
  ) {
    return memo.processedParts;
  }

  const everHadWriteTodos = memo.everHadWriteTodos || parts.some(isWriteTodosPart);

  if (!everHadWriteTodos) {
    memoRef.current = {
      sourceParts: parts,
      processedParts: parts,
      everHadWriteTodos: false,
      lastIsStreaming: isStreaming,
      lastFinishReason: finishReason,
    };
    return parts;
  }

  const merged = computeMergedParts(parts, isStreaming, finishReason);
  const processed = stabilizeRefs(merged, memo.processedParts);

  memoRef.current = {
    sourceParts: parts,
    processedParts: processed,
    everHadWriteTodos: true,
    lastIsStreaming: isStreaming,
    lastFinishReason: finishReason,
  };

  return processed;
}
