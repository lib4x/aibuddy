/**
 * 工具数据梯度截断（Tool Truncation）
 *
 * 按体积保护最新尾段（累计 size 占 `budget × TOOL_KEEP_BUDGET_RATIO` 以内免压），
 * 单工具破硬顶（`budget × TOOL_HARD_CEILING_RATIO`）时无论新旧都是候选。
 * 从最旧候选开始逐个截断，每截断一个后检查是否低于预算，够了就停。
 * 跳过已处理的 toolCallId，累计节省量到 TruncationState。
 */

import { getToolName, isToolUIPart, type DynamicToolUIPart, type ToolUIPart, type UIMessage } from "ai";

import type { CompactContext, CompactHint, CompactResult } from "@zapvol/common";

import { toolRegistry, type ToolCompactor } from "../tools";
import { TOOL_HARD_CEILING_RATIO, TOOL_KEEP_BUDGET_RATIO, TOOL_TRUNCATE_CHARS } from "./config";
import { offloadToolData, readCompactCache, writeCompactCache, type CachedCompactResult } from "./offload";
import type { CompactionDeps, TruncationState } from "./types";
import { makeCompactContext, stringifyValue } from "./utils";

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

type ToolPart = ToolUIPart | DynamicToolUIPart;

// ============================================================================
// 公开 API
// ============================================================================

/**
 * 梯度截断：按体积保护尾部 tool parts，其余为压缩候选。
 *
 * 保护规则（替代旧的"最近 N 个"个数保护）：
 *   - 倒序从最新 tool 开始累加体积，累计占 `budget × TOOL_KEEP_BUDGET_RATIO` 以内的免压
 *   - 单 tool 体积超过 `budget × TOOL_HARD_CEILING_RATIO` 时无论新旧一律成候选（硬顶）
 *   - 两条规则独立合取：保护区内的大 tool 也会被踢出；候选集顺序保持 oldest-first
 *
 * 相比个数保护，体积保护对"单工具吃掉整个预算"场景有防御力 —— 这是原 `TOOL_KEEP_RECENT=6`
 * 的已知缺口（最新的 1 个 1M-token tool 也会被保护导致上下文必爆）。
 *
 * @param messages     可压缩区域的 UIMessage
 * @param deps         压缩依赖
 * @param state        截断状态（跨步骤持久化：已处理的 toolCallId + 累计节省量）
 * @param currentTokens 当前 inputTokens
 * @param budget       预算（contextWindow × BUDGET_RATIO）
 * @returns result — 截断后的 UIMessage，tokensAfter — 截断后的 token 数
 */
