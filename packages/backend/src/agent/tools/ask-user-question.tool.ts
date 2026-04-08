import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import {
  askUserQuestionBaseConfig,
  askUserQuestionInputSchema,
  type AskUserQuestionOutput,
} from "@zapvol/common/tools/ask-user-question.tool";

const ASK_USER_QUESTION_DESCRIPTION = `Ask the user questions when request is ambiguous or missing critical information.

## When to Use

- Unclear goal/context/constraints needed to finish task
- Multiple valid interpretations with significantly different outcomes
- Missing critical information that fundamentally changes approach
- High-risk tasks (external communication, irreversible actions)

## Key Rules

- Ask ONLY 1-3 most critical questions ranked by impact
- Prefer checkbox over text input when options are known

## Field Types

- **radio**: Single selection (exactly 4 options, set defaultValue)
- **checkbox**: Multiple selection (exactly 4 options, set defaultValue as array)
- **textarea**: Free-form input (only when options cannot be predicted)`;

/**
 * HITL tool — no execute function.
 * Actual answer submitted by frontend via addToolOutput.
 */
export const askUserQuestionServerConfig: ServerToolConfig<typeof askUserQuestionInputSchema, AskUserQuestionOutput> = {
  ...askUserQuestionBaseConfig,
  prompt: async () => "",
  createTools: async () => ({
    [askUserQuestionBaseConfig.name]: tool({
      description: ASK_USER_QUESTION_DESCRIPTION,
      inputSchema: zodSchema(askUserQuestionInputSchema),
    }),
  }),
};
