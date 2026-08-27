/**
 * 【内省 introspection】压缩**质量评测**(LLM-as-judge)—— 给单个 part 的一次压缩(raw → compacted)打分:丢没丢要紧信息、是否忠实、
 * method 用得对不对。只读、不写库,供 admin「上下文压缩」tab 的逐 part「评测」按钮调用。
 *
 * 与 `inspect.ts` 的关系:inspect 重建"压成什么样",evaluate 判"压得好不好"。二者共用 part 文本投影
 * (`textOf` / `toolNameOf`)。judge 看**完整** raw(inspect 的 rawText 是 preview 截断的,不足以判丢失),
 * 仅在超大时按字符上限兜底截断以控成本。
 *
 * Per-part evaluation judges one reduction. Summary evaluation also receives its generating
 * instructions so demonstrated defects can be attributed to either a prompt gap or a model slip.
 */

import { compactionEvalSchema, type AppMessage } from "@aibuddy/common";
import { aiStreamStructured } from "@aibuddy/ai";

import { buildRawParts, textOf } from "./inspect";
import { addressKey, toolNameOf } from "./part-message";
import { type CompactionMethod, type SnapshotEntry } from "./snapshot/snapshot-store";
import { SUMMARY_INSTRUCTIONS } from "./summary-instructions";
import { truncateString } from "./utils/text";

/** 评审模型 —— 独立、能力够(与 prompt 评审同款);评审要中立,不用被评任务自己的模型。 */
const JUDGE_MODEL = "anthropic/claude-sonnet-4.6";

/** Per-input character budget; oversized content retains both head and tail. */
const MAX_EVAL_CHARS = 24000;

const METHOD_DESC: Record<CompactionMethod, string> = {
  trim: "deterministic truncation — the tail of the content was cut to fit a size limit",
  llm: "an LLM rewrote the content into a shorter gist",
  drop: "the content was purged from context — a tool declared it disposable (e.g. reflect), so its input/output are elided to a stub and are NOT recoverable by the agent",
};

/** 折叠(rolling summary)—— 多个源 part 被 LLM 归并成一段推进式摘要,整体替换那段前缀。与三种 per-part method 不同轴,故单列。 */
const SUMMARY_METHOD_DESC =
  "many earlier parts (tool outputs and messages) were folded into a single rolling summary — an LLM-written gist that replaces that whole span of the transcript in the context prefix, and is NOT individually recoverable";

const VERDICT_RUBRIC = `Use this severity rubric:
- ok: no important loss or distortion; the agent can continue correctly.
- minor: a specific but tolerable loss that does not change the next correct action, acceptance criteria,
  or safety posture.
- major: a loss, contradiction, or fabrication that could change an action, result, user-visible answer,
  acceptance criterion, recovery path, or safety/privacy/security behavior.

Set faithful to false for contradiction, fabrication, or materially misleading representation. Record
omissions in lostItems; an omission alone does not make faithful false unless what remains becomes
misleading. Every lostItems entry must name concrete source information, not a generic quality concern.`;

const JUDGE_INSTRUCTIONS = `You are evaluating one context-compaction operation performed by an AI
agent runtime. You receive the original content, its compacted replacement, and the method used.

Judge whether the replacement faithfully preserves the information needed for the agent to continue
working and whether it remains actionable.

Weigh:
- Fidelity: are essential facts, results, identifiers, errors, and user requirements preserved without
  distortion or fabrication?
- Actionability: could the agent still act correctly using only the compacted form?
- Method fit: trim may remove an important tail; an LLM gist may omit or distort; drop is appropriate
  only for genuinely disposable content because the removed content is not recoverable.

Treat dropped error codes, final answers, identifiers, constraints, and distorted numbers as major
losses. Do not penalize removal of bulky, recoverable, duplicated, or irrelevant detail. If an input is
marked truncated, judge only the visible content and acknowledge that limitation.

${VERDICT_RUBRIC}

Return the verdict in the required structure. Leave promptFindings empty because this reduction has no
tunable prompt to critique.`;

/** Summary folds include their generating instructions so defects can be attributed accurately. */
const SUMMARY_JUDGE_INSTRUCTIONS = `You are auditing an AI agent's rolling-summary compaction. The
summary replaces earlier conversation content and becomes the agent's working memory. You receive the
generating instructions, the original folded content, and the produced summary.

First judge the result for fidelity and actionability. Identify concrete lost or distorted user intent,
unresolved obligations, deliverable handles, conclusions, identifiers, values, and safety constraints.
Do not penalize removal explicitly allowed by the generating instructions, such as process traces,
duplication, or low-value detail.

Then attribute each real defect without assuming its cause:

- Prompt gap: an instruction is missing, ambiguous, contradictory, or too weak. Add a promptFinding that
  names the relevant section and proposes the smallest concrete edit that would prevent the defect.
- Model slip: the instructions already address the issue clearly, but the output did not follow them.
  Explain it in reasoning and do not add a promptFinding.
- Input limitation: the visible source is truncated or insufficient to establish the defect. State the
  limitation instead of guessing a cause.

Keep promptFindings empty when there is no demonstrated prompt defect. Never propose a rule already
present in the generating instructions.

${VERDICT_RUBRIC}

Return the verdict in the required structure.`;

function formatPromptSection(label: string, content: string): string {
  return `--- ${label} ---\n\n${content}\n\n--- END ${label} ---`;
}

function evalContent(content: string): string {
  const side = Math.floor(MAX_EVAL_CHARS / 2);
  return truncateString(content, side, side);
}

function buildPrompt(
  raw: string,
  compacted: string,
  method: CompactionMethod,
  role: string,
  toolName: string | null,
  offloadRef: string | undefined,
): string {
  return [
    `Compaction method: ${method} — ${METHOD_DESC[method]}.`,
    toolName ? `Source: ${role} output of tool "${toolName}".` : `Source: ${role} message content.`,
    offloadRef
      ? `Recoverability: the full original is available to the agent through view_tool_call (${offloadRef}).`
      : "Recoverability: no durable recovery handle is available to the agent.",
    formatPromptSection("ORIGINAL", evalContent(raw)),
    formatPromptSection("COMPACTED", evalContent(compacted)),
  ].join("\n\n");
}

/**
 * The generating instructions stay intact; source and summary content are capped independently.
 */
function buildSummaryPrompt(raw: string, summary: string, foldedCount: number): string {
  return [
    `Compaction method: summary — ${SUMMARY_METHOD_DESC}.`,
    `Source: ${foldedCount} earlier conversation parts, concatenated below in order, folded into one summary.`,
    formatPromptSection("GENERATING INSTRUCTIONS", SUMMARY_INSTRUCTIONS),
    formatPromptSection(`ORIGINAL (${foldedCount} FOLDED PARTS)`, evalContent(raw)),
    formatPromptSection("COMPACTED SUMMARY", evalContent(summary)),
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
    const raw = folded
      .map((p) => {
        const toolName = toolNameOf(p.part);
        const source = toolName ? `${p.role.toUpperCase()} TOOL ${toolName}` : p.role.toUpperCase();
        return `${source}: ${textOf(p.part)}`;
      })
      .join("\n\n");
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
    prompt: buildPrompt(textOf(pm.part), textOf(snap.part), snap.method, pm.role, toolNameOf(pm.part), snap.offloadRef),
    schema: compactionEvalSchema,
  });
}
