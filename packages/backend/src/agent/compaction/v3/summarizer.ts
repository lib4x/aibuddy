/**
 * The real `advanceSummary` (FLOOR) lever for v3 — mint a dense, STRUCTURED checkpoint summary of a
 * covered prefix. Deps-coupled (needs the model), so it lives here and is injected into the engine,
 * mirroring `tool-shrink`. `covered` already includes the prior summary part at its head (restore
 * collapsed it), so folding is naturally incremental — the prior checkpoint is re-emitted + this
 * increment added.
 *
 * Reuse over reinvention: the summary QUALITY (structured fact sections, preservation ladder,
 * temporal anchoring, redaction discipline, known-failure-mode defaults) is the hard part and the
 * project already solved it in the rolling summarize constitution (`ROLLING_SYSTEM_PROMPT`). v3
 * reuses that constitution verbatim rather than carrying a thin bespoke prompt that drifts from it.
 *
 * Robustness mirrors the battle-tested `turn/summarize-llm.ts`:
 *   - primary → fallback model chain (uses `compactionFallbackModelId` when present);
 *   - EMPTY output is treated as a FAILURE (never silently store a blank summary that would erase
 *     the covered prefix — Hermes #11978/#11914);
 *   - on TOTAL failure it does NOT throw. The floor is the last resort before context overflow, so
 *     it must never itself fail the turn: it returns a DETERMINISTIC static fallback built locally
 *     from the covered parts (the recent user ask + the actions taken), so a floor miss degrades to
 *     a thin-but-valid checkpoint instead of blowing up preflight. The raw stays recoverable via
 *     `view_turn`.
 *
 * Store-agnostic: returns `{ content, reducedTokens }`; `derive` persists the SummarySnapshot.
 */

import { aiGenerateText } from "../../ai";
import { ROLLING_SYSTEM_PROMPT, SUMMARY_BUDGET_TOKENS, SUMMARY_OVER_BUDGET_NOTE } from "../summarize-constitution";
import type { CompactionDeps } from "../types";
import { estimateTokens } from "../utils/messages";
import { stringifyValue } from "../utils/text";
import { cap, extractSummaryBlock } from "../utils/transcript";
import type { DeriveDeps } from "./derive";
import { TASK_CONTEXT_HEADER } from "./levers";
import type { PartMessage } from "./part-message";

/** Per-part char cap when rendering the covered prefix into the summarize prompt (bounds input). */
const MAX_PART_CHARS = 6000;
/**
 * Total char budget for the rendered body. ~30K tokens — safely inside the compaction model's
 * window (200K) alongside the constitution + the model's written output. Over-budget bodies keep
 * the head + tail (protect the oldest context + the most recent) and drop the middle with a note.
 */
const MAX_BODY_CHARS = 120_000;

/** Pull the textual content out of a part for the summary prompt. */
function renderPart(pm: PartMessage): string {
  const p = pm.part as { type?: string; text?: string };
  let body = p.type === "text" || p.type === "reasoning" ? (p.text ?? "") : stringifyValue(pm.part);
  // A prior summary in `covered` was RENDERED with the `## Task Context` header (makeSummaryPart);
  // strip it before folding so the header isn't echoed into the new summary + re-added downstream.
  if (body.startsWith(TASK_CONTEXT_HEADER)) body = body.slice(TASK_CONTEXT_HEADER.length).trimStart();
  return cap(body, MAX_PART_CHARS);
}

/** Render covered parts as a role-prefixed transcript, bounded to `MAX_BODY_CHARS` (keep head+tail). */
function renderCovered(covered: PartMessage[]): string {
  const lines = covered.map((pm) => `${pm.role.toUpperCase()}: ${renderPart(pm)}`).filter((l) => l.trim().length > 0);
  const body = lines.join("\n\n");
  if (body.length <= MAX_BODY_CHARS) return body;
  const head = Math.floor(MAX_BODY_CHARS * 0.6);
  const tail = MAX_BODY_CHARS - head;
  return `${body.slice(0, head)}\n\n…[middle truncated — recover earlier turns via view_turn]…\n\n${body.slice(-tail)}`;
}

/**
 * Whether the prior checkpoint (covered[0], if it is a rendered summary) already exceeds the
 * Σ-budget — the trigger for the demotion ladder. covered[0] carries the `TASK_CONTEXT_HEADER` iff
 * restore placed a prior summary at the head; anything else means no prior summary to demote yet.
 */
