/**
 * 压缩流水线的两个入口：turn 起手从原始 UI 消息 replay 已存 snapshot；每个 step 再按预算执行 reduce。
 * Preflight 不产生新压缩，确保 summary coverage 能在完整原始历史中稳定命中。
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type AppMessage } from "@aibuddy/common";
import { markSummaryBoundary, markToolBoundary } from "@aibuddy/ai";
import { ContextLengthError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type { BudgetPolicy } from "./budget";
import type { SnapshotWrite } from "./compaction-repository";
import type { CompactionState } from "./compaction-state";
import { RAW_WINDOW_STEPS, TOOL_PRECOMPACT_THRESHOLD } from "./config";
import type { ToolNormalizeFn } from "./contracts";
import { normalizeParts } from "./normalize-parts";
import { addressKey, toModelMessages, toPartMessages, type PartMessage } from "./part-message";
import {
  makeSummaryPart,
  replay,
  TASK_CONTEXT_HEADER,
  type PartReducer,
  type PartReduction,
  type ReduceDeps,
  type SummaryReducer,
} from "./reducers";
import {
  ANCHOR_KEY,
  summaryKey,
  type PartSnapshot,
  type SnapshotEntry,
  type SnapshotStore,
  type StepAddress,
} from "./snapshot/snapshot-store";
import { toModelMessages as uiMessagesToModelMessages } from "./utils/messages";

const log = getLogger("compaction");

/** Preflight 与 step 共享的 turn-scoped 运行依赖。 */
export interface CompactContext {
  store: SnapshotStore;
  state: CompactionState;
  /** 单个 tool part 的 reducer。 */
  partReducer: PartReducer;
  /** 保证上下文有界的 summary floor。 */
  summaryReducer: SummaryReducer;
  /** toolName → normalize hook。 */
  normalizers: Record<string, ToolNormalizeFn>;
  /** 本轮预算策略。 */
  budget: BudgetPolicy;
  /** 与 stepIndex 组成 snapshot origin，供 admin 对齐压缩 pass。 */
  assistantId: string;
}

/** 给 part snapshot 写入压缩位置；summary 在生成时自行记录。 */
function stampPart(snap: SnapshotEntry, at: StepAddress | undefined): SnapshotEntry {
  return at && snap.kind === "part" ? { ...snap, origin: at } : snap;
}

export interface CompactOutcome {
  modelMessages: ModelMessage[];
  /** reduce 阶段是否跑了(相对仅 replay)? */
  compacted: boolean;
  /** reduce 跑了、削减手段用尽仍压不到 trigger 以下(试遍了还塞不下)—— 由调用方上抛。 */
  overflowed: boolean;
  /** 返回消息的估算 token(replay + reduce 之后)。 */
  tokensAfter: number;
  /** 本次 reduce 削掉的 token 估算(= 起点 predictedTokens − tokensAfter);仅 replay / 未触发时为 0。 */
  savedTokens: number;
}

const tokensOf = (parts: readonly PartMessage[]): number => parts.reduce((sum, pm) => sum + pm.tokens, 0);

/** 尾部(最后一条 assistant 之后)parts 的 token 和 —— 本 turn 的新用户输入,即 preflight 的增量。 */
function tailUserTokens(parts: PartMessage[]): number {
  let lastAssistant = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].role === "assistant") {
      lastAssistant = i;
      break;
    }
  }
  return tokensOf(parts.slice(lastAssistant + 1));
}

/** 取一条消息的首个文本(string content 或首个 text part)—— 用于识别头部的 Task Context 摘要块。 */
function firstText(msg: ModelMessage): string | undefined {
  const c = msg.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) {
    const first: unknown = c[0];
    if (first && typeof first === "object" && "type" in first && (first as { type: unknown }).type === "text") {
      const t = (first as { text?: unknown }).text;
      return typeof t === "string" ? t : undefined;
    }
  }
  return undefined;
}

