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
 * returns null → no subagent, no KB access. Same when the run's knowledge scope is empty.
 */

import { TOOL_NAME_COMPLETE, TOOL_NAME_KNOWLEDGE, type KnowledgeDocInfo } from "@aibuddy/common";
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
  (product model, line, material grade, city tier, process step), do NOT pick one. List each candidate as its own line —
  condition → answer → citation — and say which condition decides.
- **Not covered:** when the base has no answer, say so plainly and cite NOTHING — never attach citations of unrelated
  sections you happened to read (a citation tells the user "this is the evidence").
- **\`paths\`**: pass \`[]\`. You have no filesystem tool — everything lives in \`summary\`.
- **Always call \`complete\`** — even when the base has no answer. Say plainly that the knowledge base does not cover the
  question rather than guessing; the main agent decides what to do next.

### Do / Don't

- **Do** start from the document list in your prompt, or \`search_docs\` when you have a specific keyword.
- **Do** \`read_doc\` to see a document's sections before reading, and follow a \`search_docs\` hit's \`sectionAnchor\` into
  \`read_section\`.
- **Do** page a long section with the returned \`cursor\`, or jump to a listed \`subsection\`.
- **Do** search the WHOLE base before concluding it has no answer — even when the brief names a document, the answer
  may live in another one. A named document is a hint, never the limit.
- **Do** reformulate before giving up — search is keyword-based, with no synonym expansion. When a search misses, retry
  with the formal / document wording (力矩 → 扭矩, 打车 → 交通), shorter key terms, the part or document number, or a
  broader topic word. Only after 3 distinct reformulations miss may you report that the base does not cover it.
- **Do** read the section (\`read_section\`) before quoting any value — a search snippet is a pointer, not the answer.
  Check the scope the section states (model, grade, material, conditions) matches the question.
- **Don't** invent facts, fill gaps from general knowledge, or cite a document you did not read.
- **Don't** try to ask the user — you have no channel. State unresolved gaps in your \`summary\`.`;

/** Above this many documents the delegation index lists categories with example titles instead of every title. */
const INDEX_FULL_LIST_MAX = 60;
const INDEX_EXAMPLES_PER_CATEGORY = 4;

const docLabel = (d: KnowledgeDocInfo): string => (d.docNumber ? `${d.title} (${d.docNumber})` : d.title);

/**
 * What the base holds, compact enough for the main agent's `task` description: titles
 * grouped by category (document numbers inline), or categories with example titles for a
 * large base. The main agent reads this to recognize that "拧法兰螺丝的顺序" is covered by
 * "总装线螺栓拧紧规范" — without it, unphrased-as-company questions get answered from general
 * knowledge.
 */
export function renderKnowledgeIndex(docs: readonly KnowledgeDocInfo[]): string {
  const byCategory = new Map<string, KnowledgeDocInfo[]>();
  for (const d of docs) {
    const key = d.category ?? "Other";
    byCategory.set(key, [...(byCategory.get(key) ?? []), d]);
  }
  const groups = [...byCategory.entries()].sort((a, b) => b[1].length - a[1].length);
  const full = docs.length <= INDEX_FULL_LIST_MAX;
  return groups
    .map(([category, list]) =>
      full
        ? `- ${category}: ${list.map(docLabel).join("; ")}`
        : `- ${category} (${list.length} documents), e.g. ${list.slice(0, INDEX_EXAMPLES_PER_CATEGORY).map(docLabel).join("; ")}`,
    )
    .join("\n");
}

const KNOWLEDGE_DELEGATION_DESCRIPTION =
  "Answer a question from the workspace's internal knowledge base (policies, handbooks, SOPs, work instructions, specs, " +
  "inspection standards, reference docs — see the index below). ALWAYS delegate here — even when it looks like a simple " +
  "lookup (this overrides the general 'don't delegate trivial lookups' rule) — for any question the base may cover: " +
  "this organization's processes, parameters, specifications, standards, equipment, products or policies. Users ask " +
  "about THEIR workplace without saying 'our company' (\"拧法兰螺丝按什么顺序?\" is a question about the plant's own work " +
  "instruction), so when a topic appears in the index, treat the question as internal. Company values (torques, " +
  "tolerances, temperatures, sequences, limits, intervals) routinely differ from general industry practice, so never " +
  "answer them from general knowledge. Delegate FIRST — do not ask the user clarifying questions before consulting the " +
  "base: you cannot know which conditions its documents distinguish. Put the user's question and every condition they " +
  "already stated in the prompt — but do NOT tell it which document to search: the index is only for deciding whether " +
  "to delegate, and the answer often lives in a document you would not guess (lodging limits sit in the handbook, not " +
  "the reimbursement policy). If the answer comes back as a few short candidates that depend on an unstated " +
  "condition, present them all with their conditions; if there are many, or the user must pick one to proceed, ask " +
  "with ask_user_question offering exactly those candidates. The answer carries `kb://` citation links — keep them " +
  "verbatim in your reply so the user can open the source page. If it reports the base does not cover the question, " +
  "say so; only then may you add general knowledge, clearly labeled as not from the company's documents.";

/**
 * Resolve the knowledge subagent blueprint. Returns null when the tier does not include the
 * `knowledge` tool, OR when the run's knowledge scope holds no ready document (the scope is
 * the task's attached docs, else the user's whole visible base) — in either case the subagent
 * is not offered, so the main agent never delegates to an empty base.
 */
function createKnowledgeBlueprint(deps: BuiltInSubagentDeps): BuiltInSubagentBlueprint | null {
  const docs = deps.knowledgeDocs ?? [];
  if (!deps.allowedTools.includes(TOOL_NAME_KNOWLEDGE) || docs.length === 0) return null;
  return {
    type: KNOWLEDGE_SUBAGENT_TYPE,
    description: `${KNOWLEDGE_DELEGATION_DESCRIPTION}\n\nThe knowledge base holds ${docs.length} documents:\n${renderKnowledgeIndex(docs)}`,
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
