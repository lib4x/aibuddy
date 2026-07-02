// Turn-level compaction primitives — the turn → summary mechanics used by the rolling engine:
//   - `summarize.ts` / `summarize-prompt.ts` / `summarize-llm.ts` — `summarizeTurn`, the core
//     compaction call (`mode: "rolling"` cumulative narrative; `mode: "cc"` A/B test prompt).
//   - `reconstruct.ts` — `pickTurnUserAndAssistant`, repo-messages → `Turn`.
//
// The job DRIVER that calls these (`v1/turn-job.ts`) lives under its engine dir. `sanitizeForLLM`
// re-exported for callers reaching turn-level utilities through this barrel (it physically lives
// in `../utils/sanitize`).
export { summarizeTurn, type SummarizeResult } from "./summarize";
export { pickTurnUserAndAssistant } from "./reconstruct";
export { sanitizeForLLM } from "../utils/sanitize";