export async function truncateTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: TruncationState,
  currentTokens: number,
  budget: number,
): Promise<{ result: UIMessage[]; tokensAfter: number }> {
  // 收集未处理的 tool parts（从旧到新）
  const refs: ToolPartRef[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const msg = messages[msgIdx];
    if (msg.role !== "assistant") continue;
    for (let partIdx = 0; partIdx < msg.parts.length; partIdx++) {
      const part = msg.parts[partIdx];
      if (!isToolUIPart(part)) continue;
      if (state.tools.has(part.toolCallId)) continue;
      refs.push({ msgIdx, partIdx });
    }
  }

  if (refs.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 按体积圈选候选（替代旧 `refs.slice(0, refs.length - TOOL_KEEP_RECENT)`）
  const candidates = selectCandidatesByBudget(refs, messages, budget);
  if (candidates.length === 0) return { result: messages, tokensAfter: currentTokens };

  // 并行压缩所有候选（LLM 压缩单次可达秒级，串行会堆 N × 延迟）。
  // 策略：Promise.all 全量并发 → 按 oldest-first 顺序消费结果 → 触 budget 就停。
  // 代价：哪怕前几个够用，后面的也已经付了 LLM 成本 —— 换来的是：
  //   (1) prepareStep 延迟不随候选数线性增长
  //   (2) writeCompactCache 写入所有结果，下一步 step 重放直接命中缓存（byte-identical）
  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;

  const parts = candidates.map((ref) => messages[ref.msgIdx].parts[ref.partIdx] as ToolPart);
  const compactedAll = await Promise.all(parts.map((part) => compactToolPart(part, compactors, deps, ctx)));

  for (let i = 0; i < candidates.length; i++) {
    if (tokens <= budget) break;

    const ref = candidates[i];
    const part = parts[i];
    const { part: compacted, tokenReduction } = compactedAll[i];
    if (compacted === part) continue;

    replacements.set(`${ref.msgIdx}:${ref.partIdx}`, compacted);
    state.tools.add(part.toolCallId);
    state.totalReduction += tokenReduction;
    tokens -= tokenReduction;
  }

  if (replacements.size === 0) return { result: messages, tokensAfter: tokens };

  // 应用替换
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

  return { result, tokensAfter: tokens };
}

// ============================================================================
// 内部函数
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
 * 按体积圈选截断候选（替代旧 `TOOL_KEEP_RECENT` 个数切片）。
 *
 * 从最新 tool 倒序走：累计 size 仍在 keepBudget 内、且单 tool 未破硬顶 → 进保护集；
 * 否则（含硬顶越界、keepBudget 耗尽）→ 候选集。keepBudget 耗尽后仍继续走是为了把
 * 超硬顶的大 tool 混杂在前面的 case 也能正确归类（概率低，但语义上必须独立判断）。
 *
 * 返回的候选集保持 `refs` 原有 oldest-first 顺序 —— 外层循环依赖此顺序按 budget 停。
 *
 * 使用 chars/4 作 size 单位与 `measurePartSize` 一致，预算以 tokens 表达需乘 4 换算。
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

/**
 * 压缩单个 tool part。
 *
 * 仅当工具在 ServerToolConfig 中定义了 compact 钩子时才会压缩，
 * 否则保持原样返回——JSON 结构化数据按字符截取没有意义，如何压缩完全由工具自身决定。
 *
 * @param part       — 待压缩的工具调用 part（包含 toolCallId、input、output 等）
 * @param compactors — toolName → compact 函数的映射表，来自 toolRegistry.getCompactors()
 * @param deps       — 压缩依赖（storage 用于落盘、taskId 用于生成存储路径）
 * @returns 压缩后的 part，若无需压缩则返回原 part 引用
 *
 * 注意：input 参数结构（key）由工具 schemas 定义不可修改，但参数值可以精简。
 * compact 钩子返回 `{ input?, output? }`，分别替换超阈值的 input/output。
 *
 * @example read_file — 输出大（文件内容），输入小（路径）
 * // compact 钩子：output 压缩为摘要，input 未超阈值不处理
 * //   compact(toolName, input, output, hint) {
 * //     return { output: { compacted: true, path: input.path, lines: 120 } };
 * //   }
 * //
 * // 压缩前:
 * //   { input: { path: "/src/app.ts" }, output: "...5000字符的文件内容..." }
 * // 压缩后:
 * //   { input: { path: "/src/app.ts" },                                       ← input 未超阈值，不变
 * //     output: { compacted: true, path: "/src/app.ts", lines: 120,
 * //              _compacted: "Content has been compacted. Full data saved to: /offload/tc_1.json. Use read_file to retrieve if needed." } }
 *
 * @example write_file — 输入大（写入内容），输出小（状态）
 * // compact 钩子：精简 content 值为摘要，保持参数结构不变
 * //   compact(toolName, input, output, hint) {
 * //     return { input: { path: input.path, content: `[${input.content.length} chars written]` } };
 * //   }
 * //
 * // 压缩前:
 * //   { input: { path: "/src/app.ts", content: "...5000字符..." }, output: { success: true } }
 * // 压缩后:
 * //   { input: { path: "/src/app.ts", content: "[5000 chars written]" },  ← content 值被精简
 * //     output: { success: true } }                                       ← output 未超阈值，不变
 *
 * // 若工具没有定义 compact → 原样返回，不做任何处理
 */
async function compactToolPart(
  part: ToolPart,
  compactors: Record<string, ToolCompactor>,
  deps: CompactionDeps,
  ctx: CompactContext,
): Promise<{ part: ToolPart; tokenReduction: number }> {
  const toolName = getToolName(part);

  // 工具未定义 compact 时走默认压缩函数（目前占位，返回 undefined == 不压缩 == 维持旧行为）。
  // 预留此分支是为后续在 defaultCompactor 中实现通用 offload + 占位符兜底，届时所有工具
  // 无论是否自定义 compact 都有最小压缩保障。
  const compactor: ToolCompactor = compactors[toolName] ?? defaultCompactor;

  // 小数据不压缩：LLM 摘要目标长度 ≈ TOOL_TRUNCATE_CHARS，源数据不比目标大 ~20%
  // 就没压缩空间——压完可能反而更长。同时也跳过 offload 和缓存写入，省掉所有开销。
  if (measurePartSize(part) < TOOL_TRUNCATE_CHARS * 1.2) {
    return { part, tokenReduction: 0 };
  }

  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  // 1. 查缓存：同一 toolCallId 只压缩一次（LLM 压缩非确定，必须缓存，
  //    否则重放会破坏 Anthropic prompt cache 的 byte-identical 约束）
  const cached = await readCompactCache(deps, part.toolCallId);
  if (cached) {
    return applyCompactResult(part, cached, hasOutput, rawInput, rawOutput);
  }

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

  // compactor 返回 undefined 表示该工具此次不需要压缩
  if (!compactResult) return { part, tokenReduction: 0 };

  // 4. 写入缓存（附带落盘路径，后续从缓存恢复时也能拿到）
  const resultWithPath = { ...compactResult, _offloadPath: filePath };
  void writeCompactCache(deps, part.toolCallId, resultWithPath);

  return applyCompactResult(part, resultWithPath, hasOutput, rawInput, rawOutput);
}

/** 将 CompactResult 应用到 tool part 上 */
function applyCompactResult(
  part: ToolPart,
  compactResult: CachedCompactResult,
  hasOutput: boolean,
  rawInput: unknown,
  rawOutput: unknown,
): { part: ToolPart; tokenReduction: number } {
  const offloadPath = compactResult._offloadPath;
  const compactedInput = compactResult.input ?? rawInput;
  const compactedOutput = compactResult.output
    ? {
        ...compactResult.output,
        ...(offloadPath && {
          _compacted: `Content has been compacted. Full data saved to: ${offloadPath}. Use read_file to retrieve if needed.`,
        }),
      }
    : rawOutput;

  const compactedPart = hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as ToolPart)
    : ({ ...part, input: compactedInput } as ToolPart);

  // 优先使用工具提供的节省量，否则按压缩前后字符差 / 4 估算
  const beforeSize =
    (rawInput !== undefined ? stringifyValue(rawInput).length : 0) +
    (rawOutput !== undefined ? stringifyValue(rawOutput).length : 0);
  const afterSize = measurePartSize(compactedPart);
  const tokenReduction = compactResult.tokenReduction ?? Math.max(0, Math.floor((beforeSize - afterSize) / 4));

  return { part: compactedPart, tokenReduction };
}
