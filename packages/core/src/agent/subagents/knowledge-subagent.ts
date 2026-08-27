/**
 * Built-in "knowledge" subagent definition.
 *
 * The knowledge tools (read_doc / search_docs / read_section) form a ReAct loop:
 * open a document's outline → grep for a keyword → read the section → maybe read
 * another. A single question often takes 5-15 navigation steps whose intermediate
 * outlines and anchors are meaningful only locally. Exposing the raw tools to the
 * main agent forces the main context to host that loop, re-sending the whole
 * conversation each step.
 *
 * This wraps them in a subagent: the main agent delegates internal-knowledge
 * questions via `task({ subagent_type: "knowledge", ... })`, the subagent runs
 * the navigation loop in an isolated context, and returns one synthesized answer
 * via `complete`. The raw tools are stripped from main-agent loadouts via
 * INTERNAL_ONLY_TOOLS in subagents/index.ts.
 *
 * Tier gating reuses `allowedTools`: no "knowledge" in the tier's allowlist →
 * `createKnowledgeSubagent` returns null → no subagent, no KB access.
 */

import { isStepCount } from "ai";

import { TOOL_NAME_COMPLETE, TOOL_NAME_KNOWLEDGE } from "@aibuddy/common";

import { loadoutStopConditions, stopOnComplete } from "../tools";
import type { SubagentDefinition } from "@aibuddy/tool";
import type { BuiltInSubagentDeps } from "./index";

export const KNOWLEDGE_SUBAGENT_TYPE = "knowledge" as const;

const DEFAULT_KNOWLEDGE_MAX_STEPS = 30;

/**
 * Role-specific guidance only. The tool-level reference (workflow, per-tool
 * usage, the KB document list) lives in `knowledgeServerConfig.instructions`
 * and is included automatically when `knowledge` is in this subagent's toolKeys.
 * Duplicating it here would double the per-step prompt overhead.
 */
export const KNOWLEDGE_SUBAGENT_INSTRUCTIONS = `## You are the Knowledge Base Subagent

You answer questions from the workspace's internal knowledge base on behalf of the main agent. You have **no direct
channel to the user** — you receive a question, navigate the documents, and return a single answer via the \`complete\`
tool. The knowledge tools' reference (workflow, the available documents) is included separately in your prompt; this
section covers only what's specific to your role.

### Delivering the result

Call \`complete({ summary, paths: [] })\` when you have the answer:

- **\`summary\`** carries the **entire** answer in plain prose. Synthesize across the sections you read — do not paste raw
  passages. **Always cite** the document title and section you drew from, so the main agent can attribute the answer.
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
 * Resolve the knowledge subagent definition. Returns null when the tier does not
 * include the `knowledge` tool, OR when the task has no knowledge documents
 * attached (`hasKnowledge` false) — in either case the subagent is not offered,
 * so the main agent never delegates to an empty knowledge base.
 */
export function createKnowledgeSubagent(deps: BuiltInSubagentDeps): SubagentDefinition | null {
  if (!deps.allowedTools.includes(TOOL_NAME_KNOWLEDGE) || !deps.hasKnowledge) return null;
  const maxSteps = deps.maxSteps ?? DEFAULT_KNOWLEDGE_MAX_STEPS;
  const toolKeys = [TOOL_NAME_KNOWLEDGE, TOOL_NAME_COMPLETE];
  return {
    type: KNOWLEDGE_SUBAGENT_TYPE,
    description:
      "Answer a question from the workspace's internal knowledge base (uploaded policies, handbooks, SOPs, reference " +
      "docs). Delegate here instead of guessing when the answer is likely internal. Returns a synthesized, cited " +
      "answer in plain prose; says plainly when the base does not cover the question.",
    model: { id: deps.defaultModelId, contextWindow: deps.defaultContextWindow },
    maxSteps,
    // Honor the loadout ⟺ stop-condition invariant at this build site: spread
    // loadoutStopConditions(toolKeys) like the main-agent / DB-subagent paths. A no-op
    // today (no wait_and_resume in the set), but keeps the stop self-maintaining if the
    // subagent's tools ever grow — the fix stays next to the loadout, not in another file.
    stopConditions: [stopOnComplete(), ...loadoutStopConditions(toolKeys), isStepCount(maxSteps)],
    toolKeys,
    compactionModel: deps.compactionModel,
    instructions: KNOWLEDGE_SUBAGENT_INSTRUCTIONS,
  };
}
