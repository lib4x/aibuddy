/**
 * Built-in "knowledge" subagent — the knowledge capability owns it, mirroring how it
 * owns its tool (`knowledge.tool.ts`). Registered at boot via `knowledgeSubagentRegistration`;
 * core resolves it per run and adds the run-neutral half (model / compaction / stop stack).
 *
 * The knowledge tools (read_doc / search_docs / read_section) form a ReAct loop: open a
 * document's outline → grep for a keyword → read the section → maybe read another. A single
 * question often takes 5-15 navigation steps whose intermediate outlines and anchors are
 * meaningful only locally. Exposing the raw tools to the main agent forces the main context
 * to host that loop, re-sending the whole conversation each step. Wrapping them in a subagent
 * keeps the main context clean and runs the inner loop in an isolated RuntimeContext.
 *
 * Tier gating reuses `allowedTools`: no "knowledge" in the tier's allowlist → `create`
 * returns null → no subagent, no KB access. Same for a task with no documents attached.
 */

import { TOOL_NAME_COMPLETE, TOOL_NAME_KNOWLEDGE } from "@aibuddy/common";
import type { BuiltInSubagentBlueprint, BuiltInSubagentDeps, BuiltInSubagentRegistration } from "@aibuddy/tool";

export const KNOWLEDGE_SUBAGENT_TYPE = "knowledge" as const;

const DEFAULT_KNOWLEDGE_MAX_STEPS = 30;

/**
 * Role-specific guidance only. The tool-level reference (workflow, per-tool usage, the KB
 * document list) lives in `knowledgeServerConfig.instructions` and is included automatically
 * when `knowledge` is in this subagent's toolKeys. Duplicating it here would double the
 * per-step prompt overhead.
 */
export const KNOWLEDGE_SUBAGENT_INSTRUCTIONS = `## You are the Knowledge Base Subagent

You answer questions from the workspace's internal knowledge base on behalf of the main agent. You have **no direct
channel to the user** — you receive a question, navigate the documents, and return a single answer via the \`complete\`
tool. The knowledge tools' reference (workflow, the available documents) is included separately in your prompt; this
section covers only what's specific to your role.

### Delivering the result

Call \`complete({ summary, paths: [] })\` when you have the answer:

- **\`summary\`** carries the **entire** answer in plain prose. Synthesize across the sections you read — do not paste raw
  passages. **Always cite**: after each statement, append the verbatim \`citation\` link of the section it came from
  (e.g. \`[WI-ASM-012 Rev.D §4.2 p.7](kb://…)\`). Quote exact values (torques, tolerances, temperatures) with their units.
- **Conflicting sources:** when documents give different answers that depend on a condition the question didn't state
  (product model, line, material grade, process step), do NOT pick one. List each candidate as its own line —
  condition → answer → citation — and say which condition decides.
- **\`paths\`**: pass \`[]\`. You have no filesystem tool — everything lives in \`summary\`.
- **Always call \`complete\`** — even when the base has no answer. Say plainly that the knowledge base does not cover the
  question rather than guessing; the main agent decides what to do next.

### Do / Don't

- **Do** start from the document list in your prompt, or \`search_docs\` when you have a specific keyword.
- **Do** \`read_doc\` to see a document's sections before reading, and follow a \`search_docs\` hit's \`sectionAnchor\` into
  \`read_section\`.
- **Do** page a long section with the returned \`cursor\`, or jump to a listed \`subsection\`.
- **Don't** invent facts, fill gaps from general knowledge, or cite a document you did not read.
- **Don't** try to ask the user — you have no channel. State unresolved gaps in your \`summary\`.`;

/**
 * Resolve the knowledge subagent blueprint. Returns null when the tier does not include the
 * `knowledge` tool, OR when the task has no knowledge documents attached (`hasKnowledge` false)
 * — in either case the subagent is not offered, so the main agent never delegates to an empty
 * knowledge base.
 */
function createKnowledgeBlueprint(deps: BuiltInSubagentDeps): BuiltInSubagentBlueprint | null {
  if (!deps.allowedTools.includes(TOOL_NAME_KNOWLEDGE) || !deps.hasKnowledge) return null;
  return {
    type: KNOWLEDGE_SUBAGENT_TYPE,
    description:
      "Answer a question from the workspace's internal knowledge base (uploaded policies, handbooks, SOPs, work " +
      "instructions, specs, reference docs). Delegate here instead of guessing when the answer is likely internal. " +
      "Before delegating, if the answer plausibly depends on a parameter the user hasn't given (product model, line, " +
      "material, process step, revision), ask the user first with ask_user_question and pass the answer along. " +
      "Returns a synthesized answer with `kb://` citation links — keep those links verbatim in your reply so the user " +
      "can open the source page. Says plainly when the base does not cover the question; lists candidates when sources " +
      "conflict on an unstated condition.",
    toolKeys: [TOOL_NAME_KNOWLEDGE, TOOL_NAME_COMPLETE],
    maxSteps: deps.maxSteps ?? DEFAULT_KNOWLEDGE_MAX_STEPS,
    instructions: KNOWLEDGE_SUBAGENT_INSTRUCTIONS,
  };
}

export const knowledgeSubagentRegistration: BuiltInSubagentRegistration = {
  type: KNOWLEDGE_SUBAGENT_TYPE,
  internalOnlyTools: [TOOL_NAME_KNOWLEDGE],
  create: createKnowledgeBlueprint,
};
