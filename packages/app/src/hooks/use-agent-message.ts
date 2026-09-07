import { useRef } from "react";
import { getToolName, isFileUIPart, isReasoningUIPart, isTextUIPart, isToolUIPart } from "ai";

import type { AppMessage, AppMessagePart, AppToolPart, AssistantMetadata } from "@aibuddy/common";
import { INTERRUPTED_TOOL_ERROR_TEXT, terminatePendingToolParts } from "@aibuddy/common";
import {
  TOOL_NAME_ADVANCE,
  TOOL_NAME_COMPLETE,
  TOOL_NAME_PLAN,
  TOOL_NAME_SUGGEST_ACTIONS,
  TOOL_NAME_WRITE_TODOS,
} from "@aibuddy/common/ai/constants";
import type { PlanInput, PlanState, PlanToolOutput } from "@aibuddy/common/tools/plan.tool";
import {
  getDisplayTodo,
  type TodoItem,
  type WriteTodosInput,
  type WriteTodosOutput,
} from "@aibuddy/common/tools/write-todos.tool";

import type { StagePartInput, StageRenderStatus } from "@/tools/components/plan";

// ─────────────────────────────────────────────
// 类型辅助
// ─────────────────────────────────────────────

/** 带有可选 state 字段的 tool part（AI SDK 的流式状态） */
type ToolPartWithState = AppToolPart & { state?: string };

function isWriteTodosPart(part: AppMessagePart): part is AppToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_WRITE_TODOS;
}

// ── Metronome (plan/advance) detection ──
// Raw `plan` parts and synthetic stage parts share the tool name `plan`; advance is separate.
function isPlanNamePart(part: AppMessagePart): part is AppToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_PLAN;
}
function isAdvancePart(part: AppMessagePart): part is AppToolPart {
  return isToolUIPart(part) && getToolName(part) === TOOL_NAME_ADVANCE;
}
/** A raw plan/advance call (pre-fold). */
function isPlanningPart(part: AppMessagePart): part is AppToolPart {
  return isPlanNamePart(part) || isAdvancePart(part);
}
/** Anchors a stage chain in the MERGED parts: classic write_todos part or plan stage part. */
function isChainPart(part: AppMessagePart): boolean {
  return isWriteTodosPart(part) || isPlanNamePart(part);
}
/** Tool NAMES this hook folds into a self-spacing stage chain. message-part uses it to drop the
 *  tool-to-tool `mb-2` gap so the ChainBridge connector stays continuous — same membership as
 *  isChainPart, kept here so the two never drift. */
export function isChainToolName(toolName: string): boolean {
  return toolName === TOOL_NAME_WRITE_TODOS || toolName === TOOL_NAME_PLAN;
}

// ─────────────────────────────────────────────
// 过程折叠 —— 摘要统计（与折叠渲染解耦，只负责给折叠头提供数字）
// ─────────────────────────────────────────────

export interface ProcessStats {
  /** 模型迭代轮次（step-start 标记数）；无标记时回退为工具数。 */
  stepCount: number;
  /** 真实动作工具调用数。 */
  toolCount: number;
}

/**
 * 统计一条 assistant turn 的「过程规模」——供过程折叠头的摘要（N 步 · M 个工具）。
 *
 * 必须在 **RAW** parts 上算：`useAgentMessage` 折叠后的合成 stage part 会把真实工具塞进
 * subparts，顶层数不到。这里只做纯统计，不参与任何折叠 / chain 归属判定——与 stage chain
 * 折叠、过程折叠都彼此独立。
 *
 * - 工具数：排除 complete（交付）与 write_todos / plan / advance（规划元），只数真实动作工具。
 * - 步数：step-start 标记数；某些流不带 step-start 时回退为工具数，保证摘要不至于是「0 步」。
 */
