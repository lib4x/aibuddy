/**
 * Step-time tool compact —— live LLM 压缩(**lazy fallback,预算触发**)。
 *
 * 与 onToolCallFinish 预压(eager)的关系:onToolCallFinish 把过 TOOL_PRECOMPACT_THRESHOLD
 * 的工具预压到 pendingByCallId(便宜模型 LLM 调用 hidden 在 tool execute 间隙);Phase 1.5
 * promotePending 按预算把 pending 升级到 applied。本路径 Phase 3 是**第二档兜底**:
 * 1.5 升完所有 pending 仍超预算 → 选**既不在 applied 也不在 pending** 的工具(MCP / 未预压
 * 的工具)在 step prep 关键路径**立即**调 compact 钩子,直接写 applied + offload raw。
 *
 * 梯度压缩:按体积保护尾部 tool,其余为压缩候选。
 * 保护:倒序从最新 tool 累加体积,累计 ≤ `trigger × TOOL_PROTECT_RATIO` 免压
 * 硬顶:单 tool > `trigger × TOOL_HARD_CEILING_RATIO` 时无论新旧成候选
 * 两规则独立合取(在 `selectCandidatesByBudget` 内);候选集 oldest-first。
 * 压缩结果写 `state.appliedByCallId` Map + 调 `deps.toolDataStore.write`。
 *
 * `trigger` 用于"保护/硬顶"比例的基准;`stop` 用作 hysteresis 停止条件(压到 stop 即跳出)。
 */

import type { UIMessage } from "ai";

import { toolRegistry, type ToolCompactFn } from "../../tools";
import type { CompactContext } from "../../tools/types";
import { TOOL_TRUNCATE_BUDGET } from "../config";
import type { CompactionDeps, ToolPrecompactState } from "../types";
import { recordCompactionAudit } from "../utils/audit";
import { makeCompactContext } from "../utils/messages";
import { stringifyValue } from "../utils/text";
import { buildCompactedToolPart, type CompactWithPath, type ToolPart } from "./build-part";
import {
  applyPartReplacements,
  collectToolPartRefs,
  extractOffloadPath,
  extractToolName,
  measurePartSize,
  refKey,
  selectCandidatesByBudget,
} from "./candidates";
import { planToolCompaction } from "./plan";

/** LLM 压缩并发上限——防 N 大时 rate limit / 成本尖峰。4 是延迟与安全的折中。*/
const COMPACT_CONCURRENCY = 4;

export async function compactTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: ToolPrecompactState,
  currentTokens: number,
  trigger: number,
  stop: number,
): Promise<{ result: UIMessage[]; tokensAfter: number }> {
  // collectToolPartRefs 跳过已在 byCallId 的(避免重复压);改成"既不在 applied 也不在 pending 的才考虑"
  // Phase 1.5 promote 已把 pending 全升级到 applied 了的情况下 pending 为空;若 promote 未升完
  // (oldest-first 增量,达到 stop 就停),剩余 pending 也得跳过 —— 它们的预压已经在 pending 里,
  // Phase 3 不应在 prep 关键路径上重复调 compact LLM。
  const refs = collectToolPartRefs(messages, state.appliedByCallId, state.pendingByCallId);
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
    // Phase 3 是预算触发的 lazy fallback,直接写 applied(立即生效 + sticky)
    state.appliedByCallId.set(part.toolCallId, compacted);
    state.savedTokens += tokenReduction;
    tokens -= tokenReduction;

    // compaction audit (best-effort) — record the LLM-driven compact event so the
    // audit table can answer "what got compacted by Phase 3 vs dropped by 5a/5b".
    await recordCompactionAudit(deps, {
      toolCallId: part.toolCallId,
      toolName: extractToolName(part),
      assistantId: null,
      phase: "phase3_lazy_compact",
      rawTokenCount: Math.floor(measurePartSize(part) / 4),
      compactedTokenCount: Math.floor(measurePartSize(compacted) / 4),
      offloadRef: extractOffloadPath(compacted),
    });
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
 * 压缩单个 tool part:planToolCompaction 前置检查 → toolDataStore.write raw → 调 compactor → 套用。
 * 任一前置检查不过 / compactor 返回 undefined → 返回原 part。
 *
 * `toolDataStore.write` 是可替换抽象;默认沙箱实现写 `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`,
 * 路径返回给 agent 用 read_file 回溯。
 * 压缩结果(CompactResult)由调用方写入 state.appliedByCallId Map(in-memory)。
 */
async function compactToolPart(
  part: ToolPart,
  compactors: Record<string, ToolCompactFn>,
  deps: CompactionDeps,
  ctx: CompactContext,
): Promise<{ part: ToolPart; tokenReduction: number }> {
  const plan = planToolCompaction(part, compactors, TOOL_TRUNCATE_BUDGET, "truncate", deps.logger);
  if (!plan) return { part, tokenReduction: 0 };
  const { compactor, input, output, hint } = plan;

  // raw input/output 通过 ToolDataStore 持久化,供 agent 后续 read_file 回溯
  const ref = await deps.toolDataStore.write(part.toolCallId, JSON.stringify({ input, output }, null, 2));
  if (!ref) return { part, tokenReduction: 0 };

  const compactResult = await compactor(input, output, hint, ctx);
  if (!compactResult) return { part, tokenReduction: 0 };

  const resultWithPath: CompactWithPath = { ...compactResult, _offloadPath: ref };
  return applyCompactToPart(part, resultWithPath);
}

/**
 * CompactResult 套用到 part + 估算节省(live↔replay 共享 buildCompactedToolPart leaf)。
 *
 * size diff fallback(compactResult.tokenReduction 缺失时启用)保留 raw undefined 与 normalized {} 的差异:
 * state !== output-available 时 raw output 为 undefined → 0 chars,避免被空对象 "{}" 算成 2 chars。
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
