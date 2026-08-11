/**
 * 【内省 introspection】压缩**质量评测**(LLM-as-judge)—— 给单个 part 的一次压缩(raw → compacted)打分:丢没丢要紧信息、是否忠实、
 * method 用得对不对。只读、不写库,供 admin「上下文压缩」tab 的逐 part「评测」按钮调用。
 *
 * 与 `inspect.ts` 的关系:inspect 重建"压成什么样",evaluate 判"压得好不好"。二者共用 part 文本投影
 * (`textOf` / `toolNameOf`)。judge 看**完整** raw(inspect 的 rawText 是 preview 截断的,不足以判丢失),
 * 仅在超大时按字符上限兜底截断以控成本。
 *
 * 两条评审路径分工不同:
 *   - **per-part**(trim/llm/drop):判这一次削减好不好 —— 没有可调 prompt(trim/drop 是确定性的,llm 是逐 part 改写)。
 *   - **summary fold**:摘要由一份**可调**的宪法 prompt(`ROLLING_SUMMARY_INSTRUCTIONS`)生成,所以这里把评审升级为**审 prompt**——
 *     judge 连同宪法一起看,把每个缺陷**归因**到「prompt 缺口(该加/该收紧的指令)」还是「model 走样(prompt 已讲清但模型没照做)」,
 *     只对前者给出具体的改 prompt 建议(`promptFindings`)。这正是"结果不好 → 大概率 prompt 有问题"的落点。
 */

import { compactionEvalSchema, type AppMessage } from "@aibuddy/common";

import { aiStreamStructured } from "../ai";
import { ROLLING_SUMMARY_INSTRUCTIONS } from "../prompts/rolling-summary-instructions";
import { buildRawParts, textOf } from "./inspect";
import { addressKey, toolNameOf } from "./part-message";
import { type CompactionMethod, type SnapshotEntry } from "./snapshot/snapshot-store";
import { cap } from "./utils/text";

/** 评审模型 —— 独立、能力够(与 prompt 评审同款);评审要中立,不用被评任务自己的模型。 */
const JUDGE_MODEL = "anthropic/claude-sonnet-4.6";

/** 喂给 judge 的单侧字符上限(控成本);原文与压缩后**两侧**都受限,`cap` 超出在末尾标注截断(共用 utils/text)。 */
const MAX_EVAL_CHARS = 24000;

const METHOD_DESC: Record<CompactionMethod, string> = {
  trim: "deterministic truncation — the tail of the content was cut to fit a size limit",
  llm: "an LLM rewrote the content into a shorter gist",
  drop: "the content was purged from context — a tool declared it disposable (e.g. reflect), so its input/output are elided to a stub and are NOT recoverable by the agent",
};

/** 折叠(rolling summary)—— 多个源 part 被 LLM 归并成一段推进式摘要,整体替换那段前缀。与三种 per-part method 不同轴,故单列。 */
const SUMMARY_METHOD_DESC =
  "many earlier parts (tool outputs and messages) were folded into a single rolling summary — an LLM-written gist that replaces that whole span of the transcript in the context prefix, and is NOT individually recoverable";

const JUDGE_INSTRUCTIONS = `You are evaluating a CONTEXT-COMPACTION operation performed by an AI agent runtime. To stay within the context window, the runtime compacts earlier tool outputs / messages. You are given ONE such operation: the ORIGINAL content, what it was COMPACTED into, and the METHOD used.

Judge whether the compaction is good — whether it preserved the information that matters for the agent to keep working, whether the compacted form is faithful (no misrepresentation or fabrication), and whether it is still actionable.

Weigh:
- Fidelity: does the compacted form keep the essential facts, results, identifiers, and errors of the original? Which important items (if any) were lost or obscured?
- Actionability: could the agent still act correctly using only the compacted form?
- Method fit: trim can cut off the important tail; an llm gist can omit or distort; a drop purges the content entirely and is NOT recoverable, so it is high-risk unless the content was genuinely disposable.

Be strict about MAJOR losses (a dropped error code, a truncated final answer, a distorted number). Do NOT penalize discarding bulky, re-fetchable, or clearly irrelevant detail — that is compaction working as intended. If the original was truncated for this evaluation, judge only what you can see and say so in the reasoning.

Return the verdict in the required structure. Leave promptFindings empty — this reduction has no tunable prompt to critique.`;

/**
 * Summary-fold judge — the summary is produced by a TUNABLE prompt, so evaluation doubles as a PROMPT
 * AUDIT: you are given the exact generating prompt (the "constitution"), the source it folded, and the
 * summary it produced, and must trace defects back to the prompt. This is why the summary path exists as
 * its own judge instead of reusing the per-part one.
 */
