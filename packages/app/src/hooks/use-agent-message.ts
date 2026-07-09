import { useRef } from "react";
import { getToolName, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";

import type { AssistantMetadata, AppMessage, AppMessagePart, AppToolPart } from "@zapvol/common";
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
type ToolPartWithState = AppToolPart & { state?: string };

function isStreamingPart(part: AppToolPart): boolean {
  return (part as ToolPartWithState).state === "input-streaming";
}

function isWriteTodosPart(part: AppMessagePart): part is AppToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_WRITE_TODOS;
}

/**
 * 找到 parts 数组中第一个 write_todos group 的下标。
 * 渲染层用它判定哪些 text/reasoning 属于"stage chain"——位于第一个 write_todos 之后的
 * 叙述都套 `ChainBridge` 加左侧虚线，保持 chain 视觉连贯。
 *
 * 故意只看 first 不看 last：流式中"最新一段叙述紧贴当前 stage 之后"是常态，此时 last = 当前 stage 的下标，
 * 若用 `idx < last` 排除会让叙述短暂没缩进，下一个 stage 到达后又突然缩进——产生视觉跳。
 * 用 `idx > first` 让叙述在出现的瞬间就归到 chain 内部，后续 stage 到达不再改变归属。
 *
 * 返回 -1 表示该消息没有 write_todos，无需 chain 装饰。
 */
export function findStageChainStart(parts: readonly AppMessagePart[]): number {
  for (let i = 0; i < parts.length; i++) {
    if (isWriteTodosPart(parts[i])) return i;
  }
  return -1;
}

/**
 * 找到 chain 的"封口"下标——如果 parts 末尾的最后一个 write_todos 已经全部 done
 * （即模型本身宣告所有 stage 已完成），返回它的下标。否则返回 -1。
 *
 * 用法：MessageBody 用 `chainStart < i <= chainEnd` 判定 narrative 是否属于 chain。
 *   - chainEnd === -1：chain 仍在进行（流式中 / 最后一个 stage 还没全 done）→ 所有
 *     idx > chainStart 的 narrative 都属于 chain（保持旧行为，避免视觉跳）。
 *   - chainEnd >= 0：chain 已收束 → idx > chainEnd 的 narrative 是 post-completion
 *     内容（complete 工具的前后说明、收尾感言），独立于 chain 渲染，不加 ChainBridge
 *     的虚线缩进。
 *
 * 这把"流式中要立刻归到 chain"和"全 done 后续要独立"两个相反的诉求拆开：
 *  - 流式中：最后那个 write_todos 多半还在 in_progress，allDone=false → 返回 -1 →
 *    narrative 落进 chain → 视觉粘连。
 *  - 流式结束 + 全 done：返回 last 下标 → 之后到达的 text / reasoning 不再粘连。
 *
 * 注意：检查的是 input.todos 的 raw status（每一项都是 "done"），而不是
 * statusOverride —— 因为流式还没结束时 statusOverride 会被合并逻辑兜底为
 * "in_progress" 维持心跳，但底层 todos 其实已经全部 done。我们要的是模型语义上的
 * "全 done"，不是 UI 上的 in_progress 心跳态。
 */
export function findStageChainEnd(parts: readonly AppMessagePart[], terminal = false): number {
  let lastIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (isWriteTodosPart(parts[i])) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx === -1) return -1;
  const todos = (parts[lastIdx] as AppToolPart).input as WriteTodosInput | undefined;
  const allDone = todos?.todos?.every((t) => t.status === "done") ?? false;
  // allDone：模型显式收束 → 收口。
  // terminal：流已终止（即便末阶段仍 in_progress）→ 也收口。此时 computeMergedParts 已把
  //   末组尾部的交付文本抬到 lastIdx 之后的顶层，收口让这段文本以干净的顶层答案渲染，
  //   不再套 ChainBridge 虚线缩进。两处的 terminal 判定必须一致（finishReason / 非活跃流）。
  return allDone || terminal ? lastIdx : -1;
}

/**
 * 获取权威的任务项列表。
 * 优先使用 output.todos（经过服务端合并校正），回退到 input.todos（模型原始输出）。
 */
function getTodos(part: AppToolPart): TodoItem[] | undefined {
  return (part.output as WriteTodosOutput | undefined)?.todos ?? (part.input as WriteTodosInput | undefined)?.todos;
}

function computeAllDone(part: AppToolPart): boolean {
  return getTodos(part)?.every((t) => t.status === "done") ?? false;
}

