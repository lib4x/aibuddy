/**
 * Tier Ct —— 工具数据梯度压缩（状态机 §7）
 *
 * 本文件包含 Ct tier 的完整闭环：
 *   - **Live 压缩** (`compactTools`)：调用 ToolCompactor 钩子，结果写 `.compact.json` 缓存
 *   - **D1 顶层 drop** (`dropTools`)：Cs/Cr 不够时无 LLM 强 drop（同缓存 + state 写入路径）
 *   - **跨步重放** (`applyToolRestoration`)：从缓存还原 raw stepMessages 到 Rn 内已截断态
 *   - **Drop 缓存条目** (`makeDropToolCacheEntry`)：D1 用的固定 placeholder shape
 *   - **共享 leaf** (`buildCompactedToolPart`)：把 cached result 套用到 part，live↔replay byte-identical
 *
 * 候选规则（compactTools / dropTools 共享 `collectToolPartRefs`）：
 *   - 跳过已在 state.applied 的 tool（已被处理）
 *   - 跳过小工具（< T_MIN tokens）—— 占位本身约 ~150 tokens，太小没节省 ROI
 *   - 从最旧到最新（oldest-first），按各自 stop 阈值停（Ct 用 target；D1 用 budget）
 *
 * **Drop 行为差异**（Ct vs D1）：
 *   - Ct: LLM 自定义 compact 钩子，未注册 / 钩子返回 undefined → 跳过
 *   - D1: 无 LLM 调用，固定 placeholder，对所有候选必成功
 */

