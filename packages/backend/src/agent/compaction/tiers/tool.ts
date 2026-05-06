/**
 * Tier Ct —— 工具数据梯度压缩。
 *
 *   compactTools           live 压缩，调 ToolCompactFn 钩子，结果写 .compact.json
 *   dropTools              D1 顶层 drop（无 LLM，固定 placeholder，必成功）
 *   applyToolRestoration   跨步重放，从缓存还原压缩态
 *   buildCompactedToolPart live↔replay 共享 leaf，保 byte-identical
 *
 * 候选规则共享：跳过已 applied + 跳过小工具（< TOOL_MIN_TOKENS）+ oldest-first；
 * stop 阈值 Ct 用 target，D1 用 budget。
 */

import { isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from "ai";

import type { CompactContext } from "@zapvol/common";

import { toolRegistry, type ToolCompactFn } from "../../tools";
import { targetFromBudget } from "../budget";
import { planToolCompaction } from "../compact-tool-part";
import { TOOL_MIN_TOKENS, TOOL_HARD_CEILING_RATIO, TOOL_KEEP_BUDGET_RATIO, TOOL_TRUNCATE_TOKENS } from "../config";
import { offloadToolData, readCompactCache, writeCompactCache, type CachedCompactResult } from "../offload";
import type { CompactionDeps, ToolCompactionState } from "../types";
import { makeCompactContext } from "../utils/messages";
import { stringifyValue } from "../utils/text";

type ToolPart = ToolUIPart | DynamicToolUIPart;

// ============================================================================
// Live 压缩 (Ct)
// ============================================================================

/** LLM 压缩并发上限——防 N 大时 rate limit / 成本尖峰。4 是延迟与安全的折中。*/
const COMPACT_CONCURRENCY = 4;

/**
 * 梯度压缩：按体积保护尾部 tool，其余为压缩候选。
 *
 *   保护：倒序从最新 tool 累加体积，累计 ≤ `budget × TOOL_KEEP_BUDGET_RATIO` 免压
 *   硬顶：单 tool > `budget × TOOL_HARD_CEILING_RATIO` 时无论新旧成候选
 * 两规则独立合取；候选集 oldest-first。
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

  // 体积圈选（硬顶 / 保护用 budget；停止条件用 target，hysteresis）
  const candidates = selectCandidatesByBudget(refs, messages, budget);
  if (candidates.length === 0) return { result: messages, tokensAfter: currentTokens };

  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;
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
  compactors: Record<string, ToolCompactFn>,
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
 * 压缩单个 tool part：planToolCompaction 前置检查 → cache 查 → offload → 调 compactor → cache 写 → 套用。
 * 任一前置检查不过 / compactor 返回 undefined → 返回原 part。
 */
async function compactToolPart(
  part: ToolPart,
  compactors: Record<string, ToolCompactFn>,
  deps: CompactionDeps,
  ctx: CompactContext,
): Promise<{ part: ToolPart; tokenReduction: number }> {
  const plan = planToolCompaction(part, compactors, TOOL_TRUNCATE_TOKENS, "truncate", deps.logger);
  if (!plan) return { part, tokenReduction: 0 };
  const { compactor, input, output, hint } = plan;

  // LLM 压缩非确定 → 必须缓存（否则重放破坏 Anthropic prompt cache byte-identical 约束）
  const cached = await readCompactCache(deps, part.toolCallId);
  if (cached) return applyCachedToPart(part, cached);

  // raw input/output 落盘以便 agent 后续 read_file 回溯
  const filePath = await offloadToolData(
    deps,
    part.toolCallId,
    JSON.stringify({ input, output }, null, 2),
  );
  if (!filePath) return { part, tokenReduction: 0 };

  const compactResult = await compactor(input, output, hint, ctx);
  if (!compactResult) return { part, tokenReduction: 0 };

  const resultWithPath = { ...compactResult, _offloadPath: filePath };
  void writeCompactCache(deps, part.toolCallId, resultWithPath);

  return applyCachedToPart(part, resultWithPath);
}

/**
 * 缓存 CompactResult 套用到 part + 估算节省（live↔replay 共享 buildCompactedToolPart leaf）。
 *
 * size diff fallback（cached.tokenReduction 缺失时启用）保留 raw undefined 与 normalized {} 的差异：
 *   state !== output-available 时 raw output 为 undefined → 0 chars，避免被空对象 "{}" 算成 2 chars。
 */
function applyCachedToPart(
  part: ToolPart,
  cached: CachedCompactResult,
): { part: ToolPart; tokenReduction: number } {
  const compactedPart = buildCompactedToolPart(part, cached);

  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;
  const beforeSize =
    (rawInput !== undefined ? stringifyValue(rawInput).length : 0) +
    (rawOutput !== undefined ? stringifyValue(rawOutput).length : 0);
  const afterSize = measurePartSize(compactedPart);
  const tokenReduction = cached.tokenReduction ?? Math.max(0, Math.floor((beforeSize - afterSize) / 4));

  return { part: compactedPart, tokenReduction };
}

// ============================================================================
// D1 顶层 drop —— Cs/Cr 不够时的最后一道护栏
// ============================================================================

/**
 * 顶层 batch drop —— Ct + Cs + Cr 都不够、临 D2 throw 前的最后一道护栏。
 *
 * 与 `compactTools` 的差异：无 LLM 调用（固定 placeholder）+ stop 用 budget +
 * 不依赖 ToolCompactFn 注册（未注册也成候选）+ 复用 Ct 缓存（跨步幂等）。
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
    if (tokens <= budget) break;

    const part = messages[ref.msgIdx].parts[ref.partIdx] as ToolPart;
    const sizeBefore = measurePartSize(part);

    // best-effort 落盘原数据；失败 → placeholder 没有恢复路径但不阻断 drop
    const hasOutput = part.state === "output-available";
    const rawInput = "input" in part ? part.input : undefined;
    const rawOutput = hasOutput ? part.output : undefined;
    const offloadPath = await offloadToolData(
      deps,
      part.toolCallId,
      JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
    );

    // CompactResult 同 shape，下次 replayAll 直接套用
    const cached = makeDropToolCacheEntry(part.toolCallId, offloadPath);
    void writeCompactCache(deps, part.toolCallId, cached as CachedCompactResult);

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
 * 工具部件 drop 缓存条目（D1 用）。占位 ~150-200 tokens，节省比 > 90%。
 * 形态同 LLM 生成的 compact cache，写入相同 .compact.json 路径，replayAll byte-identical 套用。
 */
export function makeDropToolCacheEntry(
  toolCallId: string,
  offloadPath: string | null,
): { input: Record<string, unknown>; output: Record<string, unknown>; _offloadPath?: string } {
  const recovery = offloadPath
    ? `Use read_file("${offloadPath}") to retrieve original tool data if needed.`
    : `Original tool data unavailable (offload write failed).`;

  return {
    // input 也压缩（大 input 如 100KB content 也占 budget）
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
 * 按 toolIds 从缓存还原已截断的 tool parts（幂等）。step-compactor 每步前置调用，
 * 把 AI SDK 重置回 raw 的 stepMessages 还原成 Rn 末状态，保跨步 byte-identical。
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
 * 把缓存的 CompactResult 套用到 tool part——live + replay 共享 leaf，保 byte-identical
 * （否则 prompt cache 在 step 边界失效）。不算 tokenReduction，调用方按需自算。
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
 * 收集 oldest-first 候选：!excludeIds.has(toolCallId) && size ≥ TOOL_MIN_TOKENS。
 * compactTools / dropTools 共享，仅后续处理与停止条件不同。
 *
 * TOOL_MIN_TOKENS 单位 tokens；此处用 chars/4 近似换算。
 */
function collectToolPartRefs(messages: UIMessage[], excludeIds: ReadonlySet<string>): ToolPartRef[] {
  const tMinChars = TOOL_MIN_TOKENS * 4;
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
 * 应用 replacements（key = `${msgIdx}:${partIdx}`）到 messages。
 * 未触及的消息保留原引用（reference equality 友好，避免下游 re-render / re-tokenize）。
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
 * 按体积圈选候选：倒序累加 size，在 keepBudget 内且未破硬顶 → 保护集；其余 → 候选集。
 * keepBudget 耗尽后继续走，让前面的硬顶越界 tool 也能正确归类。返回保持 oldest-first。
 */
function selectCandidatesByBudget(refs: ToolPartRef[], messages: UIMessage[], budget: number): ToolPartRef[] {
  // budget tokens、measurePartSize chars；chars ≈ tokens × 4
  const keepBudgetChars = Math.floor(budget * TOOL_KEEP_BUDGET_RATIO * 4);
  const hardCeilingChars = Math.floor(budget * TOOL_HARD_CEILING_RATIO * 4);

  const protectedIdx = new Set<number>();
  let protectedSize = 0;

  for (let i = refs.length - 1; i >= 0; i--) {
    const part = messages[refs[i].msgIdx].parts[refs[i].partIdx] as ToolPart;
    const size = measurePartSize(part);
    if (size > hardCeilingChars) continue; // 硬顶越界：永不保护
    if (protectedSize + size > keepBudgetChars) continue;
    protectedSize += size;
    protectedIdx.add(i);
  }

  return refs.filter((_, i) => !protectedIdx.has(i));
}