// ─────────────────────────────────────────────
// WriteTodos 合并逻辑
// ─────────────────────────────────────────────

/**
 * 将当前 group（一个 write_todos part）与其收集的 subparts 构建为最终展示用的合并 part。
 *
 * statusOverride 决策树（按优先级）：
 *  1. wasDropped              — 当前 displayTodo 在 next group 的 todos 中消失（server drop_in_progress）
 *  2. hasNextGroup            — 后续还有 group → 必然 done
 *  3. finishReason            — 流已终止：abort/error 直接对应；其他终止原因（stop/tool-calls/length）按 done 兜底
 *  4. allDone && !isStreaming — 流非活跃（isStreaming=false/undefined，如历史消息加载）+ 全 done → done
 *  5. fallback                — 仍在活跃流式中 → in_progress（含 allDone 但流未终止：模型写完所有 done 后
 *                               还会跑 tool-complete + 交付文本，这段时间应保持心跳）
 *
 * @param group         当前 write_todos tool part（可能已被同 displayTodo 的后续调用更新）
 * @param subparts      该 group 期间产生的非 write_todos 内容（文本、工具调用等）
 * @param next          下一个 write_todos group（用于判定 dropped 和决定虚线连接）
 * @param allDone       该 group 的任务项是否已全部完成
 * @param isStreaming   消息是否仍在流式传输中（用于控制心跳动画）
 * @param finishReason  message.metadata.finishReason；流终止后用于兜底 in_progress 的残留态
 */
