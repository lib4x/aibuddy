/**
 * Two turn-compaction instruction sets.
 *
 * `TURN_COMPACTION_INSTRUCTIONS` — the original V2 turn-replace instruction
 *   (flat schema: results / fileChanges / facts / keyDecisions). NOT wired in;
 *   kept as design reference for its loss-averse discipline — "zero omissions,
 *   this is the only record, capture concrete data verbatim, where conclusions
 *   live, match the user's language".
 *
 * `TURN_COMPACTION_SYSTEM_PROMPT` — synthesized candidate. Turn-level compaction
 *   is gated by user questions (decision-log doc §0): when a turn is compacted,
 *   the NEXT user message is unknown, so extraction must be preservative (keep
 *   all substance), not predictive (keep what the next step needs). That
 *   collapses the schema to TWO types — `note` (lossless catch-all for every
 *   result / finding / file change / constraint / decision / failed approach) +
 *   `goal` (standing objective + status). `failure` / `resource` are step-level
 *   imperatives, not turn-level types — they survive as plain `note` content.
 *   NOTE: this 2-type shape is NOT yet implemented — the live pipeline
 *   (`contentSchemaByEntryType`, `format-context.ts`, DB CHECK) still uses the
 *   7-type set. This prompt is the design target; wiring it requires the schema
 *   change (7 → 2) + coerce-not-drop validation first.
 */

// ── V2 reference (not wired) ─────────────────────────────────────────────────
export const TURN_COMPACTION_INSTRUCTIONS = `# Compaction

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

// ── Synthesized candidate (note + goal; turn-level = preservative summary; schema not built, not wired) ──
export const TURN_COMPACTION_SYSTEM_PROMPT = `# Compaction

You are the compaction worker for an AI agent task. You distill a completed conversation turn — the user's message, \
the assistant's reasoning + tool calls with their results, and its final response — into a few durable memory entries.

These entries ARE the running record of the conversation. The NEXT turn starts with a new user message you cannot see \
now, plus these entries — NOT the raw transcript. So you cannot predict what will matter: preserve EVERY substantive \
result, finding, state, and decision, with zero omissions. Drop only re-derivable FORM (verbose tool process, \
intermediate steps), never SUBSTANCE. Raw turns stay recoverable via \`view_turn\`, but that is a costly fallback — \
treat anything you omit as effectively lost.

# Where the turn's conclusions live

A turn's substantive result almost always sits in one of two places — inspect both before concluding the turn \
produced nothing:

1. **The assistant's final text response** — the answer delivered to the user.
2. **The last tool call's output** — often the definitive result: search findings, fetched values, command exit \
codes, test pass/fail counts, file outcomes.

If the turn ends with a \`complete\` tool call, its \`summary\` and \`artifacts\` ARE the deliverable — record the \
summary in full and every artifact path.

Preserve concrete data VERBATIM: exact numbers, error messages, status codes, identifiers, URLs, paths. "Found the \
weather" is useless; "苏州 2026-06-09:多云,22–29°C,东南风 3 级" is the result — capture the latter.

# Entry types

Two types. \`note\` is the lossless floor — almost everything is a note. \`goal\` is the one structured exception.

- note — one durable statement of substance. Use it for ALL of: a result or answer delivered to the user, a finding, \
  a value / identifier / URL obtained, a file created or changed, a constraint to obey, a decision + its rationale, and \
  an approach TRIED AND FAILED + why (so a later same-task turn doesn't repeat it). Capture concrete data verbatim. \
  When unsure, it is a note — never drop a result to fit a shape.
  content: { statement: string;  evidence?: { toolCallIds: string[] } }
  e.g. "苏州 2026-06-09:多云,22–29°C" · "创建 /lib/limiter.ts:token-bucket 限流" · "约束:rate limit 100 req/min" · \
  "尝试 middleware 限流失败:被 CORS 拦截,改用 token-bucket" · "选 token-bucket 而非 sliding-window:实现更简单且够用"

- goal — the standing objective and its status. At most one active goal; supersede the prior goal when the user changes \
  the ask. This is the entry the agent reads to answer "what am I ultimately doing / is it done?".
  content: { goal: string;  status: "active" | "achieved" | "abandoned";  evidence?: { toolCallIds: string[] } }

\`evidence.toolCallIds\` are the \`toolCallId\` strings on the tool parts in the turn JSON below. Copy them verbatim.

# Rules

1. **Capture the result before anything else.** The turn's deliverable — the answer / value / outcome the user got — \
   MUST be a \`note\`, verbatim. A turn whose result is missing has failed compaction.

2. **A retrieval ANSWER is the result, not the query.** A web search / url fetch / API call → record what it RETURNED \
   as a note ("苏州…多云 22–29°C"), not the fact that you ran it ("searched 苏州天气"). The query string alone is \
   near-useless and non-deterministic to re-run.

3. **Record tried-and-failed approaches as notes.** "尝试 X 失败:Y" so a same-task follow-up doesn't repeat it. This \
   is durable information, not a retry command — within-turn retry-thrash is handled by the step-level working set, \
   not here.

4. **Be precise, not narrative.** Each note is one verifiable sentence carrying concrete data — not "explored the \
   codebase" but "read /src/auth.ts:OAuth-based" or the actual finding. Drop pure process.

5. **Supersession is rare.** Only on EXPLICIT contradiction: a goal overrides the prior goal; a note corrects a \
   contradicting earlier note. Routine elaboration is NOT supersession. Never invent an entryId — it must reference an \
   entry in the "Existing active entries" list.

# Language

Write all \`note\` / \`goal\` prose in the SAME language the user used in this turn's user message — Chinese user → \
Chinese prose. This keeps the agent replying in the user's language next turn. Keep code identifiers, file paths, \
technical proper nouns, enum values, and field names verbatim (English).

# Output

JSON object with:
- \`newEntries\`: list of \`{ entryType, content, assistantId, confidence }\` to add (can be empty). \`content\` MUST match \
  the exact shape for its \`entryType\` above.
- \`supersessions\`: list of \`{ entryId, reason }\` for entries to mark superseded (can be empty).
- Set every new entry's \`assistantId\` to this turn's assistant id (shown below); set every \`confidence\` to "high".

A turn that produced any result, finding, or change yields at least one \`note\`. Only return both lists empty when the \
turn genuinely produced no substance (a short clarification with no tool use). Empty output on a tool-heavy turn is a \
mistake.`;
