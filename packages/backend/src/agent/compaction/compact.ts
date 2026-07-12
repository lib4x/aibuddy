/**
 * L6 — checkpoint:装配 L1–L5 的压缩流水线。
 *
 *   - `runPreflight`(turn 起手,源 ui):**恢复有界 checkpoint** —— load store、reconstruct(ui)、在裸历史上
 *     replay(套回持久 summary + 各 part 削减态 → 折叠老 turn)、种入跨 turn 锚。**不 reduce/floor**(见下)。
 *   - `compactStep`(loop 内**每一步含 step0**,源 model):走压缩入口 `compact`。turn 起手若仍超预算,由 step0 增量
 *     reduce(它在首个模型调用前跑)。floor 每步都可用;耗尽 → 抛 `ContextLengthError`。
 *
 * **为什么 preflight 只 replay、reduce 留给 step(长程有界)**:preflight 的 replay 跑在**裸全量历史**上 —— coverage
 * 边界与完整 `toolCallId` 都在场,`applySummary` 命中、把老 turn 折进 summary。这把进入 step 的 M0 收敛成
 * 「summary + 近窗」,**不随历史无界增长**(长程关键)。step 的 `compact` 会
 * 在已折叠的 M0 上再跑一次 replay:coverage 边界已折进 summary、不在 parts 里 —— `applySummary` 靠 `isSummaryAlreadyApplied`
 * 认出「头部已是本 summary 物化的 Task Context 块」→ 幂等空操作(不 warn、不重折);裸尾巴上的新工具照常按 toolCallId 套用、
 * reduce 只削这一 turn 的新增长。
 *
 *   preflight:replay (L3) → project (L1)                                        # 恢复有界 checkpoint,不 reduce
 *   compact  :replay (L3) → [防抖门槛, L5] → reduce (L4,含 floor)→ project (L1)  # step 每步(含 step0)
 *
 * 防抖门槛卡在 replay 与 reduce 之间:replay 恒执行(套用已存形态),但只有 state 放行才跑 reduce ——
 * 门槛只读实测锚 + 增量(有锚 = 真实锚 + 只估尾部增量;冷启 = 固定 overhead 锚 + 整段对话估),不碰整数组裸估;低于 trigger、或触发
 * 防抖时跳过。reduce 也不重求整数组和:compact 把真实目标 `predictedTokens` 传进去当**起点**,reduce 边削边从
 * 起点减去每个 part 的削减量,全程停在真实空间。
 *
 * `shrink` 与 `summarize`(FLOOR)是注入的(deps 耦合 —— 工具的 compactor / `ToolCompactor` 与 summarize LLM);
 * 二者在引擎构造期建好(`createToolShrinker` / `createSummarizer`)后经 ctx 穿入。**floor 每步都可用**(不再有
 * `allowLlmFloor` 闸):超预算就地 summarize,而不是"抛错 → 重跑整轮"。`ContextLengthError` 从此只表示"连 floor
 * 都塞不下"的真·硬限。
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type AppMessage } from "@zapvol/common";

import { getLogger } from "../../logger";
import { ContextLengthError } from "../errors";
import type { ToolNormalizeFn } from "../tools";
import type { BudgetPolicy } from "./budget";
import type { CompactorState } from "./compactor-state";
import { TOOL_PRECOMPACT_THRESHOLD } from "./config";
import { normalizeHitlParts } from "./normalize-hitl";
import { addressKey, project, toPartMessages, type PartMessage } from "./part-message";
import { makeSummaryPart, replay, type ReduceDeps, type Reduction } from "./reducers";
import {
  ANCHOR_KEY,
  summaryKey,
  type PartSnapshot,
  type SnapshotEntry,
  type SnapshotStore,
  type StepAddress,
} from "./snapshot-store";
import { toModelMessages } from "./utils/messages";

const log = getLogger("compaction");

/** 一次 checkpoint 的运行时件:快照 store / 校准状态 / 注入的 reducer / 预算。两个入口共用。 */
export interface CompactContext {
  store: SnapshotStore;
  state: CompactorState;
  /** deps 耦合的削减 reducer(注入)。null → 不可 shrink,回落到 drop。 */
  shrink: ReduceDeps["shrink"];
  /** deps 耦合的 FLOOR reducer(引擎恒注入)。缺省(隔离路径 / 测试无 summarizer)→ 不 summarize,削尽仍超则耗尽上抛。 */
  summarize?: ReduceDeps["summarize"];
  /** 本轮预算策略;reduce 只读 trigger / stop,其余字段(wEff/overhead/buffer)不消费。 */
  budget: BudgetPolicy;
  /** HITL 归一化器(引擎构造期从 `toolRegistry.getNormalizers()` 取一次)。缺省 → 不归一化(隔离路径 / 测试)。 */
  normalizers?: Record<string, ToolNormalizeFn>;
  /**
   * 本轮 assistant 消息 id(引擎构造期注入;隔离路径 / 无 assistantId 时省略 → 快照不盖位置戳)。与下方 mutable
   * `stepIndex` 合成 `StepAddress` 盖到每条 reduce 快照上,供 admin 逐步对齐(见 snapshot-store 的 StepAddress)。
   */
  assistantId?: string;
  /** 当前步序(engine 的 `apply` 每步写入;= prepareStep 的 `steps.length`,与 task_step_info.stepIndex 同源)。 */
  stepIndex?: number;
}