import { getToolName, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from "ai";

import type { CompactContext, CompactHint, CompactResult } from "@zapvol/common";

import { toolRegistry, type ToolCompactor } from "../../tools";
import { targetFromBudget } from "../budget";
import { T_MIN, TOOL_HARD_CEILING_RATIO, TOOL_KEEP_BUDGET_RATIO, TOOL_TRUNCATE_CHARS } from "../config";
import { offloadToolData, readCompactCache, writeCompactCache, type CachedCompactResult } from "../offload";
import type { CompactionDeps, ToolCompactionState } from "../types";
import { makeCompactContext, stringifyValue } from "../utils";

type ToolPart = ToolUIPart | DynamicToolUIPart;

// ============================================================================
// Live 压缩 (Ct)
// ============================================================================

/**
 * 工具压缩 LLM 调用的最大并发度。
 *
 * 超过此值的候选排队等待 —— 防止候选数 N 大时（20+）触发 rate limit / 成本尖峰。
 * 4 是经验值：兼顾延迟（候选 N → ceil(N/4) 阶段）+ 安全。
 */
const COMPACT_CONCURRENCY = 4;

/**
 * 默认压缩函数（占位） —— 用于未定义 compact 钩子的工具。
 *
 * 当前返回 undefined 表示"本次不压缩"，与"无 compact 钩子"的行为等价 —— 保留预留的调用路径，
 * 但不改变既有行为。后续会在此实现通用的 offload + 占位符 fallback，届时所有工具无论是否
 * 自定义 compact 都将至少有最小压缩保障。
 *
 * TODO(compaction): 实现默认压缩策略（初步方向：offload 完整 input/output 到沙箱，output
 * 替换为 `{ _compacted, _offloadPath, _originalSize }` 占位；input 保持不变以免破坏 schema）。
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- placeholder signature preserved for future impl
const defaultCompactor: ToolCompactor = async (_input, _output, _hint, _ctx): Promise<CompactResult | undefined> => {
  return undefined;
};

/**
 * 梯度压缩：按体积保护尾部 tool parts，其余为压缩候选。
 *
 * 保护规则（替代旧的"最近 N 个"个数保护）：
 *   - 倒序从最新 tool 开始累加体积，累计占 `budget × TOOL_KEEP_BUDGET_RATIO` 以内的免压
 *   - 单 tool 体积超过 `budget × TOOL_HARD_CEILING_RATIO` 时无论新旧一律成候选（硬顶）
 *   - 两条规则独立合取：保护区内的大 tool 也会被踢出；候选集顺序保持 oldest-first
 *
 * @param messages
 * @param deps
 * @param state
 * @param currentTokens 当前 inputTokens
 * @param budget       预算（contextWindow × BUDGET_RATIO）；hysteresis stop = budget × HYSTERESIS_TARGET_RATIO
 */
export async function compactTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: ToolCompactionState,
  currentTokens: number,
  budget: number,
): Promise<{ result: UIMessage[]; tokensAfter: number }> {
  const refs = collectToolPartRefs(messages, state.applied);
  if (refs.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 按体积圈选候选（替代旧 `refs.slice(0, refs.length - TOOL_KEEP_RECENT)`）
  // 注：硬顶 / 保护用 budget（"超过 budget × R_ceiling 永不保护"），与停止条件 target 不同
  const candidates = selectCandidatesByBudget(refs, messages, budget);
  if (candidates.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 受限并发压缩候选：全量 `Promise.all` 在候选数 N 大时会触发 LLM rate limit + 成本尖峰。
  // 改为有限并发（COMPACT_CONCURRENCY=4）。
  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;
  // hysteresis stop（状态机 §1.3 末段）：循环停止用 target 而非 budget，避免颠簸
  const target = targetFromBudget(budget);

  const parts = candidates.map((ref) => messages[ref.msgIdx].parts[ref.partIdx] as ToolPart);
  const compactedAll = await compactPartsLimitedConcurrency(parts, compactors, deps, ctx, COMPACT_CONCURRENCY);

  for (let i = 0; i < candidates.length; i++) {
    if (tokens <= target) break;

    const ref = candidates[i];
    const part = parts[i];
    const { part: compacted, tokenReduction } = compactedAll[i];
    if (compacted === part) continue;

    replacements.set(refKey(ref), compacted);
    state.applied.add(part.toolCallId);
    state.totalReduction += tokenReduction;
    tokens -= tokenReduction;
  }

  if (replacements.size === 0) return { result: messages, tokensAfter: tokens };
  return { result: applyPartReplacements(messages, replacements), tokensAfter: tokens };
}

/**
 * 简易 worker pool：固定 `concurrency` 个 worker 从待处理队列取 part 跑 compactToolPart，
 * 完成后取下一个，直到全部完成。返回结果按 parts 输入顺序排列（保 oldest-first）。
 *
 * 不在中途 short-circuit —— 全部跑完再返回。短路让上层 loop 用 break 控制（cache 命中后
 * 重放零成本，所以"哪怕前几个够用，后面的也启动了"是可接受代价）。
 */
async function compactPartsLimitedConcurrency(
  parts: readonly ToolPart[],
  compactors: Record<string, ToolCompactor>,
  deps: CompactionDeps,
  ctx: CompactContext,
  concurrency: number,
): Promise<Array<{ part: ToolPart; tokenReduction: number }>> {
  const results: Array<{ part: ToolPart; tokenReduction: number }> = new Array(parts.length);
  let nextIdx = 0;

  async function worker() {
    while (nextIdx < parts.length) {
      const i = nextIdx++;
      results[i] = await compactToolPart(parts[i], compactors, deps, ctx);
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, parts.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

/**
 * 压缩单个 tool part。
 *
 * 流程：cache 查 → offload → 调 compactor → cache 写 → 套用结果。
 * compactor 返回 undefined / 工具未注册时跳过（returns part as-is）。
 */
async function compactToolPart(
  part: ToolPart,
  compactors: Record<string, ToolCompactor>,
  deps: CompactionDeps,
  ctx: CompactContext,
): Promise<{ part: ToolPart; tokenReduction: number }> {
  const toolName = getToolName(part);
  const compactor: ToolCompactor = compactors[toolName] ?? defaultCompactor;

  // 小数据不压缩：源数据不比 LLM 摘要目标长度大 ~20% 就没压缩空间，跳过 offload + cache 开销。
  if (measurePartSize(part) < TOOL_TRUNCATE_CHARS * 1.2) {
    return { part, tokenReduction: 0 };
  }

  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  // 1. 查缓存：同一 toolCallId 只压缩一次（LLM 压缩非确定，必须缓存，
  //    否则重放会破坏 Anthropic prompt cache 的 byte-identical 约束）
  const cached = await readCompactCache(deps, part.toolCallId);
  if (cached) return applyCachedToPart(part, cached, rawInput, rawOutput);

  // 2. 落盘完整数据，供后续检索恢复
  const filePath = await offloadToolData(
    deps,
    part.toolCallId,
    JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
  );
  if (!filePath) return { part, tokenReduction: 0 };

  // 3. 调用工具自定义的 compact 钩子（同步或 async 均允许）
  const hint: CompactHint = { budget: TOOL_TRUNCATE_CHARS, level: "truncate" };
  const compactResult = await compactor(
    (rawInput ?? {}) as Record<string, unknown>,
    (rawOutput ?? {}) as Record<string, unknown>,
    hint,
    ctx,
  );

  if (!compactResult) return { part, tokenReduction: 0 };

  // 4. 写入缓存（附带落盘路径，后续从缓存恢复时也能拿到）
  const resultWithPath = { ...compactResult, _offloadPath: filePath };
  void writeCompactCache(deps, part.toolCallId, resultWithPath);

  return applyCachedToPart(part, resultWithPath, rawInput, rawOutput);
}

/**
 * 把缓存的 CompactResult 套用到 part 上 + 估算节省量。
 * Part 重建走 `buildCompactedToolPart`（live↔replay byte-identical 共享 leaf）。
 */
function applyCachedToPart(
  part: ToolPart,
  cached: CachedCompactResult,
  rawInput: unknown,
  rawOutput: unknown,
): { part: ToolPart; tokenReduction: number } {
  const compactedPart = buildCompactedToolPart(part, cached);

  const beforeSize =
    (rawInput !== undefined ? stringifyValue(rawInput).length : 0) +
    (rawOutput !== undefined ? stringifyValue(rawOutput).length : 0);
  const afterSize = measurePartSize(compactedPart);
  const tokenReduction = cached.tokenReduction ?? Math.max(0, Math.floor((beforeSize - afterSize) / 4));

  return { part: compactedPart, tokenReduction };
}

// ============================================================================
// D1 顶层 drop —— 状态机 §8.4.5 D1 expandWithDrop
// ============================================================================

/**
 * 顶层 batch drop —— Ct + Cs + Cr 都不够、临 D2 throw 前的最后一道护栏。
 *
 * 与 `compactTools` 的差异：
 *   - **无 LLM 调用**：用 `makeDropToolCacheEntry` 生成固定 placeholder（必成功、byte-identical）
 *   - **stop 用 budget 而非 target**：drop 是底线，到 budget 即放行（状态机 §8.4.5）
 *   - **不受 ToolCompactor 注册影响**：所有未被 Ct 处理的 tool 都是候选，不论是否定义 compact()
 *   - **复用 Ct 缓存机制**：写入相同的 .compact.json + 加入 state.applied，下次 step 的 replayAll
 *     直接套用相同 placeholder，跨步幂等
 */
export async function dropTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: ToolCompactionState,
  currentTokens: number,
  budget: number,
): Promise<{ result: UIMessage[]; tokensAfter: number; droppedCount: number }> {
  const refs = collectToolPartRefs(messages, state.applied);
  if (refs.length === 0) return { result: messages, tokensAfter: currentTokens, droppedCount: 0 };

  const log = deps.logger.child({ module: "tool-drop" });
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;
  let droppedCount = 0;

  for (const ref of refs) {
    if (tokens <= budget) break; // drop 是底线，到 budget 即放行（与 Ct 用 target 不同）

    const part = messages[ref.msgIdx].parts[ref.partIdx] as ToolPart;
    const sizeBefore = measurePartSize(part);

    // 落盘原 tool 数据（best-effort）—— 失败不阻断 drop，只是 placeholder 中没有恢复路径
    const hasOutput = part.state === "output-available";
    const rawInput = "input" in part ? part.input : undefined;
    const rawOutput = hasOutput ? part.output : undefined;
    const offloadPath = await offloadToolData(
      deps,
      part.toolCallId,
      JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
    );

    // 构造 drop 缓存条目（CompactResult 同 shape，下次 replayAll 直接套用）
    const cached = makeDropToolCacheEntry(part.toolCallId, offloadPath);
    void writeCompactCache(deps, part.toolCallId, cached as CachedCompactResult);

    // 套用到当前 part
    const compactedPart: ToolPart = hasOutput
      ? ({ ...part, input: cached.input, output: cached.output } as ToolPart)
      : ({ ...part, input: cached.input } as ToolPart);
    const sizeAfter = measurePartSize(compactedPart);
    const tokenReduction = Math.max(0, Math.floor((sizeBefore - sizeAfter) / 4));

    replacements.set(refKey(ref), compactedPart);
    state.applied.add(part.toolCallId);
    state.totalReduction += tokenReduction;
    tokens -= tokenReduction;
    droppedCount += 1;
  }

  if (replacements.size === 0) return { result: messages, tokensAfter: tokens, droppedCount: 0 };

  log.info("compaction.tools_dropped", {
    taskId: deps.taskId,
    droppedCount,
    tokensBefore: currentTokens,
    tokensAfter: tokens,
    reduction: currentTokens - tokens,
  });

  return { result: applyPartReplacements(messages, replacements), tokensAfter: tokens, droppedCount };
}

/**
 * 工具部件 drop 缓存条目 —— D1 batched tool drop 用。
 *
 * 形态：合法 `CachedCompactResult`（与 LLM 生成的 compact cache 同 shape）：
 *   - `input` 替换为短占位（保留 schema 必需字段会破坏 tool_use schema，所以这里只放 marker）
 *   - `output` 替换为占位 + offloadPath 提示
 *   - `_offloadPath` 引用原始数据落盘位置（如有）
 *
 * 占位文本固定 ~150-200 tokens，节省比 > 90%（替代千+ tokens 的原 tool 数据）。
 * 写入相同的 .compact.json 缓存路径，下次 step 的 replayAll 自然套用，byte-identical。
 */
export function makeDropToolCacheEntry(
  toolCallId: string,
  offloadPath: string | null,
): { input: Record<string, unknown>; output: Record<string, unknown>; _offloadPath?: string } {
  const recovery = offloadPath
    ? `Use read_file("${offloadPath}") to retrieve original tool data if needed.`
    : `Original tool data unavailable (offload write failed).`;

  return {
    // input 也压缩 —— 大型 input（如 100KB content）也会在 message 里占 budget
    input: {
      _truncated: true,
      _summary: `[INPUT TRUNCATED] Original input dropped by D1 fallback. ${recovery}`,
    },
    output: {
      _dropped: true,
      _summary:
        `[TOOL OUTPUT DROPPED] toolCallId=${toolCallId}. Context budget exceeded; ` +
        `dropped by D1 fallback. ${recovery}`,
    },
    ...(offloadPath ? { _offloadPath: offloadPath } : {}),
  };
}

// ============================================================================
// 跨步重放
// ============================================================================

/**
 * 按 toolIds 从缓存还原已截断的 tool parts。幂等 —— 同一 toolId 多次调用结果一致。
 *
 * 外部调用方（step-compactor）在每步 prepareStep 开头调用此函数，把 AI SDK
 * 重置回 raw 的 stepMessages 还原成 Rn 内已截断的状态，保证跨步 byte-identical。
 */
export async function applyToolRestoration(
  messages: UIMessage[],
  toolIds: ReadonlySet<string>,
  deps: CompactionDeps,
): Promise<UIMessage[]> {
  const next: UIMessage[] = [];
  for (const msg of messages) {
    if (msg.role !== "assistant") {
      next.push(msg);
      continue;
    }

    let changed = false;
    const newParts = await Promise.all(
      msg.parts.map(async (part) => {
        if (!isToolUIPart(part)) return part;
        if (!toolIds.has(part.toolCallId)) return part;

        const cached = await readCompactCache(deps, part.toolCallId);
        if (!cached) return part; // cache miss → 保留 raw

        changed = true;
        return buildCompactedToolPart(part, cached);
      }),
    );

    next.push(changed ? ({ ...msg, parts: newParts } as UIMessage) : msg);
  }

  return next;
}

/**
 * 把缓存的 CompactResult 套用到 tool part —— live (compactTools) 和 replay (applyToolRestoration)
 * 共享的 leaf，保证两条路径产出 byte-identical 的 part 结构（otherwise prompt cache 会
 * 在 step boundary 失效）。
 *
 * 不计算 tokenReduction —— 调用方按需自算（live 路径需要，replay 路径已有 state 记账）。
 */
export function buildCompactedToolPart(part: ToolPart, cached: CachedCompactResult): ToolPart {
  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  const offloadPath = cached._offloadPath;
  const compactedInput = cached.input ?? rawInput;
  const compactedOutput = cached.output
    ? {
        ...cached.output,
        ...(offloadPath && {
          _compacted: `Content has been compacted. Full data saved to: ${offloadPath}. Use read_file to retrieve if needed.`,
        }),
      }
    : rawOutput;

  return hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as ToolPart)
    : ({ ...part, input: compactedInput } as ToolPart);
}

// ============================================================================
// 候选筛选 + 替换 helpers（compactTools / dropTools 共用）
// ============================================================================

/** tool part 在 UIMessage 列表中的位置 */
interface ToolPartRef {
  msgIdx: number;
  partIdx: number;
}

/** 估算 tool part 的 input + output 字符总量 */
function measurePartSize(part: ToolPart): number {
  const inputSize = "input" in part ? stringifyValue(part.input).length : 0;
  const outputSize = "output" in part ? stringifyValue(part.output).length : 0;
  return inputSize + outputSize;
}

/**
 * 收集所有"未在 excludeIds 中、体积 ≥ T_MIN"的 tool part 引用（按时间序，最旧在前）。
 *
 * 共享给 compactTools / dropTools —— 候选规则与排序完全一致；唯一差异是后续处理（LLM 压缩
 * vs 固定 placeholder）和停止条件。
 *
 * 状态机 §6 候选规则：!Ct.has(toolCallId) && size(p) >= T_MIN
 * T_MIN 单位为 tokens；此处用 chars/4 近似换算（measurePartSize 返回 chars）。
 */
function collectToolPartRefs(messages: UIMessage[], excludeIds: ReadonlySet<string>): ToolPartRef[] {
  const tMinChars = T_MIN * 4;
  const refs: ToolPartRef[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") continue;
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      if (!isToolUIPart(part)) continue;
      if (excludeIds.has(part.toolCallId)) continue;
      if (measurePartSize(part) < tMinChars) continue;
      refs.push({ msgIdx, partIdx });
    }
  }
  return refs;
}

/** ToolPartRef 在 replacements Map 中的字符串键 */
function refKey(ref: ToolPartRef): string {
  return `${ref.msgIdx}:${ref.partIdx}`;
}

/**
 * 把 `replacements`（key = `${msgIdx}:${partIdx}`）应用到 messages，返回新数组。
 *
 * 仅 assistant 消息可能含 tool part；其他 role 透传。修改过的消息走 `{ ...msg, parts }`
 * 重建，未触及的消息保留原引用（reference equality 友好，避免下游不必要的 re-render / re-tokenize）。
 */
function applyPartReplacements(messages: UIMessage[], replacements: ReadonlyMap<string, ToolPart>): UIMessage[] {
  const result: UIMessage[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") {
      result.push(msg);
      continue;
    }

    let changed = false;
    const newParts = msg.parts.map((part, partIdx) => {
      const replacement = replacements.get(`${msgIdx}:${partIdx}`);
      if (replacement) {
        changed = true;
        return replacement;
      }
      return part;
    });

    result.push(changed ? ({ ...msg, parts: newParts } as UIMessage) : msg);
  }
  return result;
}

/**
 * 按体积圈选截断候选（替代旧 `TOOL_KEEP_RECENT` 个数切片）。
 *
 * 从最新 tool 倒序走：累计 size 仍在 keepBudget 内、且单 tool 未破硬顶 → 进保护集；
 * 否则（含硬顶越界、keepBudget 耗尽）→ 候选集。keepBudget 耗尽后仍继续走是为了把
 * 超硬顶的大 tool 混杂在前面的 case 也能正确归类。
 *
 * 返回的候选集保持 `refs` 原有 oldest-first 顺序 —— 外层循环依赖此顺序按 budget 停。
 */
function selectCandidatesByBudget(refs: ToolPartRef[], messages: UIMessage[], budget: number): ToolPartRef[] {
  // budget 单位是 tokens，measurePartSize 单位是 chars。chars/4≈tokens，反向即 tokens×4≈chars。
  const keepBudgetChars = Math.floor(budget * TOOL_KEEP_BUDGET_RATIO * 4);
  const hardCeilingChars = Math.floor(budget * TOOL_HARD_CEILING_RATIO * 4);

  const protectedIdx = new Set<number>();
  let protectedSize = 0;

  for (let i = refs.length - 1; i >= 0; i--) {
    const part = messages[refs[i].msgIdx].parts[refs[i].partIdx] as ToolPart;
    const size = measurePartSize(part);
    if (size > hardCeilingChars) continue; // 硬顶越界：永不保护
    if (protectedSize + size > keepBudgetChars) continue; // 保护预算耗尽：不再纳入
    protectedSize += size;
    protectedIdx.add(i);
  }

  return refs.filter((_, i) => !protectedIdx.has(i));
}
