/**
 * Knowledge outline — pure Markdown structure helpers.
 *
 * The document store keeps clean Markdown plus a derived OUTLINE: every ATX
 * heading turned into an addressable {anchor, level, line span, size}. This
 * outline is the bridge between grep_docs (a hit → which section) and
 * read_section (a section anchor → bounded content). No IO, no React, no DOM —
 * safe to unit-test and to run on both server and desktop.
 */

import type { KnowledgeSection } from "@aibuddy/common";

/** Rough char→token ratio — good enough for paging thresholds. */
const CHARS_PER_TOKEN = 4;

/** One read_section page: ~1.5K tokens of content before a cursor is returned. */
export const READ_SECTION_TOKEN_BUDGET = 1500;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

// ATX heading: 1–6 `#`, a space, the title, optional trailing `#`s.
const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE_RE = /^\s*(```|~~~)/;

interface Heading {
  line: number;
  level: number;
  title: string;
}

function collectHeadings(lines: string[]): Heading[] {
  const heads: Heading[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    if (FENCE_RE.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = HEADING_RE.exec(lines[i]);
    if (m) heads.push({ line: i, level: m[1].length, title: m[2].trim() });
  }
  return heads;
}

function slugify(title: string): string {
  return (
    title
      .toLowerCase()
      // keep ASCII word chars + CJK; everything else becomes a separator
      .replace(/[^a-z0-9一-鿿]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "section"
  );
}

/**
 * Parse ATX headings into an outline. A section spans from its heading to the
 * next heading of the same-or-higher level (so a parent's span encloses its
 * children — read_section trims to the parent's own body and lists children).
 *
 * Anchors are stable ids: a leading dotted number ("3", "3.1") when the title
 * carries one, else a slug of the title. Collisions get a `-2` / `-3` suffix.
 */
export function parseOutline(markdown: string): KnowledgeSection[] {
  const lines = markdown.split("\n");
  const heads = collectHeadings(lines);
  const used = new Map<string, number>();

  const anchorFor = (title: string): string => {
    const numbered = /^(\d+(?:\.\d+)*)/.exec(title.trim());
    const base = numbered ? numbered[1] : slugify(title);
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    return seen === 0 ? base : `${base}-${seen + 1}`;
  };

  return heads.map((head, h) => {
    let lineEnd = lines.length;
    for (let k = h + 1; k < heads.length; k++) {
      if (heads[k].level <= head.level) {
        lineEnd = heads[k].line;
        break;
      }
    }
    const body = lines.slice(head.line, lineEnd).join("\n");
    return {
      anchor: anchorFor(head.title),
      title: head.title,
      level: head.level,
      lineStart: head.line,
      lineEnd,
      tokens: estimateTokens(body),
    };
  });
}

// ---------------------------------------------------------------------------
// Section resolution + paging (read_section)
// ---------------------------------------------------------------------------

export interface ResolvedSection {
  title: string;
  /** First line of the section's own body (inclusive). */
  start: number;
  /** End of the section's own body (exclusive) — stops before the first child heading. */
  contentEnd: number;
  /** Direct child headings, so the agent can jump instead of paging. */
  subsections: { anchor: string; title: string }[];
}

/**
 * Resolve a section reference (anchor first, then case-insensitive title) into
 * a body range + its direct children. A heading-less (flat) document has an
 * empty outline → the whole document is one implicit section. Returns null when
 * the reference matches nothing.
 */
export function resolveSection(outline: KnowledgeSection[], ref: string, totalLines: number): ResolvedSection | null {
  if (outline.length === 0) {
    return { title: "Document", start: 0, contentEnd: totalLines, subsections: [] };
  }

  const target =
    outline.find((s) => s.anchor === ref) ?? outline.find((s) => s.title.toLowerCase() === ref.trim().toLowerCase());
  if (!target) return null;

  const children = outline.filter(
    (s) => s.lineStart > target.lineStart && s.lineStart < target.lineEnd && s.level === target.level + 1,
  );
  const contentEnd = children.length ? children[0].lineStart : target.lineEnd;
  return {
    title: target.title,
    start: target.lineStart,
    contentEnd,
    subsections: children.map((c) => ({ anchor: c.anchor, title: c.title })),
  };
}

export interface Page {
  content: string;
  /** Next line to resume from, or null when the range is exhausted. */
  nextCursor: number | null;
}

/** Accumulate lines [from, to) up to a token budget; hand back a resume cursor. */
export function pageLines(lines: string[], from: number, to: number, budget = READ_SECTION_TOKEN_BUDGET): Page {
  const out: string[] = [];
  let acc = 0;
  let i = Math.max(from, 0);
  while (i < to) {
    const cost = estimateTokens(lines[i]) + 1;
    if (out.length > 0 && acc + cost > budget) break;
    out.push(lines[i]);
    acc += cost;
    i++;
  }
  return { content: out.join("\n"), nextCursor: i < to ? i : null };
}

// ---------------------------------------------------------------------------
// Ranked keyword search (over sections, not raw lines)
// ---------------------------------------------------------------------------

export interface SectionSearchHit {
  anchor: string;
  /** Section heading title; "" for the implicit whole-doc section of a flat file. */
  title: string;
  /** Relevance score — higher is better. Drives cross-document ranking. */
  score: number;
  /** 0-based index of the representative (best-matching) line. */
  line: number;
  /** The representative line, trimmed + clipped. */
  snippet: string;
}

const SNIPPET_MAX_CHARS = 200;

/** A term spanning ≥2 chars (ASCII word or CJK bigram) is a stronger signal than a lone CJK char. */
const termWeight = (term: string): number => (term.length >= 2 ? 2 : 1);

/**
 * Split a query into weighted match terms. ASCII / alphanumeric words (≥2 chars)
 * are kept whole; each CJK run is expanded into BOTH its single characters — so
 * "餐补" can still reach "餐饮补助" through the shared 餐 + 补 — AND its adjacent
 * bigrams (a stronger, contiguous signal). Deduped + lowercased. A `"quoted"`
 * query is exact-substring mode and never reaches here.
 */
export function tokenizeQuery(query: string): string[] {
  const terms = new Set<string>();
  for (const tok of query.toLowerCase().split(/[^\p{L}\p{N}]+/u)) {
    if (!tok) continue;
    if (/[a-z0-9]/.test(tok) && tok.length >= 2) terms.add(tok);
    for (const run of tok.match(/[一-鿿]+/g) ?? []) {
      for (let i = 0; i < run.length; i++) {
        terms.add(run[i]); // single char — recall
        if (i + 1 < run.length) terms.add(run.slice(i, i + 2)); // bigram — precision
      }
    }
  }
  return [...terms];
}

/** Inner text of a `"quoted"` query → exact-substring mode; null otherwise. */
function exactPhrase(query: string): string | null {
  const m = /^\s*"(.+)"\s*$/.exec(query);
  return m ? m[1].toLowerCase() : null;
}

interface SectionSpan {
  anchor: string;
  title: string;
  start: number;
  end: number;
}

function sectionSpans(outline: KnowledgeSection[], totalLines: number): SectionSpan[] {
  if (outline.length === 0) return [{ anchor: "all", title: "", start: 0, end: totalLines }];
  // Score each section on its OWN body — from its heading to the NEXT heading in
  // document order (outline is doc-ordered), not its enclosing `lineEnd` (which
  // spans descendants). Otherwise a parent / top-level heading matches everything
  // its children do and floods the ranking with whole-document duplicates.
  return outline.map((s, i) => ({
    anchor: s.anchor,
    title: s.title,
    start: s.lineStart,
    end: outline[i + 1]?.lineStart ?? totalLines,
  }));
}

/**
 * Rank a document's sections against a query. Non-quoted: score = weighted
 * coverage of distinct query terms in the body + a 1.5× bonus for terms in the
 * heading (a title match is a strong signal). Quoted: exact-substring occurrence
 * count (precise lookups — ids, codes, verbatim phrases). Each returned section
 * carries a representative snippet (its best-matching line). Top `capPerDoc` only.
 */
export function searchSections(
  markdown: string,
  outline: KnowledgeSection[],
  query: string,
  capPerDoc: number,
): SectionSearchHit[] {
  const phrase = exactPhrase(query);
  const terms = phrase ? [] : tokenizeQuery(query);
  if (!phrase && terms.length === 0) return [];

  const lines = markdown.split("\n");
  const hits: SectionSearchHit[] = [];

  for (const sec of sectionSpans(outline, lines.length)) {
    const titleLower = sec.title.toLowerCase();
    let score = 0;
    let bestLine = sec.start;
    let bestLineScore = -1;

    for (let i = sec.start; i < sec.end; i++) {
      const lineLower = lines[i].toLowerCase();
      let lineScore = 0;
      if (phrase) {
        if (lineLower.includes(phrase)) lineScore = 1;
      } else {
        for (const term of terms) if (lineLower.includes(term)) lineScore += termWeight(term);
      }
      if (lineScore > bestLineScore) {
        bestLineScore = lineScore;
        bestLine = i;
      }
    }

    if (phrase) {
      // occurrence proxy: number of lines in the section containing the phrase
      for (let i = sec.start; i < sec.end; i++) if (lines[i].toLowerCase().includes(phrase)) score++;
    } else {
      const bodyLower = lines.slice(sec.start, sec.end).join("\n").toLowerCase();
      for (const term of terms) {
        const w = termWeight(term);
        if (bodyLower.includes(term)) score += w;
        if (titleLower.includes(term)) score += w * 1.5;
      }
    }

    if (score > 0) {
      hits.push({
        anchor: sec.anchor,
        title: sec.title,
        score,
        line: bestLine,
        snippet: (lines[bestLine] ?? "").trim().slice(0, SNIPPET_MAX_CHARS),
      });
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, capPerDoc);
}
