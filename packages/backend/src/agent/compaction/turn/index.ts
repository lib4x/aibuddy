// Turn-level compaction primitives — ENGINE-AGNOSTIC (rolling + segmented share these).
//
// `turn/` owns the turn → summary mechanics, independent of which engine drives it:
//   - `summarize.ts` / `summarize-prompt.ts` / `summarize-llm.ts` — `summarizeTurn`, the core
//     compaction call. `mode: "rolling"` summarizes into a cumulative narrative;
//     `mode: "segmented"` summarizes one turn alone.
//   - `facts.ts` — the segmented facts store (parse / merge / render): durable
//     union-facts (side-effects / decisions / constraints / ruled-out / facts) the LLM
//     extracts per turn, unioned across turns in code at read time.
//   - `reconstruct.ts` — `pickTurnUserAndAssistant`, repo-messages → `Turn`.
//
// The job DRIVERS that call these (`v1/turn-job.ts` rolling, `v2/turn-job.ts`
// segmented) live under their engine dirs; the shared mechanics live here.
//
// `sanitizeForLLM` re-exported for callers reaching turn-level utilities through
// this barrel (it physically lives in `../utils/sanitize`).
export { summarizeTurn, type SummarizeResult } from "./summarize";
export { parseFactsBlock, mergeFacts, appendFactsBlock, factTopics } from "./facts";
export { pickTurnUserAndAssistant } from "./reconstruct";
export { sanitizeForLLM } from "../utils/sanitize";
