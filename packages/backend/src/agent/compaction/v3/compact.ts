/**
 * L6 — checkpoint:装配 L1–L5 的压缩流水线。
 *
 * 两个入口 —— `compactPreflight`(turn 起手,原始历史 ui,可 mint 出 gist)与 `compactStep`(loop 内每步,
 * SDK 的 model 消息,shrink 走廉价 read-through 但不起 floor LLM)。两者的差异(消息来源 reconstruct、allowLlmFloor、跨 turn 种入、
 * 耗尽处理)各自在壳里消化;共用的流水线留在核心 `compact` 里,两侧共享同一实现 —— 杜绝漂移。
 *
 *   reconstruct (L1) → replay (L3) → [防抖门槛, L5] → reduce (L4) → project (L1)
 *
 * 防抖门槛卡在 replay 与 reduce 之间:replay 恒执行(套用已存形态),但只有 state 放行才跑 reduce ——
 * 门槛只读实测锚 + 增量(有锚 = 真实锚 + 只估增量;冷启锚 0 = 纯增量),不碰整数组裸估;低于 trigger、或触发
 * 防抖时跳过。reduce 也不重求整数组和:compact 把真实目标 `decisionTokens` 传进去当**起点**,reduce 边削边从
 * 起点减去每个 part 的削减量,全程停在真实空间 —— 故整条热路径上没有整数组裸估。
 *
 * `shrink` 与 `summarize`(FLOOR)是注入的(deps 耦合 —— 工具的 compactor / `ToolCompactor` 与
 * summarize LLM);二者在引擎构造期建好(`createToolShrinker` / `createSummarizer`)后经 ctx 穿入。
 */

import type { ModelMessage } from "ai";

import { asUIMessages, type AppMessage } from "@zapvol/common";

import { getLogger } from "../../../logger";
import { ContextLengthError } from "../../errors";
import type { BudgetPolicy } from "../budget";
import type { CompactorState } from "./compactor-state";
import { addressKey, project, toPartMessages, type PartMessage } from "./part-message";
import { drop, makeSummaryPart, replay, type ReduceDeps, type Reduction } from "./reducers";
import { ANCHOR_KEY, summaryKey, type PartSnapshot, type SnapshotStore } from "./snapshot-store";

const log = getLogger("compaction-v3");

/** 一次 checkpoint 的运行时件:快照 store / 校准状态 / 注入的 reducer / 预算。两个入口共用。 */
export interface CompactContext {
  store: SnapshotStore;
  state: CompactorState;
  /** deps 耦合的削减 reducer(注入)。null → 不可 shrink,回落到 drop。 */
  shrink: ReduceDeps["shrink"];
  /** 可选的 deps 耦合 FLOOR reducer(仅 preflight 传)。缺省 → 不 summarize;耗尽则上抛。 */
  summarize?: ReduceDeps["summarize"];
  /** 本轮预算策略;reduce 只读 trigger / stop,其余字段(wEff/overhead/buffer)不消费。 */
  budget: BudgetPolicy;
}

