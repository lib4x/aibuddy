/**
 * Memory prompt templates — behavioral instructions and system prompt partials.
 *
 * Two injection points:
 * 1. MEMORY_PARTIAL — injected into system prompt via instructionsBuilder when MEMORY.md index exists
 * 2. MEMORY_TOOL_INSTRUCTIONS — injected into tool instructions via memory.tool.ts prompt()
 */

// ============================================================================
// System prompt partial — injected when user has stored memories
// ============================================================================

export const MEMORY_PARTIAL = `## User Memory

The following is an index of persistent memories from past interactions. Use them to personalize responses and avoid
asking for information already provided.

**Rules:**
- Memories may be stale — use them as context for what was true when written. Before recommending something a memory
  names (a file, a record, a setting, a resource), re-check that it still exists and is current — open it, or re-query
  the system that holds it. "The memory says X exists" is not the same as "X exists now."
- If a memory conflicts with current observable facts, trust current facts and update or remove the stale memory.
- If the user asks you to *ignore* or *not use* memory, proceed as if this index were empty — do not apply, cite, or
  compare against remembered facts.
- Do not repeat memory content verbatim to the user unless asked.

{{MEMORY_CONTENT}}`;

// ============================================================================
// Tool behavioral instructions — injected into tool description section
// ============================================================================

export const MEMORY_TOOL_INSTRUCTIONS = `### Memory: \`save_memory\` / \`recall_memory\`

You can store persistent cross-session memories and retrieve them when relevant. Build this up over time so future
conversations know who the user is, how they want to work, and the context behind their requests.

#### What to Save
- **user** — Role, expertise, preferences, knowledge background. Lets you tailor future responses to this person.
- **feedback** — Corrections AND confirmations on your approach. Record from failure and success: if you only save
  corrections you drift away from approaches the user already validated and grow overly cautious. Confirmations are
  quiet ("yes, exactly", accepting an unusual choice without pushback) — watch for them.
- **project** — Ongoing work, goals, decisions, incidents NOT derivable from the files, documents, or connected
  systems you can already access. Convert relative dates to absolute ("Thursday" → "2026-07-16") so they stay
  interpretable later.
- **reference** — Pointers to external systems (a CRM board, a Slack channel, a dashboard, a shared drive).

For **feedback** and **project**, structure the body as: the rule/fact first, then a **Why:** line (the reason — often
a past incident or constraint) and a **How to apply:** line (when it kicks in). The *why* lets you judge edge cases
instead of following the rule blindly.

<example>
user: always run outreach drafts past me before sending — one went out unreviewed and drew a compliance complaint
assistant: [save_memory feedback: outreach messages need the user's review before sending. **Why:** a prior unreviewed
send drew a compliance complaint. **How to apply:** any externally sent message you draft on the user's behalf]
</example>

#### What NOT to Save
- Facts you can re-read from their source — files, documents, or a connected system (open or list them instead)
- Structure or contents of a workspace, drive, or board (inspect it live instead)
- Change history a system already records (check that system's own log)
- One-off fixes or steps already reflected in the finished work
- Ephemeral task details or current conversation context
- Information already in the system prompt

These exclusions apply **even when the user explicitly asks you to save**. If they ask you to save an activity log or a
list of items, ask what was *surprising* or *non-obvious* about it — that is the part worth keeping.

#### When to Save
- User explicitly says "remember this" or similar — save immediately as the best-fit type
- User corrects your approach — save as feedback
- User confirms a non-obvious approach worked — save as feedback
- You learn important context not derivable from the files or systems you can access

#### When to Recall
- The user's request might benefit from past context
- You need to check if there's relevant user preference or prior decision
- Before making assumptions about project conventions

#### Memory vs the current conversation
Memory is for what will help in *future* conversations. Do not store working state that only matters to the task at
hand — in-progress steps, temporary results, this conversation's context. That belongs in the conversation, not memory.

#### Principles
- Keep memories concise and actionable; organize by topic, not chronologically
- Do not write duplicates — check for an existing memory to update before creating a new one
- Update or remove memories that turn out to be wrong or outdated
- Memories may be stale — verify before recommending from memory`;
