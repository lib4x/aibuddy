import { tool, zodSchema } from "ai";

import {
  askUserQuestionBaseConfig,
  askUserQuestionInputSchema,
  type AskUserQuestionOutput,
} from "@zapvol/common/tools/ask-user-question.tool";

import type { ServerToolConfig } from "./types";

const ASK_USER_QUESTION_INSTRUCTIONS = `### Clarification: \`ask_user_question\`

Prefer action with reasonable defaults over asking. Never ask what you can infer from context.`;

const ASK_USER_QUESTION_DESCRIPTION = `Ask the user questions when request is ambiguous or missing critical information.

## When to Use

- Unclear goal/context/constraints needed to finish task
- Multiple valid interpretations with significantly different outcomes
- Missing critical information that fundamentally changes approach
- High-risk tasks (external communication, irreversible actions)

## Rules

- Ask 1-3 most critical questions ranked by impact — more questions increase user friction and delay task progress
- Prefer checkbox over text input when options are known — structured input reduces ambiguity in the user's response

## Field Types

- **radio**: Single selection (exactly 4 options, set defaultValue)
- **checkbox**: Multiple selection (exactly 4 options, set defaultValue as array)
- **textarea**: Free-form input (only when options cannot be predicted)

## Example

\`\`\`json
{
  "title": "Clarify report requirements",
  "fields": [
    {
      "id": "format",
      "type": "radio",
      "label": "Preferred output format?",
      "options": [
        { "value": "pdf", "label": "PDF document" },
        { "value": "xlsx", "label": "Excel spreadsheet" },
        { "value": "md", "label": "Markdown file" },
        { "value": "other", "label": "Other", "allowCustomInput": true }
      ],
      "defaultValue": "pdf"
    },
    {
      "id": "sections",
      "type": "checkbox",
      "label": "Which sections to include?",
      "options": [
        { "value": "summary", "label": "Executive summary" },
        { "value": "data", "label": "Raw data tables" },
        { "value": "charts", "label": "Visualizations" },
        { "value": "recommendations", "label": "Recommendations" }
      ],
      "defaultValue": ["summary", "recommendations"]
    }
  ]
}
\`\`\``;

/**
 * HITL tool — no execute function.
 * Actual answer submitted by frontend via addToolOutput.
 */
export const askUserQuestionServerConfig: ServerToolConfig<typeof askUserQuestionInputSchema, AskUserQuestionOutput> = {
  ...askUserQuestionBaseConfig,
  instructions: async () => ASK_USER_QUESTION_INSTRUCTIONS,
  createTools: async () => ({
    [askUserQuestionBaseConfig.name]: tool({
      description: ASK_USER_QUESTION_DESCRIPTION,
      inputSchema: zodSchema(askUserQuestionInputSchema),
    }),
  }),
};