function priorSummaryOverBudget(covered: PartMessage[]): boolean {
  const head = covered[0]?.part as { type?: string; text?: string } | undefined;
  if (head?.type !== "text" || typeof head.text !== "string" || !head.text.startsWith(TASK_CONTEXT_HEADER))
    return false;
  return covered[0].tokens > SUMMARY_BUDGET_TOKENS; // .tokens already estimated at reconstruct/restore
}

/** Build the per-call user prompt: the temporal anchor value + the covered content + optional Σ-cap. */
function buildUserPrompt(covered: PartMessage[], nowDate: string, overBudget: boolean): string {
  // Bounded-growth valve: once the carried summary passes budget, tell the model to DEMOTE (the same
  // ladder the rolling engine uses) instead of only appending — else the head block, re-sent every
  // turn, grows without bound (recursive-bloat failure mode).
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
 * Deterministic local checkpoint when BOTH model tiers fail — never throws (the floor is the last
 * guard before overflow). Extracts the continuation anchors Hermes' static fallback keeps: the most
 * recent user ask + the actions taken. Deliberately terse and does NOT dump tool OUTPUTS (the most
 * likely place for secrets); the raw remains recoverable via `view_turn`.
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
    "Earlier conversation content was compacted but could not be summarized by the model; it remains",
    "recoverable in full via `view_turn`. This is a thin continuation anchor, not a complete record.",
  ];
  if (lastUserAsk) lines.push(`- Most recent user request: "${cap(textOf(lastUserAsk).trim(), 500)}"`);
  if (toolCount > 0) lines.push(`- Actions: ${toolCount} tool call(s) in the compacted span.`);
  if (lastAssistantNote) lines.push(`- Last assistant note: "${cap(textOf(lastAssistantNote).trim(), 500)}"`);
  return lines.join("\n");
}

export function createSummarizer(deps: CompactionDeps): DeriveDeps["advanceSummary"] {
  const log = deps.logger.child({ module: "compaction-v3-summarizer" });

  // primary → fallback tiers, mirroring turn/summarize-llm.ts.
  const tiers: { modelId: string; tier: "primary" | "fallback" }[] = [
    { modelId: deps.compactionModel.id, tier: "primary" },
  ];
  if (deps.compactionFallbackModelId) tiers.push({ modelId: deps.compactionFallbackModelId, tier: "fallback" });

  return async (covered) => {
    // UTC date is enough for staleness anchoring; the (cache-stable) rule lives in the constitution.
    const nowDate = new Date().toISOString().slice(0, 10);
    // Σ-cap: once the carried summary passes budget, engage the demotion ladder so the head block
    // (re-sent every turn) stays bounded on long tasks — else it grows without limit (bloat).
    const overBudget = priorSummaryOverBudget(covered);
    const prompt = buildUserPrompt(covered, nowDate, overBudget);

    for (const { modelId, tier } of tiers) {
      try {
        // Resolve the model lazily — only when the floor actually fires, never at construction.
        const { text } = await aiGenerateText({
          model: deps.createModel(modelId),
          system: ROLLING_SYSTEM_PROMPT,
          prompt,
        });
        const content = extractSummaryBlock(text).trim();
        if (content.length > 0) {
          const reducedTokens = estimateTokens({ type: "text", text: content });
          log.info("compaction.v3_summary_minted", {
            taskId: deps.taskId,
            modelId,
            tier,
            coveredParts: covered.length,
            summaryChars: content.length,
            overBudget,
          });
          return { content, reducedTokens };
        }
        log.warn("compaction.v3_summary_empty", { taskId: deps.taskId, modelId, tier }); // empty → try next tier / fallback
      } catch (error) {
        log.warn("compaction.v3_summary_failed", { taskId: deps.taskId, modelId, tier, error });
      }
    }

    // Both tiers failed / empty → deterministic static fallback (never throw at the floor).
    const content = buildStaticFallback(covered);
    log.warn("compaction.v3_summary_static_fallback", {
      taskId: deps.taskId,
      coveredParts: covered.length,
      summaryChars: content.length,
    });
    return { content, reducedTokens: estimateTokens({ type: "text", text: content }) };
  };
}