/**
 * 恢复 **② 缓存锚**:fold 产出的 Task Context 摘要块恒在消息头部(user role,`## Task Context` 开头)。给它打
 * `aibuddy.summaryBoundary` 标记(part 级)—— provider 边界的 `wrapPromptDecorations` 据此把 ② 断点锚上。summary
 * 是 fold 输出、两次 fold 之间字节稳定,是理想的中途缓存锚。single-engine 合并(git 5dae7db9)丢了这条接线,此处
 * 补回。标记是 cache-anchor 语义、provider 忽略(`aibuddy` 命名空间);无摘要头则原样返回(不复制数组)。
 */
function markLeadingSummary(messages: ModelMessage[]): ModelMessage[] {
  const head = messages[0];
  if (!head || head.role !== "user" || !firstText(head)?.startsWith(TASK_CONTEXT_HEADER)) return messages;
  const out = messages.slice();
  out[0] = markSummaryBoundary(head);
  return out;
}

/** 某条消息是否含"已被削减"的 tool part(store 里有其 toolCallId 的 part-snapshot)。 */
function hasReducedTool(msg: ModelMessage, store: SnapshotStore): boolean {
  const c = msg.content;
  if (!Array.isArray(c)) return false;
  for (const part of c) {
    if (!part || typeof part !== "object" || !("type" in part)) continue;
    const p = part as { type: unknown; toolCallId?: unknown };
    if ((p.type === "tool-call" || p.type === "tool-result") && typeof p.toolCallId === "string") {
      if (store.get(addressKey({ by: "tool", toolCallId: p.toolCallId }))?.kind === "part") return true;
    }
  }
  return false;
}

/**
 * 打 **③ tool-reduce boundary 缓存锚**:倒序找到最新(最靠 tail)那条含"已削 tool"的消息,标记之。工具削减
 * oldest-first 单调向前,故 boundary 之前在两次工具压缩之间字节稳定 —— 一次工具压缩只延伸它、不改其前字节,
 * 缓存因此能命中到上一个 boundary(而非回落到 ②)。倒序自然命中 tool-result 消息(在其 tool-call 之后)。
 * 只在 fresh(到阈值)messages 上打;pass-through 靠 carry-forward 带回标记。无削过的 tool 则原样返回。
 */
function markLastReducedTool(messages: ModelMessage[], store: SnapshotStore): ModelMessage[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (hasReducedTool(messages[i], store)) {
      const out = messages.slice();
      out[i] = markToolBoundary(out[i]);
      return out;
    }
  }
  return messages;
}

/**
 * PREFLIGHT 入口:turn 起手,**恢复有界 checkpoint** —— load 持久 store、reconstruct 裸历史、在其上 replay(套回
 * summary + 各 part 削减态 → 折叠老 turn),并从持久 `meta:anchor` 种入跨 turn 校准锚。返回**有界 M0**(summary + 裸窗),
 * 长程下不随历史无界增长。**不 reduce/floor** —— turn 起手若仍超预算,由 step0 增量处理(它在首个模型调用前跑;
 * 见 engine)。replay 在此跑在裸源上是有意的:coverage 边界在场,`applySummary` 命中(见文件头)。
 */
export async function runPreflight(messages: AppMessage[], ctx: CompactContext): Promise<ModelMessage[]> {
  await ctx.store.load(); // replay 前必须已 load(读持久 summary + 各 part 快照 + 真实锚);幂等
  const cal = ctx.store.get(ANCHOR_KEY);
  const models = await uiMessagesToModelMessages(asUIMessages(messages));
  const parts = normalizeParts(toPartMessages(models), ctx.normalizers);
  // 持久 anchor 已包含历史；冷启动则需要估算完整对话。
  if (cal?.kind === "anchor") {
    ctx.state.seedAnchor(cal.prevRealTokens, tailUserTokens(parts));
  } else {
    const overheadTokens = ctx.budget.overhead.instructionsTokens + ctx.budget.overhead.toolsTokens;
    ctx.state.seedAnchor(overheadTokens, tokensOf(parts));
  }
  return markLeadingSummary(await toModelMessages(replay(parts, ctx.store)));
}

