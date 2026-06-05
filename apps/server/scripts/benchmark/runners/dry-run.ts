/**
 * Dry-run AgentRunner — returns deterministic empty metrics without invoking
 * any LLM / DB / sandbox. Lets case authors test their ground-truth checkers
 * + scoring helpers against a known-empty run while the real runner is being
 * wired up.
 *
 * Use via `--runner=dry` CLI flag. Real runner via `--runner=real` (when wired).
 */

import type { AgentRunner, AgentRunnerInput, AgentRunnerOutput } from "../types";

export function createDryRunAgentRunner(): AgentRunner {
  return {
    async run(_input: AgentRunnerInput): Promise<AgentRunnerOutput> {
      return {
        finalAssistantText: "",
        assistantMessages: [],
        allToolCalls: [],
        fsChanges: new Map(),
        turnsToCompletion: 0,
        totalTokens: 0,
        totalCost: 0,
        prefixTokensAvg: 0,
        decisionContextTokens: 0,
        contextLengthErrors: 0,
        recallToolUsage: 0,
      };
    },
  };
}