export function computeProcessStats(parts: readonly AppMessagePart[]): ProcessStats {
  let stepCount = 0;
  let toolCount = 0;
  for (const part of parts) {
    if (part.type === "step-start") {
      stepCount++;
      continue;
    }
    if (isToolUIPart(part)) {
      const name = getToolName(part);
      if (
        name !== TOOL_NAME_COMPLETE &&
        name !== TOOL_NAME_SUGGEST_ACTIONS &&
        name !== TOOL_NAME_ADVANCE &&
        !isChainToolName(name)
      ) {
        toolCount++;
      }
    }
  }
  if (stepCount === 0) stepCount = toolCount;
  return { stepCount, toolCount };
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
    if (isChainPart(parts[i])) return i;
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
 * 注意：检查的是 input/output.todos 的 raw status（每一项都是 "done"）——要的是模型语义上的
 * "全 done"，不是 UI 上流式期维持的 in_progress 心跳态（后者由 terminal 分支单独兜住）。
 */
export function findStageChainEnd(parts: readonly AppMessagePart[], terminal = false): number {
  let lastIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (isChainPart(parts[i])) {
      lastIdx = i;
      break;
    }
  }
  if (lastIdx === -1) return -1;
  const last = parts[lastIdx] as AppToolPart;
  let allDone: boolean;
  if (getToolName(last) === TOOL_NAME_PLAN) {
    // Metronome: every synthetic stage part must be done.
    allDone = parts.every((p) => !isPlanNamePart(p) || (p.input as StagePartInput | undefined)?.status === "done");
  } else {
    const todos = last.input as WriteTodosInput | undefined;
    allDone = todos?.todos?.every((t) => t.status === "done") ?? false;
  }
  // allDone：模型显式收束 → 收口。
  // terminal：流已终止（即便末阶段仍 in_progress）→ 也收口。此时 foldTimeline 已把完成后 / 末阶段
  //   之后到达的交付文本归到顶层（orphan 桶），收口让这段文本以干净的顶层答案渲染，不再套
  //   ChainBridge 虚线缩进。两处的 terminal 判定必须一致（finishReason / 非活跃流）。
  return allDone || terminal ? lastIdx : -1;
}

/**
 * 获取权威的任务项列表。
 * 优先使用 output.todos（经过服务端合并校正），回退到 input.todos（模型原始输出）。
 */
function getTodos(part: AppToolPart): TodoItem[] | undefined {
  return (part.output as WriteTodosOutput | undefined)?.todos ?? (part.input as WriteTodosInput | undefined)?.todos;
}

// ─────────────────────────────────────────────
// 引用稳定化
// ─────────────────────────────────────────────

/**
 * 对比新旧 tool part，内容未变则复用旧引用，避免不必要的 React 重渲染。
 * 合成的阶段行（plan 与 write_todos 共用的 StagePartInput）需逐一比较 subparts 数组内容。
 */