const SUMMARY_JUDGE_INSTRUCTIONS = `You are auditing the PROMPT that generates an AI agent's rolling task summary (context compaction). The summary is the agent's working memory — it folds many earlier conversation parts into one digest that the agent re-reads every future turn. You are given THREE things: the exact GENERATING PROMPT (the "constitution", including its own stated output format, preservation precedence, and named failure modes), the ORIGINAL source parts it folded, and the SUMMARY it produced.

The premise: the summary is a deterministic product of the prompt, so a bad summary is usually a PROMPT defect. Your job is to find those defects and propose prompt fixes.

Step 1 — Judge the summary itself: is it faithful (no fabrication / distortion), and does it preserve what the agent needs to keep working (load-bearing conclusions, user intent/asks, deliverable paths, safety rules)? List concretely lost or distorted items in lostItems. Do NOT penalize dropping process, bulky detail, or anything the constitution deliberately sheds — that is the summary working as intended.

Step 2 — Attribute each real defect (this is the point of the audit), and put the prompt-attributable ones in promptFindings:
- PROMPT GAP → a prompt finding. The prompt is missing an instruction, states it too weakly, or is ambiguous, and that let the defect through. Map it to the specific constitution section or named failure mode where the guard is missing/weak, and give a concrete, MINIMAL prompt edit that would prevent it. Prefer strengthening an existing rule over adding a new one; do not propose edits the constitution already makes (that just means the model ignored a clear rule → not a gap).
- MODEL SLIP → NOT a prompt finding. The constitution already forbids it clearly and the model ignored it. Note it in reasoning; leave it out of promptFindings.

Keep promptFindings high-signal: only genuine, prompt-attributable defects with actionable edits. A clean summary yields an empty promptFindings and an 'ok' verdict. Judge only what you can see; if content was truncated for this evaluation, say so in the reasoning.

Return the verdict in the required structure.`;

function buildPrompt(raw: string, compacted: string, method: CompactionMethod, toolName: string | null): string {
  return [
    `Compaction method: ${method} — ${METHOD_DESC[method]}.`,
    toolName ? `Source: output of tool "${toolName}".` : "Source: assistant message content.",
    `--- ORIGINAL ---\n${cap(raw, MAX_EVAL_CHARS)}`,
    `--- COMPACTED ---\n${cap(compacted, MAX_EVAL_CHARS)}`,
  ].join("\n\n");
}

/**
 * Prompt for a fold audit: the GENERATING PROMPT (constitution) is included so the judge can trace
 * defects back to it; ORIGINAL is the concatenation of every folded source part, COMPACTED is the summary.
 * The constitution is the reference the judge critiques against, so it's sent verbatim (not capped) —
 * capping the source/summary is enough to bound cost, and truncating the prompt would hide the very gaps.
 */
function buildSummaryPrompt(raw: string, summary: string, foldedCount: number): string {
  return [
    `Compaction method: summary — ${SUMMARY_METHOD_DESC}.`,
    `Source: ${foldedCount} earlier conversation parts, concatenated below in order, folded into one summary.`,
    `--- GENERATING PROMPT (the constitution under audit) ---\n${ROLLING_SUMMARY_INSTRUCTIONS}`,
    `--- ORIGINAL (${foldedCount} folded source parts) ---\n${cap(raw, MAX_EVAL_CHARS)}`,
    `--- COMPACTED (rolling summary) ---\n${cap(summary, MAX_EVAL_CHARS)}`,
  ].join("\n\n");
}

export interface CompactionEvalInput {
  /** Durable transcript (same shape inspect consumes) — the FULL raw part text is read from here. */
  messages: AppMessage[];
  /** The task's compaction snapshots — the compacted form + method come from the part snapshot. */
  snapshots: Array<{ key: string; entry: SnapshotEntry }>;
  /** Content-addressed key of the part to judge. */
  partKey: string;
}

/**
 * Stream a judge verdict on one compaction as a structured object (partials arrive as the model writes
 * them — the UI renders them live via `useObject`). Two evaluable shapes, keyed by the snapshot found at
 * `partKey`:
 *   - a reduced part (`kind: "part"`, trim/llm/drop) → ORIGINAL = the raw part, COMPACTED = its reduced form;
 *   - a summary fold (`kind: "summary"`, key `summary:<coverage>`) → ORIGINAL = every source part folded under
 *     this generation's coverage boundary (conversation order), COMPACTED = the rolling summary text.
 * Returns null when there's no snapshot (a kept part — nothing to evaluate), the entry is a non-evaluable
 * meta snapshot (anchor), or the referenced part/boundary can't be resolved; the caller then 404s before any
 * stream starts. The lookup is done up front so that decision precedes streaming.
 */
export async function streamCompactionEval(input: CompactionEvalInput) {
  const snap = input.snapshots.find((s) => s.key === input.partKey)?.entry;
  if (!snap) return null; // no snapshot at this key → kept part, nothing was compacted

  const parts = await buildRawParts(input.messages);

  if (snap.kind === "summary") {
    // Fold has no single raw part — reconstruct ORIGINAL from the folded span (prefix up to the coverage
    // boundary, in conversation order; the internal step-start marker carries no content).
    const coverageIdx = parts.findIndex((p) => addressKey(p.address) === snap.coverage);
    if (coverageIdx < 0) return null;
    const folded = parts.slice(0, coverageIdx + 1).filter((p) => p.part.type !== "step-start");
    const raw = folded.map((p) => textOf(p.part)).join("\n\n");
    return aiStreamStructured({
      modelId: JUDGE_MODEL,
      instructions: SUMMARY_JUDGE_INSTRUCTIONS,
      prompt: buildSummaryPrompt(raw, snap.content, folded.length),
      schema: compactionEvalSchema,
    });
  }

  if (snap.kind !== "part") return null; // anchor / other meta entries aren't evaluable

  const pm = parts.find((p) => addressKey(p.address) === input.partKey);
  if (!pm) return null;

  return aiStreamStructured({
    modelId: JUDGE_MODEL,
    instructions: JUDGE_INSTRUCTIONS,
    prompt: buildPrompt(textOf(pm.part), textOf(snap.part), snap.method, toolNameOf(pm.part)),
    schema: compactionEvalSchema,
  });
}