/**
 * STEP 入口:loop 内**每一步(含 step0)**。
 *
 * **Gate 前置(v7 优化)**:先用 anchor-based 的 `shouldCompact`(真实用量锚 + 单步增量估,**不需要 parts**)判是否
 * 到阈值。未到 → 把 carry-forward 的 `messages` **原样放行**:v7 下上一次压缩的成果已随消息流带回,前缀本就是压缩态,
 * 每步再 `toPartMessages`+`replay` 是 v6 遗留的冗余(v6 每步喂回裸历史才需要)。只有**到阈值**才付转换成本、replay 套用
 * 已存削减(含 delta 工具的预压;对已压前缀幂等)、再 `reduceToBudget` 压到预算。
 *
 * **永不超阈值**:pass-through 只在 `predicted < trigger` 时发生;而 `trigger = 0.65·wEff`,其上到硬窗口还有
 * ~35%·wEff + OUTPUT_RESERVED 的空档,远大于单步估算误差 —— 故"未到阈值放行"构造上保证发出的 prompt 仍安全在限内。
 *
 * floor 每步都可用 —— 耗尽(reduce/drop/floor 全试过仍压不到 trigger 以下)→ 抛 `ContextLengthError` 交主循环 error-recovery。
 */
export async function compactStep(
  messages: ModelMessage[],
  ctx: CompactContext,
  stepIndex: number,
  onCompactStart: () => void,
): Promise<{ messages: ModelMessage[]; savedTokens: number; compactedTokens: number | null }> {
  // 未到阈值:原样放行,零转换、零 replay(gate 是 anchor-based,onStepEnd/preflight 已备好,无需 parts)。
  if (!ctx.state.shouldCompact(ctx.budget.trigger)) {
    return { messages, savedTokens: 0, compactedTokens: null };
  }
  // 到阈值:转换 → replay(套用已存削减)→ reduceToBudget(压到预算)。
  const parts = normalizeParts(toPartMessages(messages), ctx.normalizers);
  const out = await compact(parts, ctx, onCompactStart, { assistantId: ctx.assistantId, stepIndex });
  if (out.overflowed) throw new ContextLengthError(out.tokensAfter, ctx.budget.trigger, ctx.budget.stop);
  return {
    // 到阈值这条路可能新 fold 出 summary / 新削 tool → 补 ② 和 ③ 缓存锚。未到阈值的 pass-through 返回
    // carry-forward 的 messages,标记随 providerOptions 已带回,无需重打(见 compactStep gate 前置)。
    messages: markLastReducedTool(markLeadingSummary(out.modelMessages), ctx.store),
    savedTokens: out.savedTokens,
    compactedTokens: out.compacted ? out.tokensAfter : null,
  };
}

/**
 * 压缩流水线:replay → trigger → reduce(含 floor)→ project。输入已是 reconstruct 好的 `parts`,故本函数不认消息来源。
 */