export interface CompactOutcome {
  modelMessages: ModelMessage[];
  /** reduce 阶段是否跑了(相对仅 replay)? */
  compacted: boolean;
  /** reduce 跑了、削减手段用尽仍压不到 trigger 以下(试遍了还塞不下)—— 由调用方上抛。 */
  exhausted: boolean;
  /** 返回消息的估算 token(replay + reduce 之后)。 */
  tokensAfter: number;
  /** 本次 reduce 削掉的 token 估算(= 起点 decision − tokensAfter);仅 replay / 未触发时为 0。 */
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
 * PREFLIGHT 入口:turn 起手,从原始历史(ui)装配本 turn 的起手消息。从上一 turn 持久化的真实锚 + 本 turn 新
 * 用户输入的估算种入(跨 turn 的「实测锚 + 只估增量」),再走共用流水线;`allowLlmFloor=true`,舍得花 LLM 跑 summarize floor。
 */
export async function compactPreflight(messages: AppMessage[], ctx: CompactContext): Promise<ModelMessage[]> {
  await ctx.store.load(); // 种入前必须已 load(读持久化的真实锚);幂等
  const cal = ctx.store.get(ANCHOR_KEY);
  const parts = toPartMessages({ kind: "ui", messages: asUIMessages(messages) });
  // 增量 = 本 turn 新用户输入(尾部 user parts);锚 = 上一 turn 末真实总量。首 turn 无持久锚 → 锚 0,
  // decision 退化为纯增量(= tailUserTokens,turn 1 无 assistant 时即整轮输入),门槛照常可判。
  ctx.state.seedAnchor(cal?.kind === "anchor" ? cal.prevRealTokens : 0, tailUserTokens(parts));

  const out = await compact(parts, ctx, true);
  return out.modelMessages;
}

/**
 * STEP 入口:loop 内每步,从 SDK 的 in-loop model 消息装配。走共用流水线;`allowLlmFloor=false`(shrink 仍走廉价
 * read-through,但不起 summarize floor 的 LLM)。耗尽(压不到 trigger 以下)→ 抛 `ContextLengthError` 交主循环 error-recovery。
 */
export async function compactStep(
  messages: ModelMessage[],
  ctx: CompactContext,
): Promise<{ messages: ModelMessage[]; savedTokens: number }> {
  const parts = toPartMessages({ kind: "model", messages });
  const out = await compact(parts, ctx, false);
  if (out.exhausted) throw new ContextLengthError(out.tokensAfter, ctx.budget.trigger, ctx.budget.stop);
  return { messages: out.modelMessages, savedTokens: out.savedTokens };
}

/**
 * 共用流水线(两个入口共享,杜绝漂移):replay → trigger → reduce → project。
 * 输入已是 reconstruct 好的 `parts`,故本函数不认消息来源。
 */
export async function compact(
  parts: PartMessage[],
  ctx: CompactContext,
  allowLlmFloor: boolean,
): Promise<CompactOutcome> {
  const { store, state, shrink, summarize, budget } = ctx;

  // 预热 replay 用的缓存(无 repo 时是 no-op;已 load 过则幂等)
  await store.load();

  // Phase 1 — REPLAY(恒执行):套用已存形态。
  const replayed = replay(parts, store);

  if (!state.shouldCompact(budget.trigger)) {
    return {
      modelMessages: await project(replayed),
      compacted: false,
      exhausted: false,
      tokensAfter: state.decisionTokens(),
      savedTokens: 0,
    };
  }

  // 门槛已放行(decision > trigger)—— 直接压。把真实目标 `decision` 传进去当 reduce 的**起点**;它边削边从起点
  // 减去每个 part 的削减量,故 compact 这侧不求整数组和。防抖的「前」值就是这个 `decision`(= reduce 内部起点,
  // 无需 reduce 再回传),「后」值取结果尺寸,二者同空间。
  const decision = state.decisionTokens();
  const result = await reduceToBudget(
    replayed,
    store,
    { shrink, summarize },
    {
      budget,
      allowLlmFloor,
      decisionTokens: decision,
    },
  );
  state.recordResult(decision, result.tokensAfter); // 防抖有效性(前后同空间对比)

  const savedTokens = Math.max(0, decision - result.tokensAfter);
  log.info("compaction.part_triggered", {
    decisionTokens: decision, // 越线的门槛数(实测锚 + 增量;增量是估算,可能高估 → 偏早触发)
    trigger: budget.trigger,
    stop: budget.stop,
    tokensAfter: result.tokensAfter,
    savedTokens,
    allowLlmFloor, // preflight(turn 起手)= true / step(loop 内)= false
    exhausted: result.exhausted,
    ineffectiveCount: state.ineffectiveCount(),
  });

  return {
    modelMessages: await project(result.parts),
    compacted: true,
    exhausted: result.exhausted,
    tokensAfter: result.tokensAfter,
    savedTokens,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// REDUCE(L4)—— 削减机制:对**已 replay** 的 parts 最老优先削减到预算。是 compact 的削减那一步,单独成段
// (自身不认门槛 / 消息来源);注入的 reducer 契约 `ReduceDeps` 在 reducers.ts。
// ─────────────────────────────────────────────────────────────────────────────

export interface ReduceOptions {
  /** 本轮预算策略;reduce 只读 `trigger`(红线,超过即 exhausted)与 `stop`(削减目标 / hysteresis 底线)。 */
  budget: BudgetPolicy;
  /**
   * 本趟是否允许阻塞在同步 LLM 上 —— **只管 summarize FLOOR**(整段前缀折叠,没法预处理,只能同步跑)。
   * `shrink` 不受此闸:它现在是廉价 read-through(读 `onToolExecutionEnd` 预处理好的压缩态,miss 回落 drop),
   * 两条路径都**恒尝试**,故此值不再门控 shrink。
   * preflight(turn 起手、非热路径)传 true:舍得花 LLM 跑 floor;step(loop 内热路径)传 false:不付 turn 中途
   * 的 LLM 延迟,削减用尽仍超则 `exhausted`,交 error-recovery 重跑 preflight。
   */
  allowLlmFloor: boolean;
  /**
   * 本数组的**真实**全 prompt 尺寸(实测锚 + 增量),由调用方从 `CompactorState.decisionTokens()` 传入,作为
   * reduce 的**起点**:`tokens` 从它起算,每削一个 part 减去该 part 的削减量 —— 于是全程停在真实空间,无需单独
   * 的 char→real 偏置,也不必在热路径上求整数组和(它已经**是**这数组的真实尺寸)。削减量按 char 估:等价于把
   * 偏置当常量近似,与门槛一致(偏保守、稍多压)。缺省(隔离路径 / 冷启 / 测试)→ 回落到裸估整数组,退化为纯
   * char 空间。`tokensAfter` 因而与此同空间;防抖的「前」值由调用方复用同一 `decisionTokens`,故前后同空间。
   */
  decisionTokens?: number;
}

export interface ReduceResult {
  parts: PartMessage[];
  /** reduce 后的尺寸(有 `decisionTokens` = 真实空间,缺省 = 裸估)。喂防抖 `recordResult` 的「后」值。 */
  tokensAfter: number;
  /**
   * 削减手段**用尽**(逐 part shrink/drop 两条腿 + summarize floor 全试过)**仍** > `trigger`。即"试遍了还塞不下",
   * 而非单纯"超了"—— 调用方据此上抛 `ContextLengthError`(而不是继续压)。
   */
  exhausted: boolean;
}

/**
 * 哪些 part 可被单独削减:
 *   - `tool`    —— 总是(可经 `view_tool_call` 恢复;toolCallId 恒在)。
 *   - `content` —— 仅当**有** turnId(可经 `view_turn` 恢复)。没有(step 源 / 进行中的轮)时,drop 它会发出
 *     误导性的「不可恢复」指针,故留裸。text part 不是 pinned 那类(pinned 的是 reasoning/tool-call),故单独
 *     drop 一个对 provider 安全。
 *   - `position` —— 从不作目标(太小,或 pinned:reasoning/step-start/file)。
 */
function isReducible(pm: PartMessage): boolean {
  if (pm.address.by === "tool") return true;
  if (pm.address.by === "content") return pm.turnId !== null;
  return false;
}

/**
 * 对**已 replay** 的 parts 做削减:先度量,再最老优先削到预算。`compact` 在 replay 与此之间插门槛(decision vs
 * trigger + 防抖),故本函数不认门槛。会拷贝输入。
 */
export async function reduceToBudget(
  replayed: PartMessage[],
  store: SnapshotStore,
  deps: ReduceDeps,
  opts: ReduceOptions,
): Promise<ReduceResult> {
  const { budget, allowLlmFloor } = opts;
  // 浅拷贝
  let parts = replayed.slice();

  // ── Phase 2
  // 有 `decisionTokens`(真实:实测锚 + 增量)就**直接拿它当起点**,不必先把整数组求一遍和。
  // 之后每削一个 part,就从起点减去该 part 的削减量(下方循环),
  // 于是全程停在真实空间,不需要单独的 char→real 偏置。削减量是 char 估:等价于把偏置当常量近似(与门槛一致，偏保守、稍多压一点)。
  // 没有 `decisionTokens`(隔离路径 / 测试)才裸估整数组,退化为纯 char 空间。
  let tokens = opts.decisionTokens ?? tokensOf(parts);

  if (tokens <= budget.trigger) return { parts, tokensAfter: tokens, exhausted: false };

  // ── Phase 3 — REDUCE 最老优先直到 ≤ stop ──────────────────────
  const reduced = new Set<string>(); // 本轮已削减的 addressKey(防 content 重复)
  // floor(summarize)只在 preflight 有。有它时,已 shrink 的 part 留给 summary 折叠;没有(step)时,必须
  // 能把该 part **升级**成 drop,否则一个仍超预算的上下文会在还有可削空间时死于 exhaustion。
  const canSummarize = allowLlmFloor && deps.summarize !== undefined;

  // 把一个 Reduction 套到 parts[i]:落库、换入削减后 part、记账,返回 token 增量(削减为负)。主循环与下方
  // preflight 兜底(升级 drop)共用,避免 drop-apply 两处重复。`parts` 是闭包变量 —— floor 重赋数组后,兜底
  // 里的调用自动作用于折叠后的新数组。
  const applyReduction = async (i: number, key: string, r: Reduction): Promise<number> => {
    await store.put(key, r.snapshot);
    const rt = r.snapshot.kind === "part" ? (r.snapshot as PartSnapshot).reducedTokens : parts[i].tokens;
    const delta = rt - parts[i].tokens;
    parts[i] = { ...parts[i], part: r.part, tokens: rt };
    reduced.add(key);
    return delta;
  };

  for (let i = 0; i < parts.length && tokens > budget.stop; i++) {
    const pm = parts[i];
    if (!isReducible(pm)) continue;
    const key = addressKey(pm.address);
    if (reduced.has(key)) continue;

    const existing = store.get(key);
    // 终态:已是 drop 指针 —— 没什么可再削。
    if (existing?.kind === "part" && existing.method === "drop") continue;

    let result: Reduction | null = null;
    if (existing === undefined) {
      // 全新 part:恒尝试 shrink(廉价 read-through;命中用预处理态,miss / 削不动则 result 留 null,下面回落 drop)。
      result = await deps.shrink(pm);
    } else if (canSummarize) {
      // 已 shrink(trim/llm)过、且有 floor:留给 summary 折叠,不重复 shrink。
      // (没有 floor 时不进这支 → result 留 null → 下面升级成 drop。)
      continue;
    }

    if (result === null) {
      // pinned part(带签名 reasoning 的轮)不可 drop —— 会弄孤思考签名。shrink(上面)安全,drop 不安全,故留裸、跳过。
      if (pm.pinned) continue;
      result = drop(pm); // 免费、无损、终极兜底
    }

    tokens += await applyReduction(i, key, result); // 从真实起点减去这个 part 的削减量(O(1);tokens 保持真实空间)
  }

  // ── FLOOR —— 逐 part 削减还不够:把最老的前缀 summarize 进推进式 summary。
  // 仅 preflight(LLM);step(无 summarize / allowLlmFloor false)则返回 exhausted,让 error-recovery 重跑 preflight。
  // 每次调用只 summarize 一次 —— 若仍超,下个 preflight summarize 更大前缀(这里不循环)。
  if (tokens > budget.trigger && allowLlmFloor && deps.summarize) {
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
        });
        // 与循环一致:从 `tokens` 减去 floor 这一步的削减量(被折叠前缀 char 和 − summary 尺寸),保持真实空间。
        parts = [makeSummaryPart(content, reducedTokens), ...parts.slice(anchorIdx + 1)];
        tokens -= collapsedTokens - reducedTokens;
      }
    }
  }

  // preflight 兜底:floor 没能压到 trigger 以下(没有可用 anchor / summary 不更小 / 折叠后尾部仍超)时,把之前
  // 为 summary 让路而跳过的「已 shrink 但仍占地」的 part 升级成 drop —— 与 step 路径同样的最后手段,避免 preflight
  // 返回超预算 prompt 只能靠 provider 拒绝兜底。只动本轮未碰过、且尚非 drop 终态的可削 part(pinned 仍不动)。
  if (canSummarize && tokens > budget.trigger) {
    for (let i = 0; i < parts.length && tokens > budget.stop; i++) {
      const pm = parts[i];
      if (!isReducible(pm) || pm.pinned) continue;
      const key = addressKey(pm.address);
      if (reduced.has(key)) continue;
      const existing = store.get(key);
      if (existing?.kind === "part" && existing.method === "drop") continue; // 已 drop 终态
      tokens += await applyReduction(i, key, drop(pm));
    }
  }

  // 收到 trigger(危险线)以下即可接受,即使没到 stop(hysteresis 死区)。
  return { parts, tokensAfter: tokens, exhausted: tokens > budget.trigger };
}

/**
 * 选 SUMMARY ANCHOR —— 最老前缀 summarize 到哪为止的边界,保留约 `keepTokens` 的近期裸窗口。
 * 从新到老累加;保留的尾部一旦超过 `keepTokens`,那个下标就是 token 边界。然后把它**回吸**到最近的**唯一且稳定寻址**的 part:
 * summary 的 `coverage` key 在日后 replay 时必须精确解析到这个位置(`applySummary` 做 `findIndex(addressKey === coverage)`,取**首个**匹配)。
 * `tool` key 全局唯一(toolCallId)。`content` key 源无关，但**非单射** —— 两个 ≥300-token 文本相同的不同 part 共用一个 `c:<hash>` key
 * —— 故 content anchor 仅当其 key 在 `parts` 中只出现一次才接受;否则 findIndex 可能匹配到更早的孪生、折叠**错的**前缀(重复/丢失裸上下文)。
 * `position` key 跨重建不可匹配。宁可再往回走,也不 mint 一个歧义边界。当一切都塞进 `keepTokens`、或 summarize
 * 区里没有唯一寻址的稳定 part 时返回 -1(安全:本轮不 summary → 调用方升级)。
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
