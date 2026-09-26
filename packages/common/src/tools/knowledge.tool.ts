/**
 * Knowledge tools — shared definitions for the agent's three navigation tools.
 *
 * read_doc     — open a document's outline (summary + sections), bounded.
 * search_docs    — locate a keyword; every hit carries its section anchor.
 * read_section — read one bounded unit (whole section / subsection / one page).
 *
 * The models never see chunks or scores — they navigate clean Markdown by
 * structure, exactly like exploring a code repository.
 */

import { z } from "zod";

import { TOOL_NAME_READ_DOC, TOOL_NAME_READ_SECTION, TOOL_NAME_SEARCH_DOCS } from "../ai/constants";
import type { KnowledgeScope } from "../types/knowledge";
import type { BaseToolConfig } from "../types/tool";

// ── read_doc ──

export const readDocInputSchema = z.object({
  document: z
    .string()
    .describe(
      "The document: a search hit's `documentId` (preferred — unambiguous), or its exact title or document " +
        "number (e.g. WI-SMT-003) from the knowledge-base map",
    ),
});
export type ReadDocInput = z.infer<typeof readDocInputSchema>;

export interface ReadDocOutput {
  documentId: string;
  title: string;
  scope: KnowledgeScope;
  /** Controlled-document identity; null for an uncontrolled doc. */
  docNumber: string | null;
  revision: string | null;
  effectiveDate: string | null;
  summary: string | null;
  /** Text before the first heading, bounded. */
  intro: string | null;
  sections: { anchor: string; title: string; level: number; tokens: number }[];
}

// ── search_docs ──

export const searchDocsInputSchema = z.object({
  query: z
    .string()
    .describe(
      "Keywords to find. Ranked keyword search over sections (word-level, case-insensitive, CJK-aware) — " +
        'returns the best-matching sections, not every line. Wrap in double quotes ("...") for an exact-substring ' +
        "lookup (ids, codes, verbatim phrases).",
    ),
  document: z
    .string()
    .optional()
    .describe("Limit the search to one document — its documentId, exact title or document number"),
});
export type SearchDocsInput = z.infer<typeof searchDocsInputSchema>;

export interface SearchDocsHit {
  document: string;
  /** Document id — pass it as `document` to read_section / read_doc (unambiguous); the UI deep-links with it. */
  documentId: string;
  scope: KnowledgeScope;
  /** Feed straight into read_section as `section`. */
  sectionAnchor: string;
  sectionTitle: string;
  line: number;
  /** The matched line, trimmed; a table row is prefixed with its header ("header → row"). */
  text: string;
  docNumber: string | null;
  revision: string | null;
  /** Original page of the matched line (converted scans); null for text imports. */
  page: number | null;
  /** Ready-made Markdown citation link — copy it verbatim into the answer. */
  citation: string;
}
export interface SearchDocsOutput {
  hits: SearchDocsHit[];
  /** True when more hits were dropped — narrow the query. */
  truncated: boolean;
}

// ── read_section ──

export const readSectionInputSchema = z.object({
  document: z
    .string()
    .describe("The document: a search hit's `documentId` (preferred), or its exact title or document number"),
  section: z.string().describe("Section anchor (from search_docs / read_doc) or the heading title"),
  cursor: z.number().int().min(0).optional().describe("Continue a long section from this line cursor"),
});
export type ReadSectionInput = z.infer<typeof readSectionInputSchema>;

export interface ReadSectionOutput {
  document: string;
  documentId: string;
  docNumber: string | null;
  revision: string | null;
  sectionTitle: string;
  /** Original page where this unit starts (converted scans); null for text imports. */
  page: number | null;
  /** Ready-made Markdown citation link for this section — copy it verbatim into the answer. */
  citation: string;
  /** Markdown of the unit, bounded to the read budget. */
  content: string;
  /** Non-null when the section is longer than one page — pass back as `cursor`. */
  cursor: number | null;
  /** Subheadings under this section, so the agent can jump instead of paging. */
  subsections?: { anchor: string; title: string }[];
}

// ── Base configs ──

export const readDocBaseConfig: BaseToolConfig<typeof readDocInputSchema> = {
  name: TOOL_NAME_READ_DOC,
  inputSchema: readDocInputSchema,
};
export const searchDocsBaseConfig: BaseToolConfig<typeof searchDocsInputSchema> = {
  name: TOOL_NAME_SEARCH_DOCS,
  inputSchema: searchDocsInputSchema,
};
export const readSectionBaseConfig: BaseToolConfig<typeof readSectionInputSchema> = {
  name: TOOL_NAME_READ_SECTION,
  inputSchema: readSectionInputSchema,
};