export async function compact(
  parts: PartMessage[],
  ctx: CompactContext,
  onCompactStart: () => void,
  origin?: StepAddress,
): Promise<CompactOutcome> {
  const { store, state, partReducer, summaryReducer, budget } = ctx;

  await store.load();

  const replayed = replay(parts, store);

  if (!state.shouldCompact(budget.trigger)) {
    return {
      modelMessages: await toModelMessages(replayed),
      compacted: false,
      overflowed: false,
      tokensAfter: state.predictedTokens,
      savedTokens: 0,
    };
  }

  onCompactStart();

  const predicted = state.predictedTokens;
  const result = await reduceToBudget(
    replayed,
    store,
    { partReducer, summaryReducer },
    { budget, predictedTokens: predicted, origin },
  );
  state.recordReduction(result.tokensAfter);

  const savedTokens = Math.max(0, predicted - result.tokensAfter);
  log.info("compaction.part_triggered", {
    predictedTokens: predicted, // 越线的门槛数(实测锚 + 增量;增量是估算,可能高估 → 偏早触发)
    trigger: budget.trigger,
    stop: budget.stop,
    tokensAfter: result.tokensAfter,
    savedTokens,
    overflowed: result.overflowed,
    ineffectiveCount: state.ineffectiveCount(),
  });

  return {
    modelMessages: await toModelMessages(result.parts),
    compacted: true,
    overflowed: result.overflowed,
    tokensAfter: result.tokensAfter,
    savedTokens,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// REDUCE(reduceToBudget)—— 削减机制:对**已 replay** 的 parts 最老优先削减到预算。是 compact 的削减那一步,单独成段
// (自身不认门槛 / 消息来源);注入的 reducer 契约 `ReduceDeps` 在 reducers.ts。
// ─────────────────────────────────────────────────────────────────────────────

export interface ReduceOptions {
  /** 本轮预算策略;reduce 只读 `trigger`(红线,超过即 overflowed)与 `stop`(削减目标 / hysteresis 底线)。 */
  budget: BudgetPolicy;
  /**
   * 本数组的**真实**全 prompt 尺寸(实测锚 + 增量),由调用方从 `CompactionState.predictedTokens` 传入,
   * 作为 reduce 的**起点**:`tokens` 从它起算,每削一个 part 减去该 part 的削减量 —— 于是全程停在真实空间,无需单独的 char→real 偏置,
   * 也不必在热路径上求整数组和(它已经**是**这数组的真实尺寸)。
   * 削减量按 char 估:等价于把偏置当常量近似,与门槛一致(偏保守、稍多压)。缺省(隔离路径 / 冷启 / 测试)→ 回落到裸估整数组,退化为纯 char 空间。
   * `tokensAfter` 因而与此同空间;防抖的「前」值由调用方复用同一 `predictedTokens`,故前后同空间。
   */
  predictedTokens?: number;
  /**
   * 单独削减的最小尺寸闸:`tokens` 低于它的 tool part **不作单独削减目标**(只被 floor 折叠,同 content/ephemeral)。
   * 缺省 `TOOL_PRECOMPACT_THRESHOLD` —— 与预压门槛同一条线(小工具本就不预压、reduce 必 miss,drop 它只是粗暴处置
   * 换微小收益 + 留死指针桩)。测试传 `0` 关闸,可在小尺度上验证纯削减机制。
   */
  reduceMinTokens?: number;
  /** 本步写入位置戳(盖到本轮 mint 的每条 part / summary 快照上);无 → 不盖(如直接调 reduce 的单测)。 */
  origin?: StepAddress;
}

export interface ReduceResult {
  parts: PartMessage[];
  /** reduce 后的尺寸(有 `predictedTokens` = 真实空间,缺省 = 裸估)。喂防抖 `recordReduction` 的「后」值。 */
  tokensAfter: number;
  /**
   * 削减手段**用尽**(PartReducer、drop、SummaryReducer 全试过)**仍** > `trigger`。即“试遍了还塞不下”，
   * 而非单纯"超了"—— 调用方据此上抛 `ContextLengthError`(而不是继续压)。
   */
  overflowed: boolean;
}

/**
 * 哪些 part 可被单独削减:**只有大到值得单独处置的 `tool`**(`tokens >= TOOL_PRECOMPACT_THRESHOLD`)。
 *   - **小 tool(< 门槛)不单独削减**:它低于预压门槛、从不被预压(reduce 必 miss),再对它 drop 是"最粗暴处置换
 *     微小收益、还留一行死指针桩",不值。故与 content/ephemeral 一档——只由 summary floor 一次性吞入。门槛**复用**
 *     预压那条:预压跳过与单独削减跳过同进退,不再出现"太小不压、却又被 drop"的不连贯。
 *   - `content` —— 从不单独削减(reconstruct 源是 ModelMessage、无稳定恢复指针);只由 floor 折叠。
 *   - `ephemeral` —— 从不作目标(太小,或 undroppable:reasoning/step-start/file)。
 */
function isReducible(pm: PartMessage, minTokens: number): boolean {
  return pm.address.by === "tool" && pm.tokens >= minTokens;
}

function findRawWindowStart(parts: readonly PartMessage[]): number {
  const assistantStepIndexes = [
    ...new Set(
      parts.flatMap((part) => (part.role === "assistant" && part.stepIdx !== undefined ? [part.stepIdx] : [])),
    ),
  ].sort((a, b) => a - b);
  if (assistantStepIndexes.length === 0) return parts.length;

  const protectedStepIndex = assistantStepIndexes[Math.max(0, assistantStepIndexes.length - RAW_WINDOW_STEPS)];
  const start = parts.findIndex((part) => part.stepIdx !== undefined && part.stepIdx >= protectedStepIndex);
  return start < 0 ? parts.length : start;
}

/**
 * 对**已 replay** 的 parts 做削减:先度量,再最老优先削到预算。`compact` 在 replay 与此之间插门槛(predictedTokens vs
 * trigger + 防抖),故本函数不认门槛。会拷贝输入。
 */
export async function reduceToBudget(
  replayed: PartMessage[],
  store: SnapshotStore,
  deps: ReduceDeps,
  opts: ReduceOptions,
): Promise<ReduceResult> {
  const { budget } = opts;
  // 单独削减的最小尺寸闸(缺省 = 预压门槛):低于它的小 tool 不单独削,只被 floor 折叠。
  const minReduceTokens = opts.reduceMinTokens ?? TOOL_PRECOMPACT_THRESHOLD;
  let parts = replayed.slice();

  let tokens = opts.predictedTokens ?? tokensOf(parts);

  if (tokens <= budget.trigger) return { parts, tokensAfter: tokens, overflowed: false };

  const reduced = new Set<string>();
  const writes: SnapshotWrite[] = [];

  const applyReduction = (i: number, key: string, r: PartReduction): number => {
    writes.push({ key, entry: stampPart(r.snapshot, opts.origin) });
    const rt = r.snapshot.kind === "part" ? (r.snapshot as PartSnapshot).reducedTokens : parts[i].tokens;
    const delta = rt - parts[i].tokens;
    parts[i] = { ...parts[i], part: r.part, tokens: rt };
    reduced.add(key);
    return delta;
  };

  const rawWindowStartIdx = findRawWindowStart(parts);

  const sweep = async (maxExclusive: number, stepAligned: boolean): Promise<void> => {
    for (let i = 0; i < parts.length && i < maxExclusive; i++) {
      const cur = parts[i].stepIdx;
      const atStepBoundary = cur === undefined || cur !== parts[i - 1]?.stepIdx;
      if (tokens <= budget.stop && (!stepAligned || atStepBoundary)) break;
      const pm = parts[i];
      if (!isReducible(pm, minReduceTokens)) continue;
      const key = addressKey(pm.address);
      if (reduced.has(key)) continue;
      const existing = store.get(key);
      if (existing?.kind === "part" && existing.method === "drop") continue; // 终态:已 drop
      if (existing !== undefined) continue; // 已 reduce(非 drop)→ 留给 floor 折,不重压
      const result = await deps.partReducer(pm);
      if (result === null) continue; // reduce SKIP(无 compactor / 工具 skip)
      tokens += applyReduction(i, key, result);
    }
  };

  const applySummaryFloor = async (protectFromIdx: number): Promise<boolean> => {
    if (!(tokens > budget.trigger)) return false;
    const anchorIdx = pickSummaryBoundary(parts, budget.stop, protectFromIdx);
    if (anchorIdx < 0) return false;
    const summarySource = parts.slice(0, anchorIdx + 1);
    const collapsedTokens = tokensOf(summarySource);
    const { content, reducedTokens } = await deps.summaryReducer(summarySource);
    // 仅当 summary 确实**更小**才落库 + 套用。前缀若已被 drop 成一堆小指针,mint 出的 summary 可能反而更大 ——
    // 那样套用会让 `tokens` 上涨,还把一个更差的形态持久化进 store(下个 replay 又套一遍)。宁可不 summary。
    if (reducedTokens >= collapsedTokens) return false;
    const prev = store.latestSummary() ?? null;
    const coverage = addressKey(parts[anchorIdx].address);
    writes.push({
      key: summaryKey(coverage),
      entry: {
        kind: "summary",
        content,
        coverage,
        prevKey: prev ? summaryKey(prev.coverage) : null,
        seq: (prev?.seq ?? -1) + 1,
        reducedTokens,
        ...(opts.origin ? { origin: opts.origin } : {}),
      },
    });
    // 从 `tokens` 减去 floor 这一步的削减量(被折叠前缀 char 和 − summary 尺寸),保持真实空间。
    parts = [makeSummaryPart(content, reducedTokens), ...parts.slice(anchorIdx + 1)];
    tokens -= collapsedTokens - reducedTokens;
    return true;
  };

  // ① 削裸窗之外的老 tool(step 对齐:达标后跑完当前生成再停,不劈开一次生成)。
  await sweep(rawWindowStartIdx, true);

  // ② SUMMARY FLOOR：压缩裸窗之外的老前缀，不处理最近 N 步。
  const summaryApplied = await applySummaryFloor(rawWindowStartIdx);

  if (tokens > budget.trigger) {
    await sweep(parts.length, false);
  }

  if (tokens > budget.trigger && !summaryApplied) {
    await applySummaryFloor(parts.length);
  }

  await store.putMany(writes);
  return { parts, tokensAfter: tokens, overflowed: tokens > budget.trigger };
}

/** 在受保护尾部之前选择无歧义、可跨 turn 重建的 summary 边界。 */
function pickSummaryBoundary(parts: readonly PartMessage[], keepTokens: number, protectFromIdx: number): number {
  let acc = 0;
  let tokBoundary = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    acc += parts[i].tokens;
    if (acc > keepTokens) {
      tokBoundary = i;
      break;
    }
  }
  if (tokBoundary < 0) return -1;
  // 裸窗保护:锚不得进入 [protectFromIdx, end)。搜索起点回吸到裸窗之外,谁的裸窗更大留谁
  // (token 窗口更老 → startIdx=tokBoundary;裸窗更大 → startIdx=protectFromIdx-1,只折裸窗之外)。
  const startIdx = Math.min(tokBoundary, protectFromIdx - 1);
  if (startIdx < 0) return -1; // 裸窗吃满整个上下文 → 本轮不 summary,交 BREAKTHROUGH
  // 每个 addressKey 首次出现的下标。`applySummary` 用 findIndex(首个匹配)解析 `coverage`,故 content anchor
  // 安全的充要条件是它**就是**其 key 的首次出现 —— 更早的孪生会抢走匹配(折叠错前缀);更晚的孪生落在保留尾部里
  // 无害(findIndex 到不了它)。所以这是精确判定,不只是「全局唯一」。
  const firstIndexOfKey = new Map<string, number>();
  for (let i = 0; i < parts.length; i++) {
    const k = addressKey(parts[i].address);
    if (!firstIndexOfKey.has(k)) firstIndexOfKey.set(k, i);
  }
  // 稳定寻址判定:tool 全局唯一(toolCallId);content 仅当它**就是**其 key 的首次出现(见上);ephemeral 从不合格。
  const isStable = (i: number): boolean => {
    const address = parts[i].address;
    if (address.by === "tool") return true;
    return address.by === "content" && firstIndexOfKey.get(addressKey(address)) === i;
  };
  for (let i = startIdx; i >= 0; i--) {
    if (!isStable(i)) continue;
    const m = parts[i].stepIdx;
    if (m === undefined) return i;
    let stepEnd = i;
    while (stepEnd + 1 < protectFromIdx && parts[stepEnd + 1].stepIdx === m) stepEnd++;
    if (isStable(stepEnd)) return stepEnd;
  }
  return -1;
}
