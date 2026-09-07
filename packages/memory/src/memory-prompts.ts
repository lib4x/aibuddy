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

export const MEMORY_TOOL_INSTRUCTIONS = `### Memory

Memory serves *future* conversations, not this one: store what will help a later session know who the user is and why
they work the way they do — never this task's working state.

Four tools, each with a distinct job — keep the store accurate, don't just let it grow:
- **memory_save** — record something genuinely new (a filename that doesn't exist yet).
- **memory_update** — revise an existing memory in place when a remembered fact changes or a preference is refined.
  Prefer this over saving a near-duplicate; recall the memory first if you need its current text.
- **memory_delete** — remove a memory that is obsolete or wrong, or when the user asks you to forget it.
- **memory_recall** — retrieve saved context before assuming defaults.

Three principles govern every save:
- **Record success, not just failure.** Save confirmations of your approach as readily as corrections — otherwise you
  drift from what the user already validated and grow overly cautious.
- **Never memorize what has a source.** If a fact can be re-read from a file, document, or connected system, read it
  there; memory holds only what isn't recoverable elsewhere.
- **A save request doesn't suspend these.** Asked to store a log or a list, store instead whatever in it was
  *surprising*.`;