function buildMergedPart(
  group: AppToolPart,
  subparts: readonly AppMessagePart[],
  next: AppToolPart | null,
  allDone: boolean,
  isStreaming: boolean | undefined,
  finishReason: string | undefined,
): AppToolPart {
  const input = (group.input ?? {}) as WriteTodosInput;
  const authoritativeTodos = getTodos(group);
  const hasNextGroup = next !== null;

  // 检测 dropped：当前 displayTodo 是否在 next group 的合并 todos 中消失
  const prevDisplayId = getDisplayTodo(authoritativeTodos)?.id;
  const nextTodos = next ? getTodos(next) : undefined;
  const wasDropped = !!prevDisplayId && !!nextTodos && !nextTodos.some((t) => t.id === prevDisplayId);

  // 同步从 next.output.corrections 取出对应的解释（供 UI 显示提示文案）
  const droppedCorrection: TodoCorrection | undefined = wasDropped
    ? (next?.output as WriteTodosOutput | undefined)?.corrections?.find(
        (c) => c.todoId === prevDisplayId && c.action === "drop_in_progress",
      )
    : undefined;

  let statusOverride: WriteTodosStatusOverride;
  if (wasDropped) {
    statusOverride = "dropped";
  } else if (hasNextGroup) {
    // 后面已经有新 group → 当前 group 必然 done
    statusOverride = "done";
  } else if (finishReason === "abort") {
    statusOverride = "aborted";
  } else if (finishReason === "error") {
    statusOverride = "error";
  } else if (finishReason) {
    // stop / tool-calls / length 等其他终止原因：模型未显式 done 但流已结束，按 done 兜底
    statusOverride = "done";
  } else if (allDone && !isStreaming) {
    // 流已结束（finishReason 未写入但 isStreaming=false/undefined，例：历史消息加载）+ 全 done → done
    statusOverride = "done";
  } else {
    // 仍在活跃流式中（isStreaming=true）→ 保持 in_progress，让心跳延续到 finishReason 写入
    // 含 allDone 场景：模型把最后一项 done 后还会跑 tool-complete + 交付文本，
    // 这段时间 hasNext=false、finishReason=undefined、isStreaming=true，应继续显示心跳。
    //
    // ⚠️ 乐观渲染不变式（勿破坏）：所有终态（done / dropped / aborted / error）只由
    // output / 流完成信号触发 —— hasNextGroup、finishReason、或 allDone && !isStreaming，
    // 全是 output 驱动。流式期间（无 next、无 finishReason、isStreaming=true）必然落这条
    // else 分支，卡片只显示 in_progress 心跳。这保证了即使 partial input 把所有项标成
    // done，也绝不会拿未经 server 合并的生 input 抢画一个（可能错误的）终态。改动上面任何
    // 分支前，先确认这条仍成立，否则 write-todos.tsx 的乐观渲染会闪出错误终态。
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
function stabilizeToolPart(item: AppToolPart, prev: AppToolPart): AppToolPart {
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
function stabilizeRefs(result: AppMessagePart[], prevResult: AppMessagePart[]): AppMessagePart[] {
  const sharedLen = Math.min(result.length, prevResult.length);
  const lengthChanged = result.length !== prevResult.length;
  const stable: AppMessagePart[] = lengthChanged ? [...result] : new Array(result.length);
  let changed = lengthChanged;

  for (let i = 0; i < sharedLen; i++) {
    const item = result[i];
    const prev = prevResult[i];

    let stabilized: AppMessagePart;

    if (item === prev) {
      stabilized = prev;
    } else if (item.type !== prev.type) {
      stabilized = item;
    } else if (isToolUIPart(item)) {
      stabilized = stabilizeToolPart(item as AppToolPart, prev as AppToolPart);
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
 * - 活跃任务项相同的连续 write_todos 调用归入同一 group
 * - 活跃任务项变化时，前一个 group 被 flush 为合并 part，开始新 group
 * - flush 时把【新 group】作为 next 传入 buildMergedPart：用于判定 dropped 和提取对应 correction
 * - 模型可能跳过某些任务项（pending→done 无 in_progress），需要为被跳过的项插入空的占位条目
 * - 对 dropped 且完全无内容的 group 静默丢弃（plan 完即被替换、没产出实际工作的场景）
 *
 * **stage 内 part 的归位规则**——
 * group 期间到达的所有 part（tool / file / text / reasoning）一律按到达顺序进 subparts。
 * 不再做 "leading vs trailing 叙述" 的位置二分，因为它依赖"到达瞬间 subparts 是否为空"做选择，
 * 而这个瞬时状态既不等价于"模型希望它在卡前还是卡后"，也不等价于"它和工具的真实相对位置"：
 *   - 旧逻辑 `wt(X) → text → tool` 模式：text 落在 X 卡之前（subparts 空时 push 到 result，
 *     但 X 卡此时尚未 flush，相当于用 result 长度伪造了"先到"），违反 stream 顺序。
 *   - 旧逻辑 `wt(X) → tool_a → text → tool_b` 模式：text 被收集到 pendingNarrative，
 *     flush 时跌到整个 stage 之后，丢失了"a、b 之间"的位置语义。
 *
 * 新规则下：
 *   - `wt(X) → text → tool`         text 进 X.subparts[0]，作为 X 卡内开场叙述
 *   - `wt(X) → tool → text → tool`  text 进 X.subparts[1]，保留在两个工具之间
 *   - `wt(X) → tool → text → wt(Y)` text 进 X.subparts 末尾，stage 切换时随 X 一起折叠
 *
 * 唯一损失：stage 之间的过渡叙述折进上一 stage 卡内，stage 折叠时这段文字也会被隐藏。
 * 换得的收益：subparts 顺序 = stream 顺序；text 一旦放进 subparts 就永远不挪
 * （subparts 只增不挪，无 lookahead 依赖），不会产生位置迁移的视觉跳。stage 间流转的视觉
 * 连续性由 QueueSection.showLine 与外层 ChainBridge 的虚线传达，不依赖外露 text。
 *
 * 例外：首个 wt 之前的 text/reasoning 与 currentAllDone 之后到达的 part 走 result 顶层。
 */
function computeMergedParts(
  parts: AppMessagePart[],
  isStreaming?: boolean,
  finishReason?: string,
): AppMessagePart[] {
  const result: AppMessagePart[] = [];
  let currentGroup: AppToolPart | null = null;
  let currentAllDone = false;
  let subparts: AppMessagePart[] = [];

  const setCurrentGroup = (part: AppToolPart): void => {
    currentGroup = part;
    currentAllDone = computeAllDone(part);
  };

  /**
   * 将当前 group 构建为合并 part 并推入 result，重置状态。
   * @param next 下一个 write_todos group（null 表示这是最后一个）
   */
  const flushGroup = (next: AppToolPart | null): void => {
    if (!currentGroup) return;

    // dropped + 无内容 → 静默丢弃，避免 UI 噪声
    if (next) {
      const prevDisplayId = getDisplayTodo(getTodos(currentGroup))?.id;
      const nextTodos = getTodos(next);
      const wasDropped = !!prevDisplayId && !!nextTodos && !nextTodos.some((t) => t.id === prevDisplayId);
      if (wasDropped && subparts.length === 0) {
        currentGroup = null;
        currentAllDone = false;
        subparts = [];
        return;
      }
    }

    // 末组收尾：流已终止时，把 subparts 尾部「连续的叙述段」（模型的最终交付文本）抬到顶层，
    // 让它渲染在 todo 卡片之外，而不是塞进最后一项 todo 的展开区。
    //   - 仅在 next===null（最后一个 group）且流已终止（finishReason 已写入 / 非活跃流）时触发，
    //     与 findStageChainEnd 一致的「终止才收束」策略——流式中保持粘连，避免视觉跳。
    //   - currentAllDone 分支已在到达瞬间抬走「全 done 之后」的叙述，故这里只兜住「末阶段仍
    //     in_progress 就直接交付文本」的场景，不会与它重复抬升。
    //   - 只切尾部连续的 text/reasoning：工具间叙述（tool→text→tool）保持原位，只有最后一个
    //     工具之后的收尾文本才逃出卡片。
    let trailing: AppMessagePart[] = [];
    const terminal = next === null && (finishReason !== undefined || isStreaming === false);
    if (terminal) {
      let k = subparts.length;
      while (k > 0 && (isTextUIPart(subparts[k - 1]) || isReasoningUIPart(subparts[k - 1]))) k--;
      trailing = subparts.slice(k);
      subparts = subparts.slice(0, k);
    }

    result.push(buildMergedPart(currentGroup, subparts, next, currentAllDone, isStreaming, finishReason));
    for (const part of trailing) result.push(part);

    currentGroup = null;
    currentAllDone = false;
    subparts = [];
  };

  for (const part of parts) {
    // ── 非 write_todos part ──
    if (!isWriteTodosPart(part)) {
      // 全程过滤纯空叙述（AI SDK 在 step 边界常发空 text/reasoning，没渲染价值，
      // 还会让 ChainBridge 出现空白虚线段）
      if (isTextUIPart(part) || isReasoningUIPart(part)) {
        const text = (part as { text?: string }).text;
        if (!text || !text.trim()) continue;
      }
      if (!currentGroup) {
        // 首个 wt 之前 → 消息开头叙述，作为顶层 part 渲染
        result.push(part);
        continue;
      }

      // 当前 group 所有任务项已完成 → flush 后将该 part 作为独立项输出
      // （todo 全 done 之后到达的内容算 stage 之外的收尾工作）
      if (currentAllDone) {
        flushGroup(null);
        result.push(part);
        continue;
      }

      // 工具 / 文件 / 文本 / 推理 一律按到达顺序进 subparts，保留 stream 内的相对位置。
      // 其他类型（data-* 等）丢弃，与原行为一致（MessagePart 也不渲染它们）。
      if (isToolUIPart(part) || isFileUIPart(part) || isTextUIPart(part) || isReasoningUIPart(part)) {
        subparts.push(part);
      }
      continue;
    }

    // ── write_todos part ──
    const toolPart = part as AppToolPart;

    // 流式中：input 尚未完整 —— 乐观渲染，让卡片随 input 逐字成形，不等 output 回程。
    // - 无 currentGroup（首个 write_todos）→ 立刻立起 group，模型一开口规划卡片就出现；
    // - 同一 toolCallId 的后续 delta → 更新 group。
    // 故意不在流式阶段对「另一个 toolCallId」做 displayTodo 比较 / flush：此刻 input 是
    // partial JSON，displayTodo 不可靠，stage 切换一律留到 input-available 才判定（见下方非流式分支）。
    // 正确性依赖 buildMergedPart 的不变式：流式期间 statusOverride 恒为 in_progress，绝不拿生 input 抢画终态。
    if (isStreamingPart(toolPart)) {
      const group = currentGroup as ToolPartWithState | null;
      if (!group || toolPart.toolCallId === group.toolCallId) {
        setCurrentGroup(toolPart);
      }
      continue;
    }

    const group = currentGroup as AppToolPart | null;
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
                } as AppToolPart;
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
  sourceParts: AppMessagePart[];
  processedParts: AppMessagePart[];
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
export function useAgentMessage(message: AppMessage, isStreaming?: boolean): AppMessagePart[] {
  const memoRef = useRef<PartsMemo>({
    sourceParts: [],
    processedParts: [],
    everHadWriteTodos: false,
  });

  const memo = memoRef.current;
  const parts = message.parts as AppMessagePart[];
  const finishReason =
    message.role === "assistant" ? (message.metadata as AssistantMetadata | undefined)?.finishReason : undefined;

  if (parts === memo.sourceParts && isStreaming === memo.lastIsStreaming && finishReason === memo.lastFinishReason) {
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
