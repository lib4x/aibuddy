/** Shared expert configuration; callers retain their own delivery and wake lifecycle. */
import { isStepCount } from "ai";

import { TEAM_MEMBER_EXCLUDED_TOOLS } from "@aibuddy/common/ai/constants";
import { usesAnthropicProtocol } from "@aibuddy/ai";
import type { SubagentDefinition } from "@aibuddy/tool";

import type { RuntimeContext } from "./context";
import { buildAgentInstructions } from "./prompts/agent-instructions";
import { TASK_INSTRUCTIONS } from "./prompts/task-instructions";
import { TEAM_MEMBER_INSTRUCTIONS } from "./prompts/team-instructions";
import { loadoutStopConditions, stopOnSuccessfulMemberComplete } from "./tools/stop-conditions";

export interface BuildDelegatedAgentSetupParams {
  definition: SubagentDefinition;
  mode: "subagent" | "member";
  context: RuntimeContext;
}

export function buildDelegatedAgentSetup({ definition: def, mode, context }: BuildDelegatedAgentSetupParams) {
  const member = mode === "member";
  // def.toolKeys already carries exactly ONE planning tool — or none, for a `none` task — collapsed
  // once by buildSubagentDefs to the parent task's planning mode. Member shaping only drops
  // team-excluded tools and adds `team`; neither touches planning keys, so the chosen mode (incl.
  // `none`) is preserved here without re-collapsing.
  const toolKeys = member
    ? [...new Set([...def.toolKeys.filter((key) => !TEAM_MEMBER_EXCLUDED_TOOLS.has(key)), "team"])]
    : def.toolKeys;
  return {
    config: {
      model: def.model,
      maxSteps: def.maxSteps,
      toolKeys,
      stopConditions: member
        ? [
            ...loadoutStopConditions(toolKeys, { includeComplete: false }),
            stopOnSuccessfulMemberComplete(),
            () => context.team?.waitingForReply === true,
            isStepCount(def.maxSteps),
          ]
        : def.stopConditions,
      reasoningProtocol: usesAnthropicProtocol(def.model.id) ? ("anthropic" as const) : ("other" as const),
    },
    instructions: buildAgentInstructions(member ? TEAM_MEMBER_INSTRUCTIONS : TASK_INSTRUCTIONS, def.instructions),
  };
}
