/**
 * 压缩**质量评测**(LLM-as-judge)—— 给单个 part 的一次压缩(raw → compacted)打分:丢没丢要紧信息、是否忠实、
 * method 用得对不对。只读、不写库,供 admin「上下文压缩」tab 的逐 part「评测」按钮调用。
 *
 * 与 `inspect.ts` 的关系:inspect 重建"压成什么样",evaluate 判"压得好不好"。二者共用 part 文本投影
 * (`textOf` / `toolNameOf`)。judge 看**完整** raw(inspect 的 rawText 是 preview 截断的,不足以判丢失),
 * 仅在超大时按字符上限兜底截断以控成本。
 */

import { compactionEvalSchema, type AppMessage } from "@zapvol/common";

import { aiStreamStructured } from "../ai";
import { buildRawParts, textOf, toolNameOf } from "./inspect";
import { addressKey } from "./part-message";
import { type CompactionMethod, type SnapshotEntry } from "./snapshot-store";

/** 评审模型 —— 独立、能力够(与 prompt 评审同款);评审要中立,不用被评任务自己的模型。 */
const JUDGE_MODEL = "anthropic/claude-sonnet-4.6";

/** 喂给 judge 的单侧字符上限(控成本);原文与压缩后**两侧**都受限,超出在末尾标注截断。 */
const MAX_EVAL_CHARS = 24000;

/** 按上限截断,超出部分标注,防止超大内容把 judge 请求撑爆(两侧对称)。 */
function cap(text: string): string {
  return text.length > MAX_EVAL_CHARS
    ? `${text.slice(0, MAX_EVAL_CHARS)}\n…[truncated ${text.length - MAX_EVAL_CHARS} chars for evaluation]`
    : text;
}

const METHOD_DESC: Record<CompactionMethod, string> = {
  trim: "deterministic truncation — the tail of the content was cut to fit a size limit",
  llm: "an LLM rewrote the content into a shorter gist",
  drop: "the content was replaced with a recoverable pointer — the agent can re-fetch the original via view_tool_call, so nothing is permanently lost",
};

const JUDGE_INSTRUCTIONS = `You are evaluating a CONTEXT-COMPACTION operation performed by an AI agent runtime. To stay within the context window, the runtime compacts earlier tool outputs / messages. You are given ONE such operation: the ORIGINAL content, what it was COMPACTED into, and the METHOD used.

Judge whether the compaction is good — whether it preserved the information that matters for the agent to keep working, whether the compacted form is faithful (no misrepresentation or fabrication), and whether it is still actionable.

Weigh:
- Fidelity: does the compacted form keep the essential facts, results, identifiers, and errors of the original? Which important items (if any) were lost or obscured?
- Actionability: could the agent still act correctly using only the compacted form?
- Method fit: trim can cut off the important tail; an llm gist can omit or distort; a drop is recoverable, so it is low-risk unless that content was about to be needed inline.

Be strict about MAJOR losses (a dropped error code, a truncated final answer, a distorted number). Do NOT penalize discarding bulky, re-fetchable, or clearly irrelevant detail — that is compaction working as intended. If the original was truncated for this evaluation, judge only what you can see and say so in the reasoning.

Return the verdict in the required structure.`;

function buildPrompt(raw: string, compacted: string, method: CompactionMethod, toolName: string | null): string {
  return [
    `Compaction method: ${method} — ${METHOD_DESC[method]}.`,
    toolName ? `Source: output of tool "${toolName}".` : "Source: assistant message content.",
    `--- ORIGINAL ---\n${cap(raw)}`,
    `--- COMPACTED ---\n${cap(compacted)}`,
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
 * Stream a judge verdict on one part's compaction as a structured object (partials arrive as the model
 * writes them — the UI renders them live via `useObject`). Returns null when the part isn't found or
 * wasn't compacted (a kept part has no snapshot → nothing to evaluate); the caller then 404s before any
 * stream starts. The reduction lookup is done up front so that decision precedes streaming.
 */
export async function streamCompactionEval(input: CompactionEvalInput) {
  const parts = await buildRawParts(input.messages);
  const pm = parts.find((p) => addressKey(p.address) === input.partKey);
  if (!pm) return null;

  const snap = input.snapshots.find((s) => s.key === input.partKey)?.entry;
  if (!snap || snap.kind !== "part") return null; // only reduced parts (trim/llm/drop) are evaluable

  return aiStreamStructured({
    modelId: JUDGE_MODEL,
    instructions: JUDGE_INSTRUCTIONS,
    prompt: buildPrompt(textOf(pm.part), textOf(snap.part), snap.method, toolNameOf(pm.part)),
    schema: compactionEvalSchema,
  });
}
