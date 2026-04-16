/**
 * Stage Grouping — 按 write_todos 边界分组 assistant parts
 *
 * 后端简化版状态机，参考前端 computeMergedParts（use-agent-message.ts）。
 * 去掉了流式、引用稳定化、跳过任务占位等 UI 关注点，仅做语义分组。
 *
 * 分组规则：
 *   - 每次 write_todos 的 displayTodo 变化即为阶段边界
 *   - 同一 displayTodo 的连续 write_todos 归入同一组
 *   - 已完成的组（有后续组或 allDone）可被压缩
 *   - 活跃组（最后一个未完成的组）保持 raw
 */

import { getToolName, isToolUIPart, type UIMessage } from "ai";

import { TOOL_NAME_WRITE_TODOS } from "@zapvol/common";
import {
  getDisplayTodo,
  type TodoItem,
  type WriteTodosInput,
  type WriteTodosOutput,
} from "@zapvol/common/tools/write-todos.tool";

import type { StageGroup, StageGroupingResult } from "./types";

type UIParts = UIMessage["parts"];
type UIPart = UIParts[number];

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 从单条 assistant UIMessage 的 parts 中提取阶段分组。
 *
 * @param parts  assistant UIMessage 的 parts 数组
 * @returns 分组结果：groups（按顺序）+ prefixParts（首个 write_todos 前）+ suffixParts（已完成组后的孤立 parts）
 */
export function extractStageGroups(parts: UIParts): StageGroupingResult {
  const groups: StageGroup[] = [];
  const prefixParts: UIPart[] = [];
  const suffixParts: UIPart[] = [];

  let currentGroup: MutableGroup | null = null;
  let currentAllDone = false;
  let partIndex = 0;

  for (const part of parts) {
    // ── 非 write_todos part ──
    if (!isWriteTodosPart(part)) {
      if (!currentGroup) {
        // 首个 write_todos 前的 parts（开场思考等）
        prefixParts.push(part);
      } else if (currentAllDone) {
        // 当前组已全部完成 → flush 后作为孤立 part
        flushGroup(groups, currentGroup, true);
        currentGroup = null;
        currentAllDone = false;
        suffixParts.push(part);
      } else {
        // 作为当前组的 subpart
        currentGroup.parts.push(part);
      }
      partIndex++;
      continue;
    }

    // ── write_todos part ──
    const todos = getTodos(part);
    const displayTodo = getDisplayTodo(todos);
    const toolCallId = (part as { toolCallId: string }).toolCallId;

    if (!currentGroup) {
      // 首个 write_todos → 创建新组
      currentGroup = createGroup(displayTodo, toolCallId, todos, part, partIndex);
      currentAllDone = computeAllDone(todos);
    } else {
      const isSameDisplayTodo = currentGroup.displayTodo.id === displayTodo?.id;

      if (isSameDisplayTodo) {
        // 同一 displayTodo → 更新当前组的锚点
        updateGroupAnchor(currentGroup, toolCallId, todos, part);
        currentAllDone = computeAllDone(todos);
      } else {
        // displayTodo 变化 → flush 前一个组为已完成，创建新组
        flushGroup(groups, currentGroup, true);
        currentGroup = createGroup(displayTodo, toolCallId, todos, part, partIndex);
        currentAllDone = computeAllDone(todos);
      }
    }

    partIndex++;
  }

  // 收尾：flush 最后一个组（allDone 时标记为已完成，允许被压缩）
  if (currentGroup) {
    flushGroup(groups, currentGroup, currentAllDone);
  }

  return {
    groups,
    prefixParts,
    suffixParts,
    hasStages: groups.length > 0,
  };
}

// ============================================================================
// 内部辅助
// ============================================================================

/** 可变的组构建状态 */
interface MutableGroup {
  displayTodo: { id: string; content: string; status: string };
  anchorToolCallId: string;
  parts: UIPart[];
  startPartIndex: number;
  todos: TodoItem[];
}

function isWriteTodosPart(part: UIPart): boolean {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_WRITE_TODOS;
}

function getTodos(part: UIPart): TodoItem[] | undefined {
  const output = (part as { output?: WriteTodosOutput }).output;
  const input = (part as { input?: WriteTodosInput }).input;
  return output?.todos ?? input?.todos;
}

function computeAllDone(todos: TodoItem[] | undefined): boolean {
  return todos?.every((t) => t.status === "done") ?? false;
}

function createGroup(
  displayTodo: TodoItem | undefined,
  toolCallId: string,
  todos: TodoItem[] | undefined,
  part: UIPart,
  startIndex: number,
): MutableGroup {
  return {
    displayTodo: displayTodo
      ? { id: displayTodo.id, content: displayTodo.content, status: displayTodo.status }
      : { id: "", content: "", status: "" },
    anchorToolCallId: toolCallId,
    parts: [part],
    startPartIndex: startIndex,
    todos: todos ?? [],
  };
}

function updateGroupAnchor(group: MutableGroup, toolCallId: string, todos: TodoItem[] | undefined, part: UIPart): void {
  group.anchorToolCallId = toolCallId;
  if (todos) group.todos = todos;
  group.parts.push(part);
}

function flushGroup(groups: StageGroup[], group: MutableGroup, completed: boolean): void {
  groups.push({
    displayTodo: group.displayTodo,
    anchorToolCallId: group.anchorToolCallId,
    parts: group.parts,
    startPartIndex: group.startPartIndex,
    completed,
    todos: group.todos,
  });
}
