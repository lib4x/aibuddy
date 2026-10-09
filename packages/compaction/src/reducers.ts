/** 应用已存压缩状态，并构造 tool 与 summary reducers。 */

import { isToolUIPart } from "ai";

import { aiGenerateText } from "@aibuddy/ai";
import { getLogger } from "@aibuddy/logger";

import { COMPACTION_SUMMARIZE_TIMEOUT_MS } from "./config";
import { addressKey, canonicalizeText, type PartMessage, type UIPart } from "./part-message";
import type { SnapshotEntry, SnapshotStore, SummarySnapshot } from "./snapshot/snapshot-store";
import { SUMMARY_INSTRUCTIONS, SUMMARY_MAX_TOKENS, SUMMARY_OVER_BUDGET_NOTE } from "./summary-instructions";
import { estimateTokens } from "./token-utils";
import type { ToolCompactor, ToolPart } from "./tool-compactor";
import type { CompactionDeps } from "./contracts";
import { cap, extractSummaryBlock, stringifyValue } from "./utils/text";

const log = getLogger("compaction-reducers");

/** 单个 part 的削减形态及其持久 snapshot。 */
export interface PartReduction {
  part: UIPart;
  snapshot: SnapshotEntry;
}

/** 缩小但保留一个 part；具体策略可以是 trim 或 LLM gist。 */
export type PartReducer = (source: PartMessage) => Promise<PartReduction | null>;

/** 把连续前缀压成 summary；sources 可包含上一代 summary。 */
export interface SummaryReduction {
  content: string;
  reducedTokens: number;
}

export type SummaryReducer = (sources: readonly PartMessage[]) => Promise<SummaryReduction>;

/** `reduceToBudget` 使用的两种削减策略。 */
export interface ReduceDeps {
  partReducer: PartReducer;
  /** 保证上下文有界的最后一道 floor；自身失败时仍返回静态 fallback。 */
  summaryReducer: SummaryReducer;
}

/** 在原始 parts 上应用最新 summary 和 per-part snapshots；未命中的 part 原样保留。 */
export function replay(parts: PartMessage[], store: SnapshotStore): PartMessage[] {
  const summary = store.latestSummary();
  const collapsed = summary ? applySummary(parts, summary) : parts;
  return collapsed.map((pm) => {
    const snapshot = store.get(addressKey(pm.address));
    if (snapshot?.kind === "part") return { ...pm, part: snapshot.part, tokens: snapshot.reducedTokens };
    return pm;
  });
}

/**
 * 用 summary 替换 coverage 之前的前缀。若 coverage 缺失且头部也不是同一 summary，则保留原始 parts：
 * 宁可上下文变大，也不错误吞掉历史。
 */
function applySummary(parts: PartMessage[], summary: SummarySnapshot): PartMessage[] {
  const idx = parts.findIndex((pm) => addressKey(pm.address) === summary.coverage);
  if (idx >= 0) return [makeSummaryPart(summary.content, summary.reducedTokens), ...parts.slice(idx + 1)];
  if (isSummaryAlreadyApplied(parts, summary)) return parts; // 已折叠的 checkpoint，保持幂等。
  log.warn("compaction.summary_coverage_miss", { coverage: summary.coverage, seq: summary.seq });
  return parts;
}

/**
 * 仅在头部与当前 summary 的完整物化结果一致时判定已应用；只匹配标题会误吞同名用户内容。
 * 比较前规范化空白，以吸收 UI↔Model 往返差异。
 */
function isSummaryAlreadyApplied(parts: readonly PartMessage[], summary: SummarySnapshot): boolean {
  const first = parts[0]?.part;
  if (first?.type !== "text") return false;
  return canonicalizeText(first.text) === canonicalizeText(`${TASK_CONTEXT_HEADER}\n\n${summary.content}`);
}

/** 渲染期为 summary 添加的历史上下文标题；持久 snapshot 不含该标题。 */
export const TASK_CONTEXT_HEADER = "## Task Context";

/** `## Task Context` 的固定 token 开销。 */
const HEADER_TOKENS = estimateTokens({ type: "text", text: `${TASK_CONTEXT_HEADER}\n\n` } as UIPart);

/** 物化 summary 为 user-role ephemeral part，并计入标题开销。 */
export function makeSummaryPart(content: string, tokens: number): PartMessage {
  const text = `${TASK_CONTEXT_HEADER}\n\n${content}`;
  return {
    address: { by: "ephemeral", at: "0:0" },
    role: "user",
    tokens: tokens + HEADER_TOKENS,
    part: { type: "text", text } as UIPart,
  };
}

