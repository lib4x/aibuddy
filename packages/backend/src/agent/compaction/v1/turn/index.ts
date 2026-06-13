// Turn-level compaction strategy barrel.
//
// `turn/` owns the rolling fold (`fold.ts` + `fold-prompt.ts` + `fold-llm.ts`):
// merge one finished turn into the cumulative rolling summary. The
// strategy-agnostic job driver lives one level up in `../turn-job.ts`.
//
// `sanitizeForLLM` re-exported here for callers reaching turn-level utilities
// through this barrel (it physically lives in `../../utils/sanitize`).
export { foldTurnIntoSummary, type FoldResult } from "./fold";
export { sanitizeForLLM } from "../../utils/sanitize";
