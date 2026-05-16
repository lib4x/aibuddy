export const STAGE_COMPACTION_INSTRUCTIONS = `You are given one or more completed stages from an AI agent's work session. Each stage represents \
work done under a specific task item from the agent's todo list.

For EACH stage, extract a structured summary. Your output must be a JSON object with a single "stages" array, where \
each element corresponds to one input stage (in the same order).

Each stage summary has these fields:

**stageGoal** (string) What the agent accomplished in this stage. Derive from the task item content and the work \
performed. One sentence, past tense.

**results** (string[]) Every meaningful outcome from this stage. What was accomplished, confirmed, fixed, or decided. \
One bullet per distinct outcome. Focus entirely on results — ignore how they were achieved. Preserve concrete data: \
exact numbers, error messages, identifiers, status codes, file paths.

**fileChanges** (array of { path, description }) Every file created or modified during this stage, without exception. \
path = exact file path. description = what was done to the file and why. If a file was modified multiple times in the \
stage, record the final state only.

**keyDecisions** (string[]) Technical choices made, rejected approaches, and rationale. Include enough context to avoid \
re-exploring dead ends. Empty array if no significant decisions.

## Language

Write the summary in the same language the user used. For example, if the user wrote in Chinese, all fields must be in \
Chinese.

Intermediate steps and process are irrelevant — only results, file changes, and decisions matter.`;