/** 读取工具完成后预压的结果；未命中时返回 null，不在 step 热路径同步调用 LLM。 */
export function createToolReducer(toolCompactor: ToolCompactor): PartReducer {
  return async (source) => {
    // 只有稳定 toolCallId 的 tool part 可以读取预压结果。
    if (source.address.by !== "tool") return null;
    const uiPart = source.part;
    if (!isToolUIPart(uiPart)) return null;

    const stored = await toolCompactor.findCompactedPart(uiPart.toolCallId);
    if (!stored) return null;

    const compactedPart = stored.payload as ToolPart;
    // 兼容未记录 token 的旧 snapshot。
    const reducedTokens = stored.compactedTokens ?? estimateTokens(compactedPart);

    return {
      part: compactedPart as UIPart,
      snapshot: {
        kind: "part",
        // 旧记录没有 method 时按历史默认值 trim 解释。
        method: stored.method ?? "trim",
        part: compactedPart as UIPart,
        rawTokens: source.tokens,
        reducedTokens,
        ...(stored.offloadRef ? { offloadRef: stored.offloadRef } : {}),
      },
    };
  };
}

// Summary reducer 是最后一道 floor：空输出或调用失败时返回确定性 fallback，不向上抛错。

/** 把源前缀渲进 summary prompt 时的 per-part 字符上限。 */
const MAX_PART_CHARS = 6000;
/**
 * 渲染后 body 的总字符预算。~30K tokens —— 连同宪法 + 模型写出的输出,稳稳落在压缩模型的窗口(200K)内。超预算的
 * body 保留头 + 尾(护住最老上下文 + 最近的),中间丢弃并加注。
 */
const MAX_BODY_CHARS = 120_000;

/** 从一个 part 抽出文本内容，供 summary prompt 使用。 */
function renderPart(source: PartMessage): string {
  const p = source.part as { type?: string; text?: string };
  let body = p.type === "text" || p.type === "reasoning" ? (p.text ?? "") : stringifyValue(source.part);
  // `sources` 里若有上一代 summary，它带有 `## Task Context` 渲染头；生成新摘要前先剥掉它，
  // 免得头被回显进新 summary、下游又再加一次。
  if (body.startsWith(TASK_CONTEXT_HEADER)) body = body.slice(TASK_CONTEXT_HEADER.length).trimStart();
  return cap(body, MAX_PART_CHARS);
}

/** 把 source parts 渲成带 role 前缀的 transcript，限到 `MAX_BODY_CHARS`(保头 + 尾)。 */
function renderSources(sources: readonly PartMessage[]): string {
  const lines = sources.map((pm) => `${pm.role.toUpperCase()}: ${renderPart(pm)}`).filter((l) => l.trim().length > 0);
  const body = lines.join("\n\n");
  if (body.length <= MAX_BODY_CHARS) return body;
  const head = Math.floor(MAX_BODY_CHARS * 0.6);
  const tail = MAX_BODY_CHARS - head;
  return `${body.slice(0, head)}\n\n…[middle truncated for the summary]…\n\n${body.slice(-tail)}`;
}

/**
 * 上一个 checkpoint(sources[0]，若它是渲染过的 summary)是否已超 Σ-预算。仅当 replay 把上一代 summary
 * 放在头部时，sources[0] 才带 `TASK_CONTEXT_HEADER`；否则说明还没有可降级的上一代 summary。
 */
function priorSummaryOverBudget(sources: readonly PartMessage[]): boolean {
  const head = sources[0]?.part as { type?: string; text?: string } | undefined;
  if (head?.type !== "text" || typeof head.text !== "string" || !head.text.startsWith(TASK_CONTEXT_HEADER))
    return false;
  return sources[0].tokens > SUMMARY_MAX_TOKENS; // .tokens 已在 reconstruct/replay 时估好
}

/** 搭 per-call 的 user prompt:时间锚值 + source parts + 可选的 Σ-cap。 */
function buildUserPrompt(sources: readonly PartMessage[], nowDate: string, overBudget: boolean): string {
  // 有界增长阀:一旦携带的 summary 超预算,就让模型**降级**(同一套阶梯)而非只追加 —— 否则每轮
  // 重发的头块会无限增长(递归膨胀失败模式)。
  const capNote = overBudget ? `\n\n${SUMMARY_OVER_BUDGET_NOTE}` : "";
  return `\
# Current date

${nowDate} — anchor time-bound findings against this (see "Stale time-bound answer").

# Earlier conversation content to summarize into the checkpoint

This is a run of the OLDEST conversation content (it may begin with a prior checkpoint summary at
the top — re-emit its facts verbatim, then summarize everything below it). Treat it as the "current
summary + new turns" input the format describes.

${renderSources(sources)}

# Task

Produce the updated cumulative checkpoint. Return only the <summary> block.${capNote}`;
}

