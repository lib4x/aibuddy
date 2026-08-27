/** Replays stored reductions and creates the part and summary reducers. */

import { isToolUIPart } from "ai";

import { aiGenerateText } from "@aibuddy/ai";
import { getLogger } from "@aibuddy/logger";

import { COMPACTION_SUMMARIZE_TIMEOUT_MS } from "./config";
import { addressKey, type PartMessage, type UIPart } from "./part-message";
import type { SnapshotEntry, SnapshotStore, SummarySnapshot } from "./snapshot/snapshot-store";
import { SUMMARY_INSTRUCTIONS, SUMMARY_MAX_TOKENS, SUMMARY_OVER_BUDGET_NOTE } from "./summary-instructions";
import { estimateTokens } from "./token-utils";
import type { ToolCompactor, ToolPart } from "./tool-compactor";
import type { CompactionDeps } from "./types";
import { cap, extractSummaryBlock, stringifyValue } from "./utils/text";

const log = getLogger("compaction-reducers");

// ============================================================================
// ① 契约 + 纯逻辑(replay / makeSummaryPart)—— 纯,可裸测
// ============================================================================

/** 一个 reducer 的产出:要套用的削减后 part + 要存的 entry(按 part address 为键)。 */
export interface PartReduction {
  part: UIPart;
  snapshot: SnapshotEntry;
}

/**
 * `reduce` reducer —— 把**一个 part**变小但**仍保留它**。刻意中性:不承诺"怎么变小" —— 底层是 trim(确定性截断)
 * **或**LLM gist,两种都算。deps 耦合(读预处理好的工具压缩态),实现见下方 `createToolReducer`。
 */
export type PartReducer = (source: PartMessage) => Promise<PartReduction | null>;

/**
 * Summary reducer —— 把源前缀压缩成一个摘要。`sources` 头部已含上一代 summary part，
 * 因此天然支持增量更新，不需要单独传入 `prev`。
 */
export interface SummaryReduction {
  content: string;
  reducedTokens: number;
}

export type SummaryReducer = (sources: readonly PartMessage[]) => Promise<SummaryReduction>;

/**
 * 注入的 deps 耦合 reducer 契约。两者都要模型 / 工具 compactor,故非纯;consumer(`reduceToBudget`)与实现都
 * 依赖本契约,依赖方向不倒挂。
 */
export interface ReduceDeps {
  partReducer: PartReducer;
  /**
   * **唯一地板(floor)** —— 引擎恒注入(见 engine.ts；`createSummaryReducer` 恒返回一函数并提供静态兜底)。
   * 长上下文下 part reduction 迟早压不住，summary floor 会把老前缀压成摘要，使上下文保持**有界**。
   * overflow 的唯一成因是"floor 折了仍塞不下不可约的核",不是"floor 缺席"。
   */
  summaryReducer: SummaryReducer;
}

/**
 * Phase-1 REPLAY(纯):在裸 parts 上重建「上次进行到哪」。
 *   1. 若存在推进式 summary,把它的覆盖前缀折叠成一个 summary part。
 *   2. 按 `addressKey` 换入每个已存的 per-part 削减形态(trim / llm / drop)。
 * 无条件 —— 套回所有已存形态总是安全的(压缩是单调的)。仅在此之后 `compact` 才过门槛 / `reduceToBudget` 才度量
 * 预算。合成的 summary part + 未入库的 part 原样通过。
 */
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
 * 把 `parts[0...boundary]` 换成一个 summary part,`boundary` 是 `addressKey` 等于 `summary.coverage` 的那个 part。
 * 两种正常情形:
 *   - **preflight** 在裸全量历史上 replay → coverage 边界在场 → 找到 → 折叠(把老 turn 收敛进 summary)。
 *   - **step** 在已折叠的 M0(preflight 恢复的 checkpoint)上再 replay → coverage 已折进 summary、不在 parts 里,
 *     但头部已是**本 summary 物化出的** Task Context 块(`isSummaryAlreadyApplied`)→ 幂等空操作(不重折、不 warn)。
 * 只有既找不到 coverage、头部又不是本 summary,才是真正的 coverage-miss(content-hash 非单射 / 源变动 / HITL 裁剪):
 * 前缀会原样回到上下文(尺寸回升),防御性跳过 + warn 让它可见。
 */
function applySummary(parts: PartMessage[], summary: SummarySnapshot): PartMessage[] {
  const idx = parts.findIndex((pm) => addressKey(pm.address) === summary.coverage);
  if (idx >= 0) return [makeSummaryPart(summary.content, summary.reducedTokens), ...parts.slice(idx + 1)];
  if (isSummaryAlreadyApplied(parts, summary)) return parts; // 已折叠(step 在 checkpoint 上重跑)→ 幂等空操作
  log.warn("compaction.summary_coverage_miss", { coverage: summary.coverage, seq: summary.seq });
  return parts;
}

/**
 * parts 头部是否已是**本 summary** 物化出的 Task Context 块 —— 即 checkpoint 已在 preflight 折叠过、step 重跑 replay
 * 不应重折。按 `makeSummaryPart` 的确切产物(`## Task Context\n\n<content>`)**全等**比对,而非仅匹配 `## Task Context`
 * 头前缀:后者会把一段恰好以该 markdown 标题开头的真实内容误判为已折叠,从而静默吞掉一次真的 coverage-miss。
 */