function stabilizeToolPart(item: AppToolPart, prev: AppToolPart): AppToolPart {
  if (item.toolCallId !== prev.toolCallId) return item;

  // Synthetic stage part (StagePartInput) — plan/advance 与 write_todos 折叠后共用此形状。
  const itemStage = item.input as StagePartInput | undefined;
  const prevStage = prev.input as StagePartInput | undefined;
  if (itemStage?.stageId !== undefined || prevStage?.stageId !== undefined) {
    if (itemStage?.stageId !== prevStage?.stageId) return item;
    if (itemStage?.status !== prevStage?.status) return item;
    if (itemStage?.isCurrent !== prevStage?.isCurrent) return item;
    if (itemStage?.evidence !== prevStage?.evidence) return item;
    if (itemStage?.isStreaming !== prevStage?.isStreaming) return item;
    if (itemStage?.hasNext !== prevStage?.hasNext) return item;
    const aSubs = itemStage?.subparts ?? [];
    const bSubs = prevStage?.subparts ?? [];
    if (aSubs.length !== bSubs.length) return item;
    for (let j = 0; j < aSubs.length; j++) {
      if (aSubs[j] !== bSubs[j]) return item;
    }
    return prev;
  }

  // 普通 tool part（含尚未折叠的 raw plan/write_todos part）：比较 state + input 引用即可。
  const sameState = (item as ToolPartWithState).state === (prev as ToolPartWithState).state;
  return sameState && item.input === prev.input ? prev : item;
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
// 计划(plan/advance)折叠 —— 事件驱动阶段时间线(与上面的 write_todos 折叠二选一)
// ─────────────────────────────────────────────

/** 权威 PlanState —— plan/advance 的 output 始终是最新完整状态。 */
function planStateOf(part: AppToolPart): PlanState | undefined {
  return (part.output as PlanToolOutput | undefined)?.plan;
}

function resolveAuthoritativePlan(planningParts: readonly AppToolPart[]): PlanState | undefined {
  for (let i = planningParts.length - 1; i >= 0; i--) {
    const plan = planStateOf(planningParts[i]);
    if (plan) return plan;
  }
  // 还没 output —— 从首个 plan 调用的 input 造 pending 骨架,让时间线尽早出现。但**跳过仍在流式
  // 传输的 input**:半解析的 JSON 会渲染出半截阶段标题("整合所有数据，分" → …)。等 input 收完
  // (input-available)再用;在那之前原始 plan 部件渲染「规划中…」占位。
  const firstPlan = planningParts.find(isPlanNamePart);
  if (!firstPlan || (firstPlan as { state?: string }).state === "input-streaming") return undefined;
  const stages = (firstPlan.input as PlanInput | undefined)?.stages;
  if (!stages?.length) return undefined;
  return {
    stages: stages.map((s, i) => ({ ...s, status: i === 0 ? "in_progress" : "pending" })),
    pointer: 0,
  };
}

/**
 * Map an authoritative stage/todo status → render status. Shared by both fold paths — the plan
 * stage status union and the todo status union are the same three values, so one mapping serves both.
 *
 * `terminal` means the turn genuinely ended — driven ONLY by an authoritative, server-persisted
 * `finishReason` (written on stream finish/error/abort), NOT by "the client isn't streaming right
 * now". A task still running server-side but viewed while the client isn't the active useChat stream
 * (resume reconnect gap, a dropped SSE chunk, a passive observer) has no finishReason yet; treating
 * that as terminal would collapse the OPEN stage to `done` while it's actually executing. Mirrors the
 * `interrupted` guard below, which for the same reason refuses `isStreaming === false`.
 *
 * When terminal with a stage still open, converge by finishReason: `error` → error, `abort` (user
 * cancelled) → aborted; any other terminal reason (normal `stop` / `tool-calls` / `length`) → done —
 * a plain stop means the model ended cleanly, it just didn't tick the final advance/todo, so the
 * trailing stage is done, NOT aborted. A non-terminal open stage stays `in_progress` (the heartbeat
 * animates only while the client is actively receiving the stream).
 */
function stageRenderStatus(
  status: "pending" | "in_progress" | "done",
  terminal: boolean,
  finishReason?: string,
): StageRenderStatus {
  if (status === "done") return "done";
  if (status === "pending") return "pending";
  if (!terminal) return "in_progress";
  if (finishReason === "error") return "error";
  if (finishReason === "abort") return "aborted";
  return "done";
}

function makePlanStagePart(base: AppToolPart, planCallId: string, input: StagePartInput): AppToolPart {
  return {
    ...base,
    type: "tool-plan",
    toolCallId: `${planCallId}_stage_${input.stageId}`,
    state: "output-available",
    input,
    output: undefined,
  } as AppToolPart;
}

interface TimelineFold {
  /** Number of authoritative items → one stage row each; bucket `total` is the orphan/trailing sink. */
  total: number;
  /** The part whose identity/base every synthetic stage part is cloned from (first chain part). */
  chainBase: AppToolPart;
  /** Stable id the synthetic stage toolCallIds are derived from. */
  chainCallId: string;
  /** Is this a planning event (plan/advance, or write_todos) that moves the cursor + consumes the part. */
  isChainPart: (p: AppMessagePart) => boolean;
  /** New work-attribution bucket after this chain part, or `undefined` to keep the current one
   *  (caller clamps to `[0, total]`). */
  cursorAt: (p: AppToolPart) => number | undefined;
  /** Build the per-stage input for row `i`, given the work parts that landed under it. */
  buildInput: (i: number, subparts: AppMessagePart[]) => StagePartInput;
}

/**
 * 把扁平 parts 折成每阶段时间线(事件驱动,无 look-ahead) —— plan 与 write_todos 共用:
 * - 走到每个 chain part(plan/advance 或 write_todos)时,`cursorAt` 给出后续工作归属的桶。
 * - chain part 之前的工作进 leading;之后按当前桶归属;bucket `total` 为孤儿/收尾(被拒的 advance /
 *   被重规划掉的 todo / 完成后的工作)。
 * - 原始 chain part 被消费,每个权威条目发一个合成 tool-plan 部件、把工作作为 subparts 带上。
 */
function foldTimeline(parts: AppMessagePart[], fold: TimelineFold): AppMessagePart[] {
  const { total } = fold;
  const leading: AppMessagePart[] = [];
  const subparts: AppMessagePart[][] = Array.from({ length: total + 1 }, () => []);
  let seen = false;
  let cur = 0;

  for (const part of parts) {
    if (fold.isChainPart(part)) {
      seen = true;
      const next = fold.cursorAt(part as AppToolPart);
      if (next !== undefined) cur = Math.min(next, total);
      continue;
    }
    if (isTextUIPart(part) || isReasoningUIPart(part)) {
      const text = (part as { text?: string }).text;
      if (!text || !text.trim()) continue;
    }
    if (!seen) {
      leading.push(part);
      continue;
    }
    if (isToolUIPart(part) || isFileUIPart(part) || isTextUIPart(part) || isReasoningUIPart(part)) {
      subparts[cur].push(part);
    }
  }

  const result: AppMessagePart[] = [...leading];
  for (let i = 0; i < total; i++) {
    result.push(makePlanStagePart(fold.chainBase, fold.chainCallId, fold.buildInput(i, subparts[i])));
  }
  for (const part of subparts[total]) result.push(part);
  return result;
}

/**
 * plan/advance 折叠 —— 权威 PlanState(最后一个 plan/advance 的 output.plan)给出每阶段 status +
 * evidence;工作按 pointer 归属(被拒的 advance 状态不变、pointer 不动 → cursorAt 返回 undefined 保持)。
 */
function computePlanMergedParts(
  parts: AppMessagePart[],
  isStreaming?: boolean,
  finishReason?: string,
): AppMessagePart[] {
  const planningParts = parts.filter(isPlanningPart);
  const plan = resolveAuthoritativePlan(planningParts);
  if (!plan) return parts;

  const total = plan.stages.length;
  const terminal = finishReason !== undefined;
  const planCallId = (planningParts.find(isPlanNamePart) ?? planningParts[0]).toolCallId;

  return foldTimeline(parts, {
    total,
    chainBase: planningParts[0],
    chainCallId: planCallId,
    isChainPart: isPlanningPart,
    cursorAt: (p) => planStateOf(p)?.pointer,
    buildInput: (i, subparts) => {
      const stage = plan.stages[i];
      return {
        stageId: stage.id,
        stageIndex: i,
        total,
        content: stage.content,
        deliverable: stage.deliverable,
        gate: stage.gate,
        status: stageRenderStatus(stage.status, terminal, finishReason),
        // Raw in_progress = execution frontier (survives the terminal → done conversion above).
        isCurrent: stage.status === "in_progress",
        evidence: stage.evidence,
        subparts,
        hasNext: i < total - 1,
        isStreaming,
      };
    },
  });
}

// ─────────────────────────────────────────────
// write_todos 折叠 —— 全量时间线(复用 plan 的阶段行渲染)
// ─────────────────────────────────────────────

/** Latest server-merged full todo list (authoritative statuses). Skips still-streaming partial input. */
function resolveAuthoritativeTodos(todoParts: readonly AppToolPart[]): TodoItem[] | undefined {
  for (let i = todoParts.length - 1; i >= 0; i--) {
    const out = (todoParts[i].output as WriteTodosOutput | undefined)?.todos;
    if (out) return out;
  }
  const last = todoParts[todoParts.length - 1];
  if (last && (last as { state?: string }).state !== "input-streaming") {
    const inTodos = (last.input as WriteTodosInput | undefined)?.todos;
    if (inTodos?.length) return inTodos;
  }
  return undefined;
}

/**
 * NEW write_todos fold — same event-driven timeline as plan, adapted to the classic todo model:
 * - authoritative full list = latest write_todos snapshot (all todos, all statuses) → one row each,
 *   so not-yet-started todos ARE shown (the whole plan is visible), and a todo marked done with no
 *   work (front-loaded into an earlier todo) renders as an empty done row — no special "skipped
 *   synthesis" needed, it falls out of "render every authoritative todo".
 * - work attributed by span: current todo = getDisplayTodo of the most recent write_todos call.
 * - a re-planned-away (dropped) todo isn't in the authoritative list → no row; its work isn't lost,
 *   it flows to the top level (orphan/trailing bucket) rather than vanishing.
 * Emits plan-style `tool-plan` stage parts so it reuses PlanStageComponent + the chain helpers.
 */
function computeTodosMergedParts(
  parts: AppMessagePart[],
  isStreaming?: boolean,
  finishReason?: string,
): AppMessagePart[] {
  const todoParts = parts.filter(isWriteTodosPart);
  const todos = resolveAuthoritativeTodos(todoParts);
  if (!todos?.length) return parts;

  const total = todos.length;
  const terminal = finishReason !== undefined;
  const idIndex = new Map(todos.map((t, i) => [t.id, i]));

  return foldTimeline(parts, {
    total,
    chainBase: todoParts[0],
    chainCallId: todoParts[0].toolCallId,
    isChainPart: isWriteTodosPart,
    // all done → subsequent work is post-completion (top level); dropped active id → orphan bucket.
    cursorAt: (p) => {
      const partTodos = getTodos(p);
      const allDone = partTodos?.every((t) => t.status === "done") ?? false;
      const displayId = getDisplayTodo(partTodos)?.id;
      const idx = displayId !== undefined ? idIndex.get(displayId) : undefined;
      return allDone ? total : (idx ?? total);
    },
    buildInput: (i, subparts) => {
      const todo = todos[i];
      return {
        stageId: todo.id,
        stageIndex: i,
        total,
        content: todo.content,
        deliverable: "", // classic todos have no per-stage deliverable field
        status: stageRenderStatus(todo.status, terminal, finishReason),
        // Raw in_progress = execution frontier (survives the terminal → done conversion above).
        isCurrent: todo.status === "in_progress",
        subparts,
        hasNext: i < total - 1,
        isStreaming,
      };
    },
  });
}

interface PartsMemo {
  sourceParts: AppMessagePart[];
  processedParts: AppMessagePart[];
  everHadChain: boolean;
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
    everHadChain: false,
  });

  const memo = memoRef.current;
  const parts = message.parts as AppMessagePart[];
  const finishReason =
    message.role === "assistant" ? (message.metadata as AssistantMetadata | undefined)?.finishReason : undefined;

  if (parts === memo.sourceParts && isStreaming === memo.lastIsStreaming && finishReason === memo.lastFinishReason) {
    return memo.processedParts;
  }

  // 中断兜底 —— 流以 abort / error 收场时,仍卡在 input-available / input-streaming 的工具
  // part 是孤儿:流从未为它送出终结 chunk,而 DB 里被后端 terminatePendingToolParts 收尾过的
  // 版本又不会被 useChat 的 live 消息副本采纳,于是该工具永久渲染成 spinner。这里在 live 视图里
  // 同样收成 output-error,与后端同源、同一 label。
  //
  // 只认 finishReason === "abort" | "error"(由 agent-ui-stream 的 messageMetadata 写入,live
  // 与 DB 皆有),不认 isStreaming===false —— 否则 HITL 暂停(finishReason "tool-calls",流已结束
  // 但工具合法停在 input-available 等用户作答)会被误判成中断、把待答工具卡终结成错误。正常结束
  // (finishReason "stop")也不触发,此时无 pending part,终结本就是 no-op。
  const interrupted = finishReason === "abort" || finishReason === "error";

  // A task uses exactly one planning system — dispatch by which parts are present.
  const hasPlan = parts.some(isPlanningPart);
  const hasWriteTodos = parts.some(isWriteTodosPart);
  const everHadChain = memo.everHadChain || hasPlan || hasWriteTodos;

  if (!everHadChain) {
    // 无 plan/todos chain:中断时终结(否则透传)。stabilizeRefs 保元素引用,状态切换不触发全量重渲染。
    const reconciled = interrupted ? terminatePendingToolParts(parts, INTERRUPTED_TOOL_ERROR_TEXT) : parts;
    const processed = interrupted ? stabilizeRefs(reconciled, memo.processedParts) : reconciled;
    memoRef.current = {
      sourceParts: parts,
      processedParts: processed,
      everHadChain: false,
      lastIsStreaming: isStreaming,
      lastFinishReason: finishReason,
    };
    return processed;
  }

  // fold 仍吃 RAW parts(其自身的终态处理经 stageRenderStatus 不变);终结跑在 fold 之后的产物上,
  // 因此只会碰到剩下的普通工具 part —— 合成 stage part 是 output-available 会被跳过,原始
  // plan/advance part 已被 fold 消费、不在结果里。
  const merged = hasPlan
    ? computePlanMergedParts(parts, isStreaming, finishReason)
    : computeTodosMergedParts(parts, isStreaming, finishReason);
  const reconciled = interrupted ? terminatePendingToolParts(merged, INTERRUPTED_TOOL_ERROR_TEXT) : merged;
  const processed = stabilizeRefs(reconciled, memo.processedParts);

  memoRef.current = {
    sourceParts: parts,
    processedParts: processed,
    everHadChain: true,
    lastIsStreaming: isStreaming,
    lastFinishReason: finishReason,
  };

  return processed;
}
