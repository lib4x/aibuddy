/**
 * 真正的 `summarize`(FLOOR)reducer —— 为已覆盖前缀 mint 一份稠密、**结构化**的 checkpoint summary。
 * deps 耦合 (要模型),故放这里、注入引擎,与 `tool-shrinker` 对称。`covered` 头部已含上一代 summary part(replay 已折叠它),
 * 故折叠天然增量 —— 重新发出上一个 checkpoint + 加上这次增量。
 *
 * 复用而非重造:summary **质量**(结构化 fact 分节、保全阶梯、时间锚定、脱敏纪律、已知失败模式的默认处理)才是难点,
 * 项目已在 FLOOR 摘要宪法(`FLOOR_SUMMARY_INSTRUCTIONS`)里解决了。
 * 原样复用该宪法,而非另带一份会与之漂移的单薄定制 prompt。
 *
 * 健壮性对齐久经沙场的 `turn/summarize-llm.ts`:
 *   - **空**输出视为**失败**(绝不静默存下一份空 summary、把已覆盖前缀抹掉 —— Hermes #11978/#11914);
 *   - **彻底**失败时**不抛**。floor 是上下文溢出前的最后一招,故它自己绝不能让 turn 失败:它返回一份**确定性**的、
 *     本地从 covered parts 现搭的静态兜底(最近的用户诉求 + 已采取的动作),使 floor miss 降级为一份薄但有效的 checkpoint,
 *     而非炸掉 preflight。已 offload 的工具输出仍可经 `view_tool_call` 恢复,其余靠 gist。
 *
 * store 无关:返回 `{ content, reducedTokens }`;由 `reduceToBudget` 持久化 SummarySnapshot。
 */

import { getLogger } from "../../logger";
import { aiGenerateText } from "../ai";
import {
  FLOOR_SUMMARY_INSTRUCTIONS,
  SUMMARY_BUDGET_TOKENS,
  SUMMARY_OVER_BUDGET_NOTE,
} from "../prompts/summary-instructions";
import { COMPACTION_SUMMARIZE_TIMEOUT_MS } from "./config";
import type { PartMessage } from "./part-message";
import { TASK_CONTEXT_HEADER, type SummarizeReducer } from "./reducers";
import type { CompactionDeps } from "./types";
import { estimateTokens } from "./utils/messages";
import { cap, extractSummaryBlock, stringifyValue } from "./utils/text";

/** 把 covered 前缀渲进 summarize prompt 时的 per-part 字符上限(约束输入)。 */
const MAX_PART_CHARS = 6000;
/**
 * 渲染后 body 的总字符预算。~30K tokens —— 连同宪法 + 模型写出的输出,稳稳落在压缩模型的窗口(200K)内。超预算的
 * body 保留头 + 尾(护住最老上下文 + 最近的),中间丢弃并加注。
 */
const MAX_BODY_CHARS = 120_000;

/** 从一个 part 抽出文本内容,供 summary prompt 用。 */
function renderPart(pm: PartMessage): string {
  const p = pm.part as { type?: string; text?: string };
  let body = p.type === "text" || p.type === "reasoning" ? (p.text ?? "") : stringifyValue(pm.part);
  // `covered` 里若有上一代 summary,它是带 `## Task Context` 头(makeSummaryPart)**渲染**过的;折叠前剥掉它,
  // 免得头被回显进新 summary、下游又再加一次。
  if (body.startsWith(TASK_CONTEXT_HEADER)) body = body.slice(TASK_CONTEXT_HEADER.length).trimStart();
  return cap(body, MAX_PART_CHARS);
}

/** 把 covered parts 渲成带 role 前缀的 transcript,限到 `MAX_BODY_CHARS`(保头 + 尾)。 */
function renderCovered(covered: PartMessage[]): string {
  const lines = covered.map((pm) => `${pm.role.toUpperCase()}: ${renderPart(pm)}`).filter((l) => l.trim().length > 0);
  const body = lines.join("\n\n");
  if (body.length <= MAX_BODY_CHARS) return body;
  const head = Math.floor(MAX_BODY_CHARS * 0.6);
  const tail = MAX_BODY_CHARS - head;
  return `${body.slice(0, head)}\n\n…[middle truncated for the summarizer]…\n\n${body.slice(-tail)}`;
}

/**
 * 上一个 checkpoint(covered[0],若它是渲染过的 summary)是否已超 Σ-预算 —— 触发降级阶梯的条件。仅当 replay 把
 * 上一代 summary 放在头部时,covered[0] 才带 `TASK_CONTEXT_HEADER`;其它情况说明还没有可降级的上一代 summary。
 */
function priorSummaryOverBudget(covered: PartMessage[]): boolean {
  const head = covered[0]?.part as { type?: string; text?: string } | undefined;
  if (head?.type !== "text" || typeof head.text !== "string" || !head.text.startsWith(TASK_CONTEXT_HEADER))
    return false;
  return covered[0].tokens > SUMMARY_BUDGET_TOKENS; // .tokens 已在 reconstruct/replay 时估好
}