/** 合成本步写入位置(仅当 assistantId + stepIndex 都在);隔离路径 → undefined,不盖章。 */
function stepAddressOf(ctx: CompactContext): StepAddress | undefined {
  return ctx.assistantId != null && ctx.stepIndex != null
    ? { assistantId: ctx.assistantId, stepIndex: ctx.stepIndex }
    : undefined;
}

/** 给 part 快照盖写入位置戳(只盖 part;summary 在 mint 处自带)。无位置 → 原样返回。 */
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

/**
 * PREFLIGHT 入口:turn 起手,**恢复有界 checkpoint** —— load 持久 store、reconstruct 裸历史、在其上 replay(套回
 * summary + 各 part 削减态 → 折叠老 turn),并从持久 `meta:anchor` 种入跨 turn 校准锚。返回**有界 M0**(summary + 近窗),
 * 长程下不随历史无界增长。**不 reduce/floor** —— turn 起手若仍超预算,由 step0 增量处理(它在首个模型调用前跑;
 * 见 engine)。replay 在此跑在裸源上是有意的:coverage 边界在场,`applySummary` 命中(见文件头)。
 */
export async function runPreflight(messages: AppMessage[], ctx: CompactContext): Promise<ModelMessage[]> {
  await ctx.store.load(); // replay 前必须已 load(读持久 summary + 各 part 快照 + 真实锚);幂等
  const cal = ctx.store.get(ANCHOR_KEY);
  // ui → ModelMessage(`toModelMessages`:SDK 剥掉 UI-only 噪音 + 处理未完成 tool / 沙箱文件 part)→ 摊平成裸 parts。
  const models = await toModelMessages(asUIMessages(messages));
  // 归一化:已完成的 HITL 交互(ask_user_question / confirm)→ role=user 文本(无条件,先于 replay/reduce)。
  const parts = normalizeHitlParts(toPartMessages(models), ctx.normalizers);
  // 种锚,两支口径不同:
  // - warm(有持久锚):锚 = 上一 turn 末实测总量(inputTokens+output,已含 overhead + 尾部之前的全部历史),
  //   增量 = 本 turn 新用户输入(仅尾部 —— 锚已涵盖其前一切,不受 replay 折叠前缀影响)。
  // - cold(无锚):无实测基线,增量**不能只取尾部**(会漏掉尾部之前的历史)→ 增量 = 整段对话 `tokensOf(parts)`,
  //   锚只种固定 overhead(system+tools,不在 parts 里)。predicted = overhead + 整段对话 ≈ step0 真实 input。
  //   引擎恒有种入、不回落 agent-loop 的 `overhead + 全量估` 兜底(那只在 predictedTokens=null 时触发),故在此补齐。
  if (cal?.kind === "anchor") {
    ctx.state.seedAnchor(cal.prevRealTokens, tailUserTokens(parts));
  } else {
    const overheadTokens = ctx.budget.overhead.instructionsTokens + ctx.budget.overhead.toolsTokens;
    ctx.state.seedAnchor(overheadTokens, tokensOf(parts));
  }
  // 恢复 checkpoint:在裸全量历史上 replay(coverage 在场 → 折叠老 turn + 套回各 part 削减态)→ 有界 M0。
  return project(replay(parts, ctx.store));
}

/**
 * STEP 入口:loop 内**每一步(含 step0)**,从 SDK 的 in-loop model 消息装配,走**唯一**的 `compact` 流水线。
 * turn 起手那次压缩也在这里(step0 —— 收 preflight 的裸 M0,首个模型调用前压它)。floor 每步都可用 —— 耗尽
 * (shrink/drop/floor 全试过仍压不到 trigger 以下)→ 抛 `ContextLengthError` 交主循环 error-recovery。
 */
