/**
 * Tier Ct —— 工具数据梯度压缩。v2 设计:in-memory toolMap 单一数据源,无沙箱 cache。
 *
 *   compactTools           live 压缩,调 ToolCompactFn 钩子,结果写 state.compactedParts Map
 *   dropTools              D1 顶层 drop(无 LLM,固定 placeholder,必成功)
 *   applyToolRestoration   跨步重放,从 state.compactedParts Map 还原
 *   buildCompactedToolPart live↔replay 共享 leaf,保 byte-identical
 *
 * 候选规则共享:跳过 already in compactedParts + 跳过小工具(< TOOL_MIN_TOKENS)+ oldest-first;
 * stop 阈值 Ct 用 target,D1 用 budget。
 *
 * 沙箱仅留 raw input/output offload(`{toolCallId}.json`),供 agent `read_file` 回溯;
 * `.compact.json` cache 路径已删除。HITL pause 跨 loop 通过 task.metadata.inProgressRound
 * 序列化 toolMap;round 自然完成时清空(不跨 round 持久化)。
 */

import { getToolName, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from "ai";

import { toolRegistry, type ToolCompactFn } from "../tools";
import type { CompactContext, CompactHint, CompactResult as ToolCompactResult } from "../tools/types";
import { TOOL_HARD_CEILING_RATIO, TOOL_KEEP_BUDGET_RATIO, TOOL_MIN_TOKENS, TOOL_TRUNCATE_TOKENS } from "./config";
import { offloadToolData } from "./offload";
import type { CompactionDeps, ToolCompaction } from "./types";
import { estimateTokens, makeCompactContext } from "./utils/messages";
import { stringifyValue } from "./utils/text";

type ToolPart = ToolUIPart | DynamicToolUIPart;

/** CompactResult + 沙箱 offload 路径(供 buildCompactedToolPart inline 提示 read_file 路径) */
type CompactWithPath = ToolCompactResult & { _offloadPath?: string };

// ============================================================================
// 压缩前置规划(Ct + Cr 共享)
// ============================================================================

export interface ToolCompactionPlan {
  /** 工具的 compact 钩子(已确认非空) */
  compactor: ToolCompactFn;
  /** 标准化后的 input(原 nullish 已 ?? {}) */
  input: Record<string, unknown>;
  /** 标准化后的 output(state !== "output-available" 时为 {}) */
  output: Record<string, unknown>;
  /** 压缩 hint({ budget, level };budget 是 tokens) */
  hint: CompactHint;
  /** 压缩前的 raw input + output token 估算(estimateTokens,含 image/file 固定开销) */
  rawTokens: number;
}

/**
 * 检查并规划一次 tool 压缩调用 —— Ct (per-step 主压) + Cr (round 末预生成) 共享的前置 phase。
 *
 * 集中"调 compactor 之前的确定性检查 + 入参标准化":
 *   1. 工具是否有注册 compactor(无则 `logger.warn` + 返回 null,不做默认 fallback)
 *   2. raw input / output 提取(state-aware:非 output-available 时 output 为 {})
 *   3. size guard:rawTokens ≥ budget × 1.2 才有压缩余地
 *
 * 任一检查不过返回 null,调用方原样保留 part;通过则返回 ToolCompactionPlan,调用方据此叠加各自的
 * 副作用层(cache / offload / 结果套用)—— 这些故意留给 caller,因为 Ct/Cr 在副作用层的设计意图不同。
 *
 * @param part         待压缩的 tool UIPart
 * @param compactors   工具注册表的 compact 钩子映射(一般来自 `toolRegistry.getCompactors()`)
 * @param budget       hint.budget(tokens 单位);同时用作 size guard 阈值(rawTokens ≥ budget × 1.2)
 * @param level        hint.level("truncate" 走 Ct 窄预算 / "summary" 走 Cr 宽预算)
 * @param logger       未注册 compactor 时的 warn 日志输出
 */
export function planToolCompaction(
  part: ToolPart,
  compactors: Record<string, ToolCompactFn>,
  budget: number,
  level: CompactHint["level"],
  logger: CompactionDeps["logger"],
): ToolCompactionPlan | null {
  const toolName = getToolName(part);
  const compactor = compactors[toolName];
  if (!compactor) {
    logger.warn("compaction.tool_compactor_missing", { toolName, toolCallId: part.toolCallId });
    return null;
  }

  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  // size guard 用 estimateTokens(项目标准 token 度量,自动处理 image/file 固定开销);
  // raw 值缺失贡献 0,避免下方 `?? {}` 标准化后被空对象 "{}" 虚增。
  const rawInputTokens = rawInput === undefined ? 0 : estimateTokens(rawInput as Record<string, unknown>);
  const rawOutputTokens = rawOutput === undefined ? 0 : estimateTokens(rawOutput as Record<string, unknown>);
  const rawTokens = rawInputTokens + rawOutputTokens;
  if (rawTokens < budget * 1.2) return null;

  // 标准化只为满足 ToolCompactFn 的 Record<string, unknown> 签名(在 @zapvol/common 写死)
  const input = (rawInput ?? {}) as Record<string, unknown>;
  const output = (rawOutput ?? {}) as Record<string, unknown>;

  return { compactor, input, output, hint: { budget, level }, rawTokens };
}

// ============================================================================
// Live 压缩 (Ct)
// ============================================================================

/** LLM 压缩并发上限——防 N 大时 rate limit / 成本尖峰。4 是延迟与安全的折中。*/
const COMPACT_CONCURRENCY = 4;

/**
 * 梯度压缩:按体积保护尾部 tool,其余为压缩候选。
 *
 *   保护:倒序从最新 tool 累加体积,累计 ≤ `trigger × TOOL_KEEP_BUDGET_RATIO` 免压
 *   硬顶:单 tool > `trigger × TOOL_HARD_CEILING_RATIO` 时无论新旧成候选
 * 两规则独立合取;候选集 oldest-first。压缩结果写 state.compactedParts Map(单一数据源)。
 *
 * `trigger` 用于"保护/硬顶"比例的基准;`stop` 用作 hysteresis 停止条件(压到 stop 即跳出)。
 */
export async function compactTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: ToolCompaction,
  currentTokens: number,
  trigger: number,
  stop: number,
): Promise<{ result: UIMessage[]; tokensAfter: number }> {
  const refs = collectToolPartRefs(messages, state.compactedParts);
  if (refs.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 体积圈选(硬顶 / 保护比例用 trigger;停止条件用 stop,hysteresis)
  const candidates = selectCandidatesByBudget(refs, messages, trigger);
  if (candidates.length === 0) return { result: messages, tokensAfter: currentTokens };

  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;

  const parts = candidates.map((ref) => messages[ref.msgIdx].parts[ref.partIdx] as ToolPart);
  const compactedAll = await compactPartsLimitedConcurrency(parts, compactors, deps, ctx, COMPACT_CONCURRENCY);

  for (let i = 0; i < candidates.length; i++) {
    if (tokens <= stop) break;

    const ref = candidates[i];
    const part = parts[i];
    const { part: compacted, tokenReduction } = compactedAll[i];
    if (compacted === part) continue;

    replacements.set(refKey(ref), compacted);
    state.compactedParts.set(part.toolCallId, compacted);
    state.totalReduction += tokenReduction;
    tokens -= tokenReduction;
  }

  if (replacements.size === 0) return { result: messages, tokensAfter: tokens };
  return { result: applyPartReplacements(messages, replacements), tokensAfter: tokens };
}

/**
 * 简易 worker pool:固定 `concurrency` 个 worker 从待处理队列取 part 跑 compactToolPart,
 * 完成后取下一个,直到全部完成。返回结果按 parts 输入顺序排列(保 oldest-first)。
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
 * 压缩单个 tool part:planToolCompaction 前置检查 → offload raw → 调 compactor → 套用。
 * 任一前置检查不过 / compactor 返回 undefined → 返回原 part。
 *
 * 沙箱 offload `{toolCallId}.json` 是 raw input/output,供 agent `read_file` 回溯。
 * 压缩结果(CompactResult)由调用方写入 state.compactedParts Map(in-memory)。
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

  // raw input/output 落盘以便 agent 后续 read_file 回溯
  const filePath = await offloadToolData(deps, part.toolCallId, JSON.stringify({ input, output }, null, 2));
  if (!filePath) return { part, tokenReduction: 0 };

  const compactResult = await compactor(input, output, hint, ctx);
  if (!compactResult) return { part, tokenReduction: 0 };

  const resultWithPath: CompactWithPath = { ...compactResult, _offloadPath: filePath };
  return applyCompactToPart(part, resultWithPath);
}

/**
 * CompactResult 套用到 part + 估算节省(live↔replay 共享 buildCompactedToolPart leaf)。
 *
 * size diff fallback(compactResult.tokenReduction 缺失时启用)保留 raw undefined 与 normalized {} 的差异:
 *   state !== output-available 时 raw output 为 undefined → 0 chars,避免被空对象 "{}" 算成 2 chars。
 */
function applyCompactToPart(part: ToolPart, result: CompactWithPath): { part: ToolPart; tokenReduction: number } {
  const compactedPart = buildCompactedToolPart(part, result);

  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;
  const beforeSize =
    (rawInput !== undefined ? stringifyValue(rawInput).length : 0) +
    (rawOutput !== undefined ? stringifyValue(rawOutput).length : 0);
  const afterSize = measurePartSize(compactedPart);
  const tokenReduction = result.tokenReduction ?? Math.max(0, Math.floor((beforeSize - afterSize) / 4));

  return { part: compactedPart, tokenReduction };
}

// ============================================================================
// D1 顶层 drop —— Cr 不够时的最后一道护栏
// ============================================================================

/**
 * 顶层 batch drop —— Ct + Cr 都不够、临 D2 throw 前的最后一道护栏。
 *
 * 与 `compactTools` 的差异:无 LLM 调用(固定 placeholder)+ 停止条件用 trigger
 * (D1 是底线,到 trigger 即放行,不强求 stop)+ 不依赖 ToolCompactFn 注册
 * (未注册也成候选)+ 写 state.compactedParts(下次 replay 直接套用)。
 */
export async function dropTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: ToolCompaction,
  currentTokens: number,
  trigger: number,
): Promise<{
  result: UIMessage[];
  tokensAfter: number;
  droppedCount: number;
  /** Which toolCallIds were dropped this call. Audit-only consumers in step-compactor. */
  droppedToolCallIds: string[];
}> {
  const refs = collectToolPartRefs(messages, state.compactedParts);
  if (refs.length === 0)
    return { result: messages, tokensAfter: currentTokens, droppedCount: 0, droppedToolCallIds: [] };

  const log = deps.logger.child({ module: "tool-drop" });
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;
  let droppedCount = 0;
  const droppedToolCallIds: string[] = [];

  for (const ref of refs) {
    if (tokens <= trigger) break;

    const part = messages[ref.msgIdx].parts[ref.partIdx] as ToolPart;
    const sizeBefore = measurePartSize(part);

    // best-effort 落盘原数据;失败 → placeholder 没有恢复路径但不阻断 drop
    const hasOutput = part.state === "output-available";
    const rawInput = "input" in part ? part.input : undefined;
    const rawOutput = hasOutput ? part.output : undefined;
    const offloadPath = await offloadToolData(
      deps,
      part.toolCallId,
      JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
    );

    const entry = makeDropToolCacheEntry(part.toolCallId, offloadPath);
    const compactedPart: ToolPart = hasOutput
      ? ({ ...part, input: entry.input, output: entry.output } as ToolPart)
      : ({ ...part, input: entry.input } as ToolPart);
    const sizeAfter = measurePartSize(compactedPart);
    const tokenReduction = Math.max(0, Math.floor((sizeBefore - sizeAfter) / 4));

    replacements.set(refKey(ref), compactedPart);
    state.compactedParts.set(part.toolCallId, compactedPart);
    state.totalReduction += tokenReduction;
    tokens -= tokenReduction;
    droppedCount += 1;
    droppedToolCallIds.push(part.toolCallId);
  }

  if (replacements.size === 0)
    return { result: messages, tokensAfter: tokens, droppedCount: 0, droppedToolCallIds: [] };

  log.info("compaction.tools_dropped", {
    taskId: deps.taskId,
    droppedCount,
    tokensBefore: currentTokens,
    tokensAfter: tokens,
    reduction: currentTokens - tokens,
  });

  return {
    result: applyPartReplacements(messages, replacements),
    tokensAfter: tokens,
    droppedCount,
    droppedToolCallIds,
  };
}

