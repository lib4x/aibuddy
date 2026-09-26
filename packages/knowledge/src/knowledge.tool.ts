/**
 * Knowledge tool group — 3 tools from 1 config (`knowledge`).
 *
 *   read_doc     — open a document's outline (summary + sections), bounded.
 *   search_docs    — locate a keyword; every hit carries its section anchor.
 *   read_section — read one bounded unit (section / subsection / one page).
 *
 * The agent navigates clean Markdown by structure — no chunks, no scores. This
 * group is private to the built-in `knowledge` subagent (stripped from the main
 * agent's loadout via INTERNAL_ONLY_TOOLS); it runs an extract → grep → read
 * loop and returns one synthesized answer.
 *
 * Backed by the injected `knowledgeService` + `userId`. Absent (tier without the
 * tool / isolated tests) → createTools returns {} and the group is dropped.
 */

import type { ToolSet } from "ai";
import { zodSchema } from "ai";

import type { KnowledgeDocInfo } from "@aibuddy/common";
import {
  TOOL_NAME_KNOWLEDGE,
  TOOL_NAME_READ_DOC,
  TOOL_NAME_READ_SECTION,
  TOOL_NAME_SEARCH_DOCS,
} from "@aibuddy/common/ai/constants";
import {
  readDocInputSchema,
  readSectionInputSchema,
  searchDocsInputSchema,
} from "@aibuddy/common/tools/knowledge.tool";
import type { GroupToolConfig, KnowledgeAccess } from "@aibuddy/tool";
import { compacted, defineTool, skipCompaction } from "@aibuddy/tool";

// ── Instructions (KB map + workflow) — rendered into the subagent's prompt ──

const KNOWLEDGE_WORKFLOW = `### Knowledge Base: \`read_doc\`, \`search_docs\`, \`read_section\`

Navigate the internal knowledge base like a code repository — never dump a whole document.

- **read_doc(document)** — open a document's outline: its summary, intro, and the list of
  sections (each with an \`anchor\` and a rough token size). \`document\` is a hit's \`documentId\`, or
  the exact title / document number (e.g. \`WI-SMT-003\`) from the map. Start here to see a document's shape.
- **search_docs(query, document?)** — ranked keyword search across the base (or within one
  document). Give the key terms (word-level, case-insensitive, CJK-aware); it returns the
  best-matching **sections** ranked by relevance, each with a snippet, a \`sectionAnchor\` (feed it
  straight into read_section) and the original \`page\`. Part numbers, grades and thread specs
  (\`6061-T6\`, \`M8×1.25\`) match as whole identifiers. A snippet from a table reads
  \`header → row\`. Wrap the query in double quotes for an exact-substring lookup.
- **read_section(document, section, cursor?)** — read one bounded unit. To read a search hit, pass
  its \`documentId\` as \`document\` and its \`sectionAnchor\` as \`section\` — a title can match more
  than one document, an id never does. \`section\` is an anchor (from search_docs / read_doc) or a heading title. A long section returns a \`cursor\`; pass it
  back to continue. If it lists \`subsections\`, jump to one instead of paging.

**Loop:** read_doc or search_docs to locate → read_section to read → answer. If nothing matches,
say so plainly — do not invent an answer.

**Citations:** every search hit and every read_section result carries a ready-made \`citation\` — a
Markdown link like \`[WI-ASM-012 Rev.D §4.2 p.7](kb://…)\`. Put the citation of each section you drew
from right after the statement it supports, copied verbatim (never edit or invent a \`kb://\` link).
Documents are controlled revisions: only the current revision is searchable, so a citation always
points at the version in force.`;

/** Above this many documents the map lists categories instead of every title (prompt budget). */
const KB_MAP_FULL_LIST_MAX = 40;
/** Titles shown per category in the grouped map. */
const KB_MAP_EXAMPLES_PER_CATEGORY = 3;

function renderDocLine(d: KnowledgeDocInfo): string {
  const id = d.docNumber ? ` [${[d.docNumber, d.revision].filter(Boolean).join(" ")}]` : "";
  const meta = [d.category, `${d.sectionCount} section${d.sectionCount === 1 ? "" : "s"}`].filter(Boolean).join(", ");
  const summary = d.summary ? ` — ${d.summary}` : "";
  return `- **${d.title}**${id} (${meta})${summary}`;
}