/** 搭 per-call 的 user prompt:时间锚值 + covered 内容 + 可选的 Σ-cap。 */
function buildUserPrompt(covered: PartMessage[], nowDate: string, overBudget: boolean): string {
  // 有界增长阀:一旦携带的 summary 超预算,就让模型**降级**(同一套阶梯)而非只追加 —— 否则每轮
  // 重发的头块会无限增长(递归膨胀失败模式)。
  const capNote = overBudget ? `\n\n${SUMMARY_OVER_BUDGET_NOTE}` : "";
  return `\
# Current date

${nowDate} — anchor time-bound findings against this (see "Stale time-bound answer").

# Earlier conversation content to fold into the checkpoint

This is a run of the OLDEST conversation content (it may begin with a prior checkpoint summary at
the top — re-emit its facts verbatim, then fold in everything below it). Treat it as the "current
summary + new turns" input the format describes.

${renderCovered(covered)}

# Task

Produce the UPDATED checkpoint summary (<analysis> scratchpad first, then the <summary> block) —
cumulative (re-include everything still true), concrete data preserved verbatim.${capNote}`;
}

/**
 * 两个模型档都失败时的确定性本地 checkpoint —— 绝不抛(floor 是溢出前最后一道守卫)。抽出 Hermes 静态兜底会保留的
 * 续接锚:最近的用户诉求 + 已采取的动作。刻意简短,且**不**转储工具**输出**(最可能藏密之处);已 offload 的
 * 工具输出仍可经 `view_tool_call` 恢复。
 */
function buildStaticFallback(covered: PartMessage[]): string {
  const textOf = (pm: PartMessage): string => {
    const p = pm.part as { type?: string; text?: string };
    return p.type === "text" ? (p.text ?? "") : "";
  };
  const lastUserAsk = [...covered].reverse().find((pm) => pm.role === "user" && textOf(pm).trim().length > 0);
  const lastAssistantNote = [...covered]
    .reverse()
    .find((pm) => pm.role === "assistant" && textOf(pm).trim().length > 0);
  const toolCount = covered.filter((pm) => pm.address.by === "tool").length;

  const lines = [
    "## Checkpoint (fallback — LLM summarizer unavailable)",
    "Earlier conversation content was compacted but could not be summarized by the model. Compacted tool",
    "outputs remain recoverable via `view_tool_call`; this is a thin continuation anchor, not a complete record.",
  ];
  if (lastUserAsk) lines.push(`- Most recent user request: "${cap(textOf(lastUserAsk).trim(), 500)}"`);
  if (toolCount > 0) lines.push(`- Actions: ${toolCount} tool call(s) in the compacted span.`);
  if (lastAssistantNote) lines.push(`- Last assistant note: "${cap(textOf(lastAssistantNote).trim(), 500)}"`);
  return lines.join("\n");
}

const log = getLogger("compaction-summarizer");

export function createSummarizer(deps: CompactionDeps): SummarizeReducer {
  const modelId = deps.compactionModel.id;

  return async (covered) => {
    // UTC 日期足以做 staleness 锚定;(cache 稳定的)规则在宪法里。
    const nowDate = new Date().toISOString().slice(0, 10);
    // Σ-cap:一旦携带的 summary 超预算,启动降级阶梯,使每轮重发的头块在长任务上保持有界 —— 否则无限增长(膨胀)。
    const overBudget = priorSummaryOverBudget(covered);
    const prompt = buildUserPrompt(covered, nowDate, overBudget);

    try {
      // 惰性解析模型 —— 只在 floor 真正触发时,绝不在构造期。
      // soft-timeout:floor 跑在 prepareStep 里(prepareStep 无 abortSignal 入参,SDK 的 stepMs 也无法中断已 parked
      // 的 await),压缩模型 hang 住会拖死整个 turn。给它自己的 AbortSignal.timeout —— 超时不是"放弃压缩",而是走下面
      // catch 的确定性静态兜底(仍产出 checkpoint、仍压下上下文),保证压缩永远有界完成。见 config 常量说明。
      const { text } = await aiGenerateText({
        model: deps.createModel(modelId),
        instructions: FLOOR_SUMMARY_INSTRUCTIONS,
        prompt,
        abortSignal: AbortSignal.timeout(COMPACTION_SUMMARIZE_TIMEOUT_MS),
      });
      const content = extractSummaryBlock(text).trim();
      if (content.length > 0) {
        const reducedTokens = estimateTokens({ type: "text", text: content });
        log.info("compaction.summary_minted", {
          taskId: deps.taskId,
          modelId,
          coveredParts: covered.length,
          summaryChars: content.length,
          overBudget,
        });
        return { content, reducedTokens };
      }
      log.warn("compaction.summary_empty", { taskId: deps.taskId, modelId }); // 空视为失败 → 静态兜底
    } catch (error) {
      // AbortSignal.timeout 触发 → TimeoutError;单独标注以便区分"模型 hang" vs 其它失败(两者都降级到静态兜底)。
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      log.warn("compaction.summary_failed", { taskId: deps.taskId, modelId, timedOut, error });
    }

    // 模型失败 / 空 → 确定性静态兜底(floor 处绝不抛)。
    const content = buildStaticFallback(covered);
    log.warn("compaction.summary_static_fallback", {
      taskId: deps.taskId,
      coveredParts: covered.length,
      summaryChars: content.length,
    });
    return { content, reducedTokens: estimateTokens({ type: "text", text: content }) };
  };
}