/**
 * 工具部件 drop 缓存条目(D1 用)。占位 ~150-200 tokens,节省比 > 90%。
 * 形态同 LLM 生成的 compact result,直接 set 进 toolMap;下次 replay byte-identical 套用。
 */
export function makeDropToolCacheEntry(
  toolCallId: string,
  offloadPath: string | null,
): { input: Record<string, unknown>; output: Record<string, unknown>; _offloadPath?: string } {
  const recovery = offloadPath
    ? `Use read_file("${offloadPath}") to retrieve original tool data if needed.`
    : `Original tool data unavailable (offload write failed).`;

  return {
    // input 也压缩(大 input 如 100KB content 也占 budget)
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
 * 按 toolMap 重写消息中已压缩的 tool parts(幂等)。step-compactor 每步前置调用,
 * 把 AI SDK 重置回 raw 的 stepMessages 还原成上一 step LLM 看到的形态,保跨步 byte-identical。
 *
 * v2:数据源是 in-memory Map<toolCallId, ToolPart>(由 onToolCallFinish + compactTools/dropTools 写入),
 * 无沙箱 IO 路径,无 cache miss 风险。Map 中没有的 toolCallId 保持 raw。
 */
export function applyToolRestoration(messages: UIMessage[], toolMap: ReadonlyMap<string, unknown>): UIMessage[] {
  if (toolMap.size === 0) return messages;

  const next: UIMessage[] = [];
  for (const msg of messages) {
    if (msg.role !== "assistant") {
      next.push(msg);
      continue;
    }

    let changed = false;
    const newParts = msg.parts.map((part) => {
      if (!isToolUIPart(part)) return part;
      const compacted = toolMap.get(part.toolCallId);
      if (!compacted) return part;
      changed = true;
      return compacted as typeof part;
    });

    next.push(changed ? ({ ...msg, parts: newParts } as UIMessage) : msg);
  }

  return next;
}

/**
 * 把 CompactResult 套用到 tool part —— live + replay 共享 leaf,保 byte-identical。
 *
 * v2:onToolCallFinish 直接调用此函数构造 ToolPart 写入 toolMap;compactTools / dropTools
 * 也用此函数构造 in-flight 压缩结果。Replay 时不再调用(toolMap 存的已是构造好的 ToolPart)。
 */
export function buildCompactedToolPart(part: ToolPart, cached: CompactWithPath): ToolPart {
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
// 候选筛选 + 替换 helpers(compactTools / dropTools 共用)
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
 * 收集 oldest-first 候选:!excludeIds.has(toolCallId) && size ≥ TOOL_MIN_TOKENS。
 * compactTools / dropTools 共享,仅后续处理与停止条件不同。
 *
 * TOOL_MIN_TOKENS 单位 tokens;此处用 chars/4 近似换算。
 */
function collectToolPartRefs(messages: UIMessage[], excludeIds: ReadonlyMap<string, unknown>): ToolPartRef[] {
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
 * 应用 replacements(key = `${msgIdx}:${partIdx}`)到 messages。
 * 未触及的消息保留原引用(reference equality 友好,避免下游 re-render / re-tokenize)。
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
 * 按体积圈选候选:倒序累加 size,在 keepBudget 内且未破硬顶 → 保护集;其余 → 候选集。
 * keepBudget 耗尽后继续走,让前面的硬顶越界 tool 也能正确归类。返回保持 oldest-first。
 */
function selectCandidatesByBudget(refs: ToolPartRef[], messages: UIMessage[], trigger: number): ToolPartRef[] {
  // trigger tokens、measurePartSize chars;chars ≈ tokens × 4
  const keepBudgetChars = Math.floor(trigger * TOOL_KEEP_BUDGET_RATIO * 4);
  const hardCeilingChars = Math.floor(trigger * TOOL_HARD_CEILING_RATIO * 4);

  const protectedIdx = new Set<number>();
  let protectedSize = 0;

  for (let i = refs.length - 1; i >= 0; i--) {
    const part = messages[refs[i].msgIdx].parts[refs[i].partIdx] as ToolPart;
    const size = measurePartSize(part);
    if (size > hardCeilingChars) continue; // 硬顶越界:永不保护
    if (protectedSize + size > keepBudgetChars) continue;
    protectedSize += size;
    protectedIdx.add(i);
  }

  return refs.filter((_, i) => !protectedIdx.has(i));
}