function renderKnowledgeInstructions(docs: KnowledgeDocInfo[]): string {
  if (docs.length === 0) {
    return `${KNOWLEDGE_WORKFLOW}\n\n**The knowledge base is currently empty** — no documents are available to search.`;
  }
  if (docs.length <= KB_MAP_FULL_LIST_MAX) {
    return `${KNOWLEDGE_WORKFLOW}\n\n**Available documents:**\n\n${docs.map(renderDocLine).join("\n")}`;
  }
  // A large base: listing every title would dominate the prompt, so map categories
  // (with a few example titles) and route the agent to search_docs first.
  const byCategory = new Map<string, KnowledgeDocInfo[]>();
  for (const d of docs) {
    const key = d.category ?? "Uncategorized";
    byCategory.set(key, [...(byCategory.get(key) ?? []), d]);
  }
  const groups = [...byCategory.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([category, list]) => {
      const examples = list
        .slice(0, KB_MAP_EXAMPLES_PER_CATEGORY)
        .map((d) => (d.docNumber ? `${d.title} [${d.docNumber}]` : d.title))
        .join("; ");
      return `- **${category}** (${list.length} documents) — e.g. ${examples}`;
    });
  return `${KNOWLEDGE_WORKFLOW}\n\n**The knowledge base holds ${docs.length} documents** — too many to list. Start with
search_docs; open a document by its exact title or document number.\n\n**Categories:**\n\n${groups.join("\n")}`;
}

// ── Per-tool descriptions (manual reference) ──

const READ_DOC_DESCRIPTION = `Open a knowledge-base document by its documentId (from a search hit), exact title or
document number (e.g. WI-SMT-003) and
return its outline: summary, intro text, document number / revision / effective date, and the list of sections
(anchor + heading + level + rough token size). Use this to see a document's shape before reading.`;

const SEARCH_DOCS_DESCRIPTION = `Ranked keyword search over the knowledge base.
Give the key terms of what you're looking for (word-level, case-insensitive, and CJK-aware —
Chinese queries match on shared characters, so "餐补" still finds "餐饮补助"; part numbers,
grades and thread specs such as 6061-T6 or M8×1.25 match as whole identifiers).
Returns the best-matching sections ranked by relevance — one hit per section, each tagged with
its document, section anchor, original page, a representative snippet (a table row reads
"header → row") and a ready-made \`citation\` link.
To read a hit, pass its \`documentId\` and \`sectionAnchor\` to read_section.
Wrap the query in double quotes ("…") for an exact-substring lookup (ids, codes, verbatim phrases).
Pass \`document\` (documentId, title or document number) to scope to one document. If results are truncated, narrow the query.`;

const READ_SECTION_DESCRIPTION = `Read one bounded unit of a document.
\`document\` is a hit's documentId (preferred) or the exact title / document number; \`section\` is a section anchor
(from search_docs / read_doc)
or a heading title. Returns Markdown clipped to one page, the original \`page\` it starts on, and a ready-made
\`citation\` link to cite it with. A non-null \`cursor\` means the section continues — call again with that cursor.
A \`subsections\` list means you can jump to a child section instead of paging.`;

export const knowledgeServerConfig: GroupToolConfig<{ knowledgeService?: KnowledgeAccess }> = {
  name: TOOL_NAME_KNOWLEDGE,

  instructions: async (deps) => {
    const { knowledgeService, userId } = deps;
    if (!knowledgeService || !userId) return "";
    const docs = await knowledgeService.listForAgent(userId);
    return renderKnowledgeInstructions(docs);
  },

  createTools: async (deps): Promise<ToolSet> => {
    const { knowledgeService, userId } = deps;
    if (!knowledgeService || !userId) return {};
    const service: KnowledgeAccess = knowledgeService;
    const uid: string = userId;

    return {
      [TOOL_NAME_READ_DOC]: defineTool({
        description: READ_DOC_DESCRIPTION,
        inputSchema: zodSchema(readDocInputSchema),
        execute: ({ document }) => service.readDoc(uid, document),
      }),

      [TOOL_NAME_SEARCH_DOCS]: defineTool({
        description: SEARCH_DOCS_DESCRIPTION,
        inputSchema: zodSchema(searchDocsInputSchema),
        execute: ({ query, document }) => service.search(uid, query, document),
      }),

      [TOOL_NAME_READ_SECTION]: defineTool({
        description: READ_SECTION_DESCRIPTION,
        inputSchema: zodSchema(readSectionInputSchema),
        execute: ({ document, section, cursor }) => service.readSection(uid, document, section, cursor),
      }),
    };
  },

  // The subagent synthesizes its answer in-turn, so the navigated content need
  // not survive compaction — keep only the pointers (which doc / section / hits)
  // so any citation the agent made stays traceable.
  compact: ({ toolName, input, output }) => {
    if (toolName === TOOL_NAME_READ_SECTION) {
      const out = output as { document?: string; sectionTitle?: string; cursor?: number | null; citation?: string };
      // Keep the citation: the answer may still need to cite this section after the content is dropped.
      return compacted({
        output: {
          document: out.document,
          section: out.sectionTitle,
          cursor: out.cursor ?? null,
          citation: out.citation,
        },
      });
    }
    if (toolName === TOOL_NAME_SEARCH_DOCS) {
      const out = output as { hits?: { document: string; sectionAnchor: string }[]; truncated?: boolean };
      const query = (input as { query?: string }).query;
      return compacted({
        output: {
          query,
          hitCount: out.hits?.length ?? 0,
          sections: out.hits?.map((h) => `${h.document}#${h.sectionAnchor}`),
          truncated: out.truncated ?? false,
        },
      });
    }
    // read_doc output is already small (an outline) — leave it.
    return skipCompaction;
  },
};
