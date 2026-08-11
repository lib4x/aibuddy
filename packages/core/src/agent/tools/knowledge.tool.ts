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
import { readDocInputSchema, readSectionInputSchema, searchDocsInputSchema } from "@aibuddy/common/tools/knowledge.tool";

import type { KnowledgeService } from "../../services/knowledge-service";
import { defineTool } from "./define-tool";
import { compacted, skipCompaction } from "./tool-compact-helpers";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

// ── Instructions (KB map + workflow) — rendered into the subagent's prompt ──

const KNOWLEDGE_WORKFLOW = `### Knowledge Base: \`read_doc\`, \`search_docs\`, \`read_section\`

Navigate the internal knowledge base like a code repository — never dump a whole document.

- **read_doc(document)** — open a document's outline: its summary, intro, and the list of sections (each with an \`anchor\` and a rough token size). Start here to see a document's shape.
- **search_docs(query, document?)** — ranked keyword search across the base (or within one document). Give the key terms (word-level, case-insensitive, CJK-aware); it returns the best-matching **sections** ranked by relevance, each with a snippet and a \`sectionAnchor\` — feed that straight into read_section. Wrap the query in double quotes for an exact-substring lookup (ids, codes, verbatim phrases).
- **read_section(document, section, cursor?)** — read one bounded unit. \`section\` is an anchor (from search_docs / read_doc) or a heading title. A long section returns a \`cursor\`; pass it back to continue. If it lists \`subsections\`, jump to one instead of paging.

**Loop:** read_doc or search_docs to locate → read_section to read → cite the document + section title in your answer. If nothing matches, say so plainly — do not invent an answer.`;

function renderKnowledgeMap(docs: KnowledgeDocInfo[]): string {
  if (docs.length === 0) {
    return `${KNOWLEDGE_WORKFLOW}\n\n**The knowledge base is currently empty** — no documents are available to search.`;
  }
  const lines = docs.map((d) => {
    const summary = d.summary ? ` — ${d.summary}` : "";
    return `- **${d.title}** (${d.scope}, ${d.sectionCount} section${d.sectionCount === 1 ? "" : "s"})${summary}`;
  });
  return `${KNOWLEDGE_WORKFLOW}\n\n**Available documents:**\n\n${lines.join("\n")}`;
}

// ── Per-tool descriptions (manual reference) ──

const READ_DOC_DESCRIPTION = `Open a knowledge-base document by exact title and return its outline: summary, intro text, and the list of sections (anchor + heading + level + rough token size). Use this to see a document's shape before reading, or when the instructions' document list points you at one.`;

const SEARCH_DOCS_DESCRIPTION = `Ranked keyword search over the knowledge base. Give the key terms of what you're looking for (word-level, case-insensitive, and CJK-aware — Chinese queries match on shared characters, so "餐补" still finds "餐饮补助"). Returns the best-matching sections ranked by relevance — one hit per section, each tagged with its document, section anchor, and a representative snippet. Feed a hit's \`sectionAnchor\` into read_section to read the section. Wrap the query in double quotes ("…") for an exact-substring lookup (ids, codes, verbatim phrases). Pass \`document\` to scope to one title. If results are truncated, narrow the query.`;

const READ_SECTION_DESCRIPTION = `Read one bounded unit of a document. \`section\` is a section anchor (from search_docs / read_doc) or a heading title. Returns Markdown clipped to one page: a non-null \`cursor\` means the section continues — call again with that cursor. A \`subsections\` list means you can jump to a child section instead of paging.`;

export const knowledgeServerConfig: ServerToolConfig = {
  name: TOOL_NAME_KNOWLEDGE,

  instructions: async (deps: ToolBuildDeps) => {
    const { knowledgeService, userId } = deps;
    if (!knowledgeService || !userId) return "";
    const docs = await knowledgeService.listForAgent(userId);
    return renderKnowledgeMap(docs);
  },

  createTools: async (deps: ToolBuildDeps): Promise<ToolSet> => {
    const { knowledgeService, userId } = deps;
    if (!knowledgeService || !userId) return {};
    const service: KnowledgeService = knowledgeService;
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
      const out = output as { document?: string; sectionTitle?: string; cursor?: number | null };
      return compacted({ output: { document: out.document, section: out.sectionTitle, cursor: out.cursor ?? null } });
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