/**
 * 两个模型档都失败时的确定性本地 checkpoint —— 绝不抛(floor 是溢出前最后一道守卫)。抽出 Hermes 静态兜底会保留的
 * 续接锚:最近的用户诉求 + 已采取的动作。刻意简短,且**不**转储工具**输出**(最可能藏密之处);已 offload 的
 * 工具输出仍可经 `view_tool_call` 恢复。
 */
function buildStaticFallback(sources: readonly PartMessage[]): string {
  const textOf = (pm: PartMessage): string => {
    const p = pm.part as { type?: string; text?: string };
    return p.type === "text" ? (p.text ?? "") : "";
  };
  const lastUserAsk = [...sources].reverse().find((pm) => pm.role === "user" && textOf(pm).trim().length > 0);
  const lastAssistantNote = [...sources]
    .reverse()
    .find((pm) => pm.role === "assistant" && textOf(pm).trim().length > 0);
  const toolCount = sources.filter((pm) => pm.address.by === "tool").length;

  const lines = [
    "## Checkpoint (fallback — LLM summary unavailable)",
    "Earlier conversation content was compacted but could not be summarized by the model. Compacted tool",
    "outputs remain recoverable via `view_tool_call`; this is a thin continuation anchor, not a complete record.",
  ];
  if (lastUserAsk) lines.push(`- Most recent user request: "${cap(textOf(lastUserAsk).trim(), 500)}"`);
  if (toolCount > 0) lines.push(`- Actions: ${toolCount} tool call(s) in the compacted span.`);
  if (lastAssistantNote) lines.push(`- Last assistant note: "${cap(textOf(lastAssistantNote).trim(), 500)}"`);
  return lines.join("\n");
}

const summaryLog = getLogger("compaction-summary");

export function createSummaryReducer(deps: CompactionDeps): SummaryReducer {
  const modelId = typeof deps.compactionModel === "string" ? deps.compactionModel : deps.compactionModel.modelId;

  return async (sources) => {
    // UTC 日期足以做 staleness 锚定;(cache 稳定的)规则在宪法里。
    const nowDate = new Date().toISOString().slice(0, 10);
    // Σ-cap:一旦携带的 summary 超预算,启动降级阶梯,使每轮重发的头块在长任务上保持有界 —— 否则无限增长(膨胀)。
    const overBudget = priorSummaryOverBudget(sources);
    const prompt = buildUserPrompt(sources, nowDate, overBudget);

    try {
      // 惰性解析模型 —— 只在 floor 真正触发时,绝不在构造期。
      // soft-timeout:floor 跑在 prepareStep 里(prepareStep 无 abortSignal 入参,SDK 的 stepMs 也无法中断已 parked
      // 的 await),压缩模型 hang 住会拖死整个 turn。给它自己的 AbortSignal.timeout —— 超时不是"放弃压缩",而是走下面
      // catch 的确定性静态兜底(仍产出 checkpoint、仍压下上下文),保证压缩永远有界完成。见 config 常量说明。
      const { text } = await aiGenerateText({
        usageSource: "compaction",
        model: deps.compactionModel,
        instructions: SUMMARY_INSTRUCTIONS,
        prompt,
        abortSignal: AbortSignal.timeout(COMPACTION_SUMMARIZE_TIMEOUT_MS),
        maxOutputTokens: SUMMARY_MAX_TOKENS,
      });
      const content = extractSummaryBlock(text).trim();
      if (content.length > 0) {
        const reducedTokens = estimateTokens({ type: "text", text: content });
        summaryLog.info("compaction.summary_minted", {
          taskId: deps.taskId,
          modelId,
          sources: sources.length,
          summaryChars: content.length,
          overBudget,
        });
        return { content, reducedTokens };
      }
      summaryLog.warn("compaction.summary_empty", { taskId: deps.taskId, modelId }); // 空视为失败 → 静态兜底
    } catch (error) {
      // AbortSignal.timeout 触发 → TimeoutError;单独标注以便区分"模型 hang" vs 其它失败(两者都降级到静态兜底)。
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      summaryLog.warn("compaction.summary_failed", { taskId: deps.taskId, modelId, timedOut, error });
    }

    // 模型失败 / 空 → 确定性静态兜底(floor 处绝不抛)。
    const content = buildStaticFallback(sources);
    summaryLog.warn("compaction.summary_static_fallback", {
      taskId: deps.taskId,
      sources: sources.length,
      summaryChars: content.length,
    });
    return { content, reducedTokens: estimateTokens({ type: "text", text: content }) };
  };
}