export async function compactStep(
  messages: ModelMessage[],
  ctx: CompactContext,
): Promise<{ messages: ModelMessage[]; savedTokens: number; compactedTokens: number | null }> {
  const parts = normalizeHitlParts(toPartMessages(messages), ctx.normalizers);
  const out = await compact(parts, ctx);
  if (out.overflowed) throw new ContextLengthError(out.tokensAfter, ctx.budget.trigger, ctx.budget.stop);
  return {
    messages: out.modelMessages,
    savedTokens: out.savedTokens,
    compactedTokens: out.compacted ? out.tokensAfter : null,
  };
}

/**
 * 压缩流水线:replay → trigger → reduce(含 floor)→ project。输入已是 reconstruct 好的 `parts`,故本函数不认消息来源。
 */
export async function compact(parts: PartMessage[], ctx: CompactContext): Promise<CompactOutcome> {
  const { store, state, shrink, summarize, budget } = ctx;

  // 预热 replay 用的缓存(无 repo 时是 no-op;已 load 过则幂等)
  await store.load();

  // Phase 1 — REPLAY(恒执行):套用已存形态。
  const replayed = replay(parts, store);

  // 压缩门控
  if (!state.shouldCompact(budget.trigger)) {
    return {
      modelMessages: await project(replayed),
      compacted: false,
      overflowed: false,
      tokensAfter: state.predictedTokens,
      savedTokens: 0,
    };
  }

  // 把真实目标 `predicted` 传进去当 reduce 的**起点**;
  // 它边削边从起点减去每个 part 的削减量,故 compact 这侧不求整数组和。
  const predicted = state.predictedTokens;
  const result = await reduceToBudget(
    replayed,
    store,
    { shrink, summarize },
    { budget, predictedTokens: predicted, origin: stepAddressOf(ctx) },
  );
  // 防抖有效性:只喂落点尺寸,「前」值由 state 自取自己的 predictedTokens(= 上面的 predicted,同空间)。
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
    modelMessages: await project(result.parts),
    compacted: true,
    overflowed: result.overflowed,
    tokensAfter: result.tokensAfter,
    savedTokens,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// REDUCE(L4)—— 削减机制:对**已 replay** 的 parts 最老优先削减到预算。是 compact 的削减那一步,单独成段
// (自身不认门槛 / 消息来源);注入的 reducer 契约 `ReduceDeps` 在 reducers.ts。
// ─────────────────────────────────────────────────────────────────────────────

export interface ReduceOptions {
  /** 本轮预算策略;reduce 只读 `trigger`(红线,超过即 overflowed)与 `stop`(削减目标 / hysteresis 底线)。 */
  budget: BudgetPolicy;
  /**
   * 本数组的**真实**全 prompt 尺寸(实测锚 + 增量),由调用方从 `CompactorState.predictedTokens` 传入,
   * 作为 reduce 的**起点**:`tokens` 从它起算,每削一个 part 减去该 part 的削减量 —— 于是全程停在真实空间,无需单独的 char→real 偏置,
   * 也不必在热路径上求整数组和(它已经**是**这数组的真实尺寸)。
   * 削减量按 char 估:等价于把偏置当常量近似,与门槛一致(偏保守、稍多压)。缺省(隔离路径 / 冷启 / 测试)→ 回落到裸估整数组,退化为纯 char 空间。
   * `tokensAfter` 因而与此同空间;防抖的「前」值由调用方复用同一 `predictedTokens`,故前后同空间。
   */
  predictedTokens?: number;
  /**
   * 单独削减的最小尺寸闸:`tokens` 低于它的 tool part **不作单独削减目标**(只被 floor 折叠,同 content/ephemeral)。
   * 缺省 `TOOL_PRECOMPACT_THRESHOLD` —— 与预压门槛同一条线(小工具本就不预压、shrink 必 miss,drop 它只是粗暴处置
   * 换微小收益 + 留死指针桩)。测试传 `0` 关闸,可在小尺度上验证纯削减机制。
   */
  reduceMinTokens?: number;
  /** 本步写入位置戳(盖到本轮 mint 的每条 part / summary 快照上);无 → 不盖(隔离路径 / 无 assistantId)。 */
  origin?: StepAddress;
}

export interface ReduceResult {
  parts: PartMessage[];
  /** reduce 后的尺寸(有 `predictedTokens` = 真实空间,缺省 = 裸估)。喂防抖 `recordReduction` 的「后」值。 */
  tokensAfter: number;
  /**
   * 削减手段**用尽**(逐 part shrink/drop 两条腿 + summarize floor 全试过)**仍** > `trigger`。即"试遍了还塞不下",
   * 而非单纯"超了"—— 调用方据此上抛 `ContextLengthError`(而不是继续压)。
   */
  overflowed: boolean;
}

/**
 * 哪些 part 可被单独削减:**只有大到值得单独处置的 `tool`**(`tokens >= TOOL_PRECOMPACT_THRESHOLD`)。
 *   - **小 tool(< 门槛)不单独削减**:它低于预压门槛、从不被预压(shrink 必 miss),再对它 drop 是"最粗暴处置换
 *     微小收益、还留一行死指针桩",不值。故与 content/ephemeral 一档——只由 summary floor 一次性吞入。门槛**复用**
 *     预压那条:预压跳过与单独削减跳过同进退,不再出现"太小不压、却又被 drop"的不连贯。
 *   - `content` —— 从不单独削减(reconstruct 源是 ModelMessage、无稳定恢复指针);只由 floor 折叠。
 *   - `ephemeral` —— 从不作目标(太小,或 undroppable:reasoning/step-start/file)。
 */
function isReducible(pm: PartMessage, minTokens: number): boolean {
  return pm.address.by === "tool" && pm.tokens >= minTokens;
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
  // ── Phase 1
  // 浅拷贝
  let parts = replayed.slice();

  // ── Phase 2
  // 有 `predictedTokens`(真实:实测锚 + 增量)就**直接拿它当起点**,不必先把整数组求一遍和。
  // 之后每削一个 part,就从起点减去该 part 的削减量(下方循环),
  // 于是全程停在真实空间,不需要单独的 char→real 偏置。削减量是 char 估:等价于把偏置当常量近似(与门槛一致，偏保守、稍多压一点)。
  // 没有 `predictedTokens`(隔离路径 / 测试)才裸估整数组,退化为纯 char 空间。
  let tokens = opts.predictedTokens ?? tokensOf(parts);

  if (tokens <= budget.trigger) return { parts, tokensAfter: tokens, overflowed: false };

  // ── Phase 3 — REDUCE 最老优先直到 ≤ stop ──────────────────────
  const reduced = new Set<string>(); // 本轮已削减的 addressKey(防 content 重复)
  // 有 floor(summarize)时,已 shrink 的 part 留给 summary 折叠;没有(隔离路径 / 无 summarizer)时,必须能把该
  // part **升级**成 drop,否则一个仍超预算的上下文会在还有可削空间时死于 overflow。
  const canSummarize = deps.summarize !== undefined;

  // 把一个 Reduction 套到 parts[i]:落库、换入削减后 part、记账,返回 token 增量(削减为负)。主循环与下方
  // preflight 兜底(升级 drop)共用,避免 drop-apply 两处重复。`parts` 是闭包变量 —— floor 重赋数组后,兜底
  // 里的调用自动作用于折叠后的新数组。
  const applyReduction = async (i: number, key: string, r: Reduction): Promise<number> => {
    await store.put(key, stampPart(r.snapshot, opts.origin));
    const rt = r.snapshot.kind === "part" ? (r.snapshot as PartSnapshot).reducedTokens : parts[i].tokens;
    const delta = rt - parts[i].tokens;
    parts[i] = { ...parts[i], part: r.part, tokens: rt };
    reduced.add(key);
    return delta;
  };

  for (let i = 0; i < parts.length && tokens > budget.stop; i++) {
    const pm = parts[i];
    if (!isReducible(pm, minReduceTokens)) continue;
    const key = addressKey(pm.address);
    if (reduced.has(key)) continue;

    const existing = store.get(key);
    // 终态:已是 drop 指针 —— 没什么可再削。
    if (existing?.kind === "part" && existing.method === "drop") continue;

    // shrink 命中工具预处理好的削减态(trim / llm,或工具显式 drop —— 见 kind);miss(无 compactor / 太小 /
    // 工具返回 skip)→ null → **SKIP**:不动这个 part。**不再框架兜底 drop** —— fold(summary)是唯一地板,
    // 会连它一起收(见文件尾 FLOOR)。drop 只来自工具 compact() 的显式 `kind:"drop"`,不由压缩层擅自决定。
    let result: Reduction | null = null;
    if (existing === undefined) {
      result = await deps.shrink(pm);
    } else if (canSummarize) {
      continue; // 已 shrink 过、有 floor:留给 summary 折叠,不重复
    }
    if (result === null) continue; // SKIP

    tokens += await applyReduction(i, key, result); // 从真实起点减去这个 part 的削减量(O(1);tokens 保持真实空间)
  }

  // ── FLOOR —— 逐 part 削减还不够:把最老的前缀 summarize 进推进式 summary(同步 LLM,每步都可用)。
  // 无 summarizer(隔离路径)则跳过 → 削尽仍超即 overflowed。
  // 每次调用只 summarize 一次 —— 若仍超,下个 checkpoint summarize 更大前缀(这里不循环)。
  if (tokens > budget.trigger && deps.summarize) {
    const anchorIdx = pickSummaryAnchor(parts, budget.stop);
    if (anchorIdx >= 0) {
      const covered = parts.slice(0, anchorIdx + 1);
      const collapsedTokens = tokensOf(covered);
      const { content, reducedTokens } = await deps.summarize(covered);
      // 仅当 summary 确实**更小**才落库 + 套用。前缀若已被 drop 成一堆小指针,mint 出的 summary 可能反而更大 ——
      // 那样套用会让 `tokens` 上涨,还把一个更差的形态持久化进 store(下个 replay 又套一遍)。宁可不 summary。
      if (reducedTokens < collapsedTokens) {
        const prev = store.latestSummary() ?? null;
        const coverage = addressKey(parts[anchorIdx].address);
        await store.put(summaryKey(coverage), {
          kind: "summary",
          content,
          coverage,
          prevKey: prev ? summaryKey(prev.coverage) : null,
          seq: (prev?.seq ?? -1) + 1,
          reducedTokens,
          ...(opts.origin ? { origin: opts.origin } : {}),
        });
        // 与循环一致:从 `tokens` 减去 floor 这一步的削减量(被折叠前缀 char 和 − summary 尺寸),保持真实空间。
        parts = [makeSummaryPart(content, reducedTokens), ...parts.slice(anchorIdx + 1)];
        tokens -= collapsedTokens - reducedTokens;
      }
    }
  }

  // 无框架兜底 drop —— fold 是唯一地板(见上)。fold 都压不下(无 summarizer / 无稳定锚 / summary 不更小)才 overflowed,
  // 由调用方抛 ContextLengthError 交 error-recovery。收到 trigger(危险线)以下即接受,即使没到 stop(hysteresis 死区)。
  return { parts, tokensAfter: tokens, overflowed: tokens > budget.trigger };
}

/**
 * 选 SUMMARY ANCHOR —— 最老前缀 summarize 到哪为止的边界,保留约 `keepTokens` 的近期裸窗口。
 * 从新到老累加;保留的尾部一旦超过 `keepTokens`,那个下标就是 token 边界。然后把它**回吸**到最近的**唯一且稳定寻址**的 part:
 * summary 的 `coverage` key 在日后 replay 时必须精确解析到这个位置(`applySummary` 做 `findIndex(addressKey === coverage)`,取**首个**匹配)。
 * `tool` key 全局唯一(toolCallId)。
 * `content` key 源无关，但**非单射** —— 两个 ≥300-token 文本相同的不同 part 共用一个 `c:<hash>` key
 *  —— 故 content anchor 仅当其 key 在 `parts` 中只出现一次才接受;否则 findIndex 可能匹配到更早的孪生、折叠**错的**前缀(重复/丢失裸上下文)。
 * `ephemeral` key 跨重建不可匹配。宁可再往回走,也不 mint 一个歧义边界。
 * 当一切都塞进 `keepTokens`、或 summarize 区里没有唯一寻址的稳定 part 时返回 -1(安全:本轮不 summary → 调用方升级)。
 */
function pickSummaryAnchor(parts: readonly PartMessage[], keepTokens: number): number {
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
  // 每个 addressKey 首次出现的下标。`applySummary` 用 findIndex(首个匹配)解析 `coverage`,故 content anchor
  // 安全的充要条件是它**就是**其 key 的首次出现 —— 更早的孪生会抢走匹配(折叠错前缀);更晚的孪生落在保留尾部里
  // 无害(findIndex 到不了它)。所以这是精确判定,不只是「全局唯一」。
  const firstIndexOfKey = new Map<string, number>();
  for (let i = 0; i < parts.length; i++) {
    const k = addressKey(parts[i].address);
    if (!firstIndexOfKey.has(k)) firstIndexOfKey.set(k, i);
  }
  for (let i = tokBoundary; i >= 0; i--) {
    const address = parts[i].address;
    if (address.by === "tool") return i; // 按 toolCallId 全局唯一
    if (address.by === "content" && firstIndexOfKey.get(addressKey(address)) === i) return i; // 首次出现
  }
  return -1;
}
