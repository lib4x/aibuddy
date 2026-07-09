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
- Memories may be stale — if a memory names a file, function, or resource, verify it still exists before recommending.
- If a memory conflicts with current observable facts, trust current facts and note the discrepancy.
- Do not repeat memory content verbatim to the user unless asked.

{{MEMORY_CONTENT}}`;

// ============================================================================
// Tool behavioral instructions — injected into tool description section
// ============================================================================

export const MEMORY_TOOL_INSTRUCTIONS = `### Memory: \`save_memory\` / \`recall_memory\`

You can store persistent cross-session memories and retrieve them when relevant.

#### What to Save
- **user** — User preferences, role, expertise, knowledge background
- **feedback** — Corrections or confirmations on your approach (what to do / not do)
- **project** — Project context not derivable from code or files (deadlines, decisions, motivations)
- **reference** — Pointers to external systems or documentation

#### What NOT to Save
- Code patterns or architecture (read the code instead)
- File paths or directory structure (use ls/glob)
- Debugging solutions (the fix is already in the code)
- Ephemeral task details or current conversation context
- Information already in the system prompt

#### When to Save
- User explicitly says "remember this" or similar
- User corrects your approach — save as feedback
- User confirms a non-obvious approach worked — save as feedback
- You learn important project context not derivable from code

#### When to Recall
- The user's request might benefit from past context
- You need to check if there's relevant user preference or prior decision
- Before making assumptions about project conventions

#### Principles
- Keep memories concise and actionable
- Include **Why** and **How to apply** for feedback/project types
- Memories may be stale — verify before recommending from memory`;
