import { zodSchema } from "ai";

import {
  suggestActionsBaseConfig,
  suggestActionsInputSchema,
  type SuggestActionsOutput,
} from "@aibuddy/common/tools/suggest-actions.tool";
import { defineTool } from "@aibuddy/tool";
import type { ServerToolConfig } from "@aibuddy/tool";

const SUGGEST_ACTIONS_DESCRIPTION = `Offer the user 1–5 next-step quick actions as tappable chips.

Set a short \`title\` and optional one-line \`description\` for the decision point. Each action has a \`label\` and a \`message\` sent as the user's next turn when tapped. 
Mark exactly one recommended action \`primary\` when there is a clear best next step. 
Gate an action by omitting it (preferred) or setting \`disabled\` + a \`reason\`. 
Calling this ENDS your turn (the loop stops the moment you call it, exactly like \`complete\`) — make it your FINAL action and put any closing one-liner in \`title\` / \`description\` rather than a separate paragraph. 
The user then selects an action or types freely. Use it to drive a guided flow; for a genuine clarification you need answered first, use \`ask_user_question\` instead.`;

/**
 * Non-blocking "next steps" tool. Unlike \`ask_user_question\` (a blocking HITL form), the chips
 * render from the tool INPUT and a tap sends a fresh user message; the turn ends immediately via
 * \`stopOnSuggestActions\` (see stop-conditions). The trivial output just marks it shown.
 */
export const suggestActionsServerConfig: ServerToolConfig<typeof suggestActionsInputSchema, SuggestActionsOutput> = {
  ...suggestActionsBaseConfig,
  // Guidance on WHEN to offer actions lives in the calling scenario's instructions / skills.
  instructions: async () => "",
  createTools: async () => ({
    [suggestActionsBaseConfig.name]: defineTool({
      description: SUGGEST_ACTIONS_DESCRIPTION,
      inputSchema: zodSchema(suggestActionsInputSchema),
      execute: async (): Promise<SuggestActionsOutput> => ({ shown: true }),
    }),
  }),
};