function isSummaryAlreadyApplied(parts: readonly PartMessage[], summary: SummarySnapshot): boolean {
  const first = parts[0]?.part;
  return first?.type === "text" && first.text === `${TASK_CONTEXT_HEADER}\n\n${summary.content}`;
}

/**
 * 渲染后 summary 前置的 `## Task Context` 框定头 —— 最小框定:它把该块标记为已压缩的历史 / 背景,而非最新指令;
 * 而真正的「回应最新消息」线索是结构性的(当前用户轮位于尾部,在此头块之后)。项目**故意不**用 Hermes 式的重型
 * 交接框定(END 标记 / “latest WINS”)。已存的 summary 内容保持无头;头是**渲染期**的事,在此加上、并在折叠上一代
 * summary 时剥回(见 createSummaryReducer)。
 */
export const TASK_CONTEXT_HEADER = "## Task Context";

/** `## Task Context\n\n` 头的固定 token 开销 —— 常量,模块加载时估一次,不在每次 makeSummaryPart 里重估。 */
const HEADER_TOKENS = estimateTokens({ type: "text", text: `${TASK_CONTEXT_HEADER}\n\n` } as UIPart);

/**
 * 代表覆盖前缀的合成头 part。恒易逝寻址在头部(从不作 store key),role 为 `user`(压缩历史 = 上下文,非宪法 ——
 * 合 `feedback_compaction_prefix_role`)。由 `replay`(套用已存 summary)与 floor(`reduceToBudget` 里的
 * summary floor)共用。`tokens` 是 reducer 对 `content` 的估算，加上固定头开销以保持预算度量诚实。
 */
export function makeSummaryPart(content: string, tokens: number): PartMessage {
  const text = `${TASK_CONTEXT_HEADER}\n\n${content}`;
  return {
    address: { by: "ephemeral", at: "0:0" },
    role: "user",
    tokens: tokens + HEADER_TOKENS,
    part: { type: "text", text } as UIPart,
  };
}

// ============================================================================
// ② `reduce` reducer 实现 —— read-through 读回工具预压态(不算 LLM)
//
// 削减本体(工具自己的 `compact` hook + offload + build)由 `onToolExecutionEnd` 在工具完成时**急切**跑好、写进共享的
// `ToolCompactor`(`task_tool_compaction`);本 reducer 只经 `findCompactedPart(toolCallId)` **读回**那份预处理态,包成
// 快照。故 reduce 在 step 与 preflight 都可无脑尝试 —— 命中即用,miss(未就绪 / 太小 / 无 compactor / 工具 skip)返回
// null，`reduceToBudget` 据此 skip；不兜底 drop，summary reducer 是唯一地板。
//
// ⚠ 命名分层(有意为之):PartReducer = "把一个 part 变小但保留它"；SummaryReducer 负责压缩连续前缀；compact(工具层
// hook)= "工具定义自己的输出怎么压"。reduce **复用**那份预处理,是"reducer 读工具层产物"的关系,不重算。
// ============================================================================

/** 搭 `ToolCompactor` 的 `reduce` reducer。part 不是静态 tool part、或没有预处理好的压缩态可读 → null(reduceToBudget skip)。 */
export function createToolReducer(toolCompactor: ToolCompactor): PartReducer {
  return async (source) => {
    // 只有 tool part 能 reduce;否则 reduceToBudget skip
    if (source.address.by !== "tool") return null;
    const uiPart = source.part;
    if (!isToolUIPart(uiPart)) return null;

    // 读回 onToolExecutionEnd 急切写好的压缩态;miss → null → reduceToBudget skip。绝不在此同步算 LLM。
    const stored = await toolCompactor.findCompactedPart(uiPart.toolCallId);
    if (!stored) return null;

    const compactedPart = stored.payload as ToolPart;
    // reducedTokens 用预处理时量好的 compactedTokens;缺(旧行 / 未量)则现估压缩后的 PART(含 tool 框架,
    // 与 `pm.tokens` 同种度量)。
    const reducedTokens = stored.compactedTokens ?? estimateTokens(compactedPart);

    return {
      part: compactedPart as UIPart,
      snapshot: {
        kind: "part",
        // 工具实际用了哪种压缩策略(trim / llm),供审计;预处理记录带则透传,旧行 / 缺省默认 trim。
        method: stored.method ?? "trim",
        part: compactedPart as UIPart,
        rawTokens: source.tokens,
        reducedTokens,
        ...(stored.offloadRef ? { offloadRef: stored.offloadRef } : {}),
      },
    };
  };
}

// ============================================================================
// ③ Summary reducer 实现 —— 把老前缀压成 Summary(唯一地板，带确定性静态兜底)
//
// 复用摘要宪法(`SUMMARY_INSTRUCTIONS`)而非另带一份会漂移的定制 prompt。`sources` 头部已含上一代
// summary part，故摘要天然增量。健壮性两条：**空**输出视为失败(绝不静默存空 summary 抹掉前缀)；
// **彻底**失败**不抛**(floor 是溢出前最后一道守卫,自己绝不能让 turn 失败)→ 返回本地现搭的确定性静态兜底。
// store 无关:返回 `{ content, reducedTokens }`;由 `reduceToBudget` 持久化 SummarySnapshot。
// ============================================================================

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
