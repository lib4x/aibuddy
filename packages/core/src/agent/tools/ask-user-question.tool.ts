import { zodSchema } from "ai";

import {
  askUserQuestionBaseConfig,
  askUserQuestionInputSchema,
  type AskUserQuestionOutput,
} from "@aibuddy/common/tools/ask-user-question.tool";
import { defineTool } from "@aibuddy/tool";
import type { ServerToolConfig } from "@aibuddy/tool";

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
    [askUserQuestionBaseConfig.name]: defineTool({
      description: ASK_USER_QUESTION_DESCRIPTION,
      inputSchema: zodSchema(askUserQuestionInputSchema),
    }),
  }),

  // 已完成的澄清 = 用户提供的决定 → 压缩重建时归一化为 role=user 文本(见 normalize-parts)。渲染每个字段的
  // label + 所选值(option value 映射回 label 以便可读;textarea 等无 options 的字段用原始文本)。
  normalize: ({ input, output }) => {
    const answers = (input.fields ?? [])
      .map((field) => {
        const raw = output[field.id];
        // 跳过没有实际取值的字段:未提交(undefined)或勾选为空的 checkbox([])都不算"答了"。
        const values = Array.isArray(raw) ? raw : raw !== undefined ? [raw] : [];
        if (values.length === 0) return null;
        const toLabel = (v: string) => field.options?.find((o) => o.value === v)?.label ?? v;
        return `${field.label}: ${values.map(toLabel).join(", ")}`;
      })
      .filter((s): s is string => s !== null);
    // 无任何字段有值 → 实际没答 → 返回 null,normalize-parts 据此保留 tool part(不伪造一条空的"已答"user 文本)。
    return answers.length > 0 ? `[Clarification answered by user — ${input.title}] ${answers.join("; ")}` : null;
  },
};
