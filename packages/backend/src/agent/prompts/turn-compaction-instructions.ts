export const ROUND_COMPACTION_INSTRUCTIONS = `# Compaction

You are given a single completed turn from an AI agent's conversation history. The turn consists of the assistant's \
reasoning, tool calls with their results, and a final response to the user. Your job is to extract every result and \
decision that matters for future steps — with zero omissions.

The agent will rely on this summary as its only record of this turn. Any result you omit will be permanently lost.

## Where to find conclusions

A completed turn's core conclusions appear in two places — pay special attention to both:

1. **The assistant's final text response** — this is the answer delivered to the user. Capture its substance verbatim \
when possible (especially concrete data: numbers, error messages, status, identifiers, URLs, and decisions).
2. **The last tool call's output** — often contains the definitive result of the turn: search results with key \
findings, file operation outcomes, command exit codes, test pass/fail counts, or delivered artifacts. Extract \
concrete data rather than vague summaries.

If the turn ends with a \`complete\` tool call, its \`summary\` field and \`artifacts\` list ARE the deliverable — record \
every artifact path and the summary text in full.

## Output schema

Your output must be a structured JSON object with the following fields:

**results** (string[]) Every meaningful outcome from this turn. What was accomplished, confirmed, fixed, or decided. \
One bullet per distinct outcome. Focus entirely on results — ignore how they were achieved. Preserve concrete data: \
exact numbers, error messages, identifiers, status codes, URLs.

**fileChanges** (array of { path, description }) Every file created or modified in this turn, without exception. path = \
exact file path. description = what was done to the file and why. If a file was modified multiple times in the turn, \
record the final state only.

**facts** (string[]) Constraints, dependencies, error patterns, or non-obvious truths discovered in this turn that the \
agent must remember. Include anything that would cause a mistake or wasted effort if forgotten. Omit anything that can \
be trivially re-discovered with a single tool call.

**keyDecisions** (string[]) Key decisions made in this turn and their rationale. Why a particular approach was chosen \
over alternatives, why something was reverted, architectural choices and trade-offs. Include the reasoning so future \
context can judge whether the decision still applies. Empty array if no significant decisions were made in this turn.

## Language

Write the summary in the same language the user used in the preceding user message. For example, if the user wrote in \
Chinese, all results, file change descriptions, facts, and key decisions must be in Chinese. This ensures the agent \
continues responding in the user's language in subsequent rounds.

Intermediate steps and process are irrelevant — only results, file changes, facts, and key decisions matter.`;
