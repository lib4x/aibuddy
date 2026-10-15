/**
 * Document conversion port — binary original (PDF / scan / Word / Excel / image)
 * → per-page Markdown.
 *
 * The engine (PaddleOCR, MinerU, docling, a local VLM …) runs out of process and
 * is chosen per deployment; the service only depends on this contract. Every page
 * is kept separate so the assembled Markdown can carry `<!-- page:N -->` anchors —
 * the bridge from a section back to the original page for citation + review.
 *
 * Text uploads (.md / .txt) never reach a converter; they keep the inline path.
 */

import type { KnowledgePageInfo, KnowledgeSection } from "@aibuddy/common";

import { parseOutline } from "./knowledge-outline";

export interface ConvertInput {
  bytes: Uint8Array;
  mediaType: string;
  filename: string;
}

export interface ConvertedPage {
  /** 1-based page number in the original. */
  page: number;
  markdown: string;
  /** 0–1 recognition confidence; null when the engine doesn't report one. */
  confidence: number | null;
}

export interface ConvertedDocument {
  /** Engine identifier, recorded for audit + quality comparison. */
  engine: string;
  pages: ConvertedPage[];
}

export interface DocumentConverter {
  /** Whether this engine can convert the file (engines differ: GLM-OCR takes PDF / images only). */
  accepts(filename: string): boolean;
  /**
   * The engine's own size limit for this file, when it has one (GLM-OCR: 50 MB PDFs,
   * 10 MB images). Checked at upload, so an oversized file is refused up front instead
   * of being stored and failing in the worker later.
   */
  maxBytes?(filename: string): number;
  convert(input: ConvertInput): Promise<ConvertedDocument>;
}

/** Page anchor comment — invisible when rendered, parseable by the outline/citation layer. */
export function pageAnchor(page: number): string {
  return `<!-- page:${page} -->`;
}

/** Join converted pages into one Markdown body, each page prefixed with its anchor. */
export function assemblePagedMarkdown(pages: ConvertedPage[]): string {
  return [...pages]
    .sort((a, b) => a.page - b.page)
    .map((p) => `${pageAnchor(p.page)}\n${p.markdown.replace(/\r\n?/g, "\n").trim()}`)
    .join("\n\n")
    .trim();
}

/** Per-page quality summary persisted on the document (markdown itself is not duplicated). */
export function toPageInfos(pages: ConvertedPage[]): KnowledgePageInfo[] {
  return pages.map((p) => ({ page: p.page, confidence: p.confidence })).sort((a, b) => a.page - b.page);
}

// ---------------------------------------------------------------------------
// Heading inference — scanned documents often come back as flat text: the section
// numbers survive OCR but the heading level doesn't. Without headings the outline is
// empty and the agent can only read the doc whole, so a heading-less conversion gets
// its numbered section lines promoted ("3.2 炉温测试" → "### 3.2 炉温测试"). The
// reviewer confirms / fixes levels in the review workbench.
// ---------------------------------------------------------------------------

/** "3" / "3.2" / "3.2.1" + a short title. */
const NUMBERED_TITLE = /^(\d{1,2}(?:\.\d{1,2}){0,3})[\s、．.]+(\S.{0,38})$/;
/**
 * A title must read like words — a CJK char or a Latin word of ≥4 letters — so a
 * value line with a unit ("25 N·m", "10 MPa", "235 ℃") is never taken for a section.
 */
const TITLE_WORDS = /\p{Script=Han}|[A-Za-z]{4,}/u;
/** "第三章 …" / "第2节 …" — chapter / section markers in Chinese regulations. */
const CHAPTER_TITLE = /^第[一二三四五六七八九十百零\d]{1,4}([章节])\s*\S.{0,38}$/;
const SENTENCE_END = /[。；;，,：:！!？?]$/;

function headingLevelFor(line: string): number | null {
  if (SENTENCE_END.test(line)) return null;
  const numbered = NUMBERED_TITLE.exec(line);
  if (numbered && TITLE_WORDS.test(numbered[2])) return Math.min(6, numbered[1].split(".").length + 1);
  const chapter = CHAPTER_TITLE.exec(line);
  if (chapter) return chapter[1] === "章" ? 2 : 3;
  return null;
}

/** Promote numbered section lines to ATX headings. Leaves tables, HTML, fences and existing headings alone. */
export function inferNumberedHeadings(markdown: string): string {
  let inFence = false;
  return markdown
    .split("\n")
    .map((raw) => {
      const line = raw.trim();
      if (/^(```|~~~)/.test(line)) inFence = !inFence;
      if (inFence || !line || /^[#<|$>\-*]/.test(line)) return raw;
      const level = headingLevelFor(line);
      return level ? `${"#".repeat(level)} ${line}` : raw;
    })
    .join("\n");
}

/** Extensions a general-purpose sidecar converts (by extension — browsers mislabel media types). */
const CONVERTIBLE_EXT = /\.(pdf|docx|xlsx|pptx|png|jpe?g|tiff?)$/;

export function isConvertibleUpload(filename: string): boolean {
  return CONVERTIBLE_EXT.test(filename.toLowerCase());
}

// ---------------------------------------------------------------------------
// Conversion pipeline — turns raw OCR pages into a searchable document.
//
// Each stage mutates one field of the shared draft. To add a processing step,
// append an entry to CONVERSION_STAGES — nothing else changes.
// ---------------------------------------------------------------------------

/** Accumulated state built up by the conversion pipeline. */
export interface ConversionDraft {
  readonly pages: ConvertedPage[];
  markdown: string;
  outline: KnowledgeSection[];
}

type ConversionStage = { name: string; run: (draft: ConversionDraft) => void };

const CONVERSION_STAGES: ConversionStage[] = [
  {
    name: "assemble",
    run: (draft) => {
      draft.markdown = assemblePagedMarkdown(draft.pages);
    },
  },
  {
    name: "infer-headings",
    run: (draft) => {
      // Scans often come back flat — promote numbered section lines when the
      // OCR produced no headings, so the doc stays navigable by section.
      if (parseOutline(draft.markdown).length === 0) {
        draft.markdown = inferNumberedHeadings(draft.markdown);
      }
    },
  },
  {
    name: "parse-outline",
    run: (draft) => {
      draft.outline = parseOutline(draft.markdown);
    },
  },
];

/**
 * Run the conversion pipeline over raw OCR pages, returning the assembled
 * Markdown and its parsed outline.
 */
export function runConversionPipeline(pages: ConvertedPage[]): ConversionDraft {
  const draft: ConversionDraft = { pages, markdown: "", outline: [] };
  for (const stage of CONVERSION_STAGES) stage.run(draft);
  return draft;
}
