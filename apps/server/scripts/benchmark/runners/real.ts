/**
 * Real AgentRunner — wires runAgentLoop to a fresh sandboxed task for each
 * benchmark case run. NOT YET IMPLEMENTED.
 *
 * Why deferred:
 *   - Case-author needs to confirm which tier/model is the controlled variable
 *     (don't want benchmark noise from API key tier differences).
 *   - Tool registration: MCP / browser_bridge are environment-coupled —
 *     benchmark wants deterministic tool surface.
 *   - DB lifecycle: each case run should be isolated; auto-cleanup or
 *     tagged-task strategy is a design choice.
 *
 * Once those are decided, implementation roughly mirrors `compaction-worker.ts`:
 *   1. Create a fresh task row + seed user message
 *   2. Build NodeSandbox + CompactionDeps (with all 3 V4 repos)
 *   3. Build ZapvolContext with toolDeps.compactionRepo (V4 view_turn)
 *   4. Build agentConfig (hardcoded tier / model for the bench)
 *   5. Drive runAgentLoop in a loop until completion / maxTurns / error
 *   6. Collect per-step metrics from `stepUsages`, tool calls from message parts
 *   7. Diff fs after vs before for `fsChanges`
 *   8. Query `task_tool_compaction` for `contextLengthErrors` audit count
 */

import type { AgentRunner, AgentRunnerInput, AgentRunnerOutput } from "../types";

export function createRealAgentRunner(): AgentRunner {
  return {
    async run(_input: AgentRunnerInput): Promise<AgentRunnerOutput> {
      throw new Error(
        "Real AgentRunner not yet wired. See apps/server/scripts/benchmark/runners/real.ts for the implementation roadmap. " +
          "Use --runner=dry to exercise the harness with deterministic empty metrics.",
      );
    },
  };
}
