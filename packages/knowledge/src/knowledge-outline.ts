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
  /** The resolved section's anchor; null for the implicit whole-document section of a flat doc. */
  anchor: string | null;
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
    return { anchor: null, title: "Document", start: 0, contentEnd: totalLines, subsections: [] };
  }

  const target =
    outline.find((s) => s.anchor === ref) ?? outline.find((s) => s.title.toLowerCase() === ref.trim().toLowerCase());
  if (!target) return null;

  const children = outline.filter(
    (s) => s.lineStart > target.lineStart && s.lineStart < target.lineEnd && s.level === target.level + 1,
  );
  const contentEnd = children.length ? children[0].lineStart : target.lineEnd;
  return {
    anchor: target.anchor,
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
// Ranked keyword search — BM25 over sections, scored across the whole corpus
// ---------------------------------------------------------------------------

export interface SectionSearchHit {
  anchor: string;
  /** Section heading title; "" for the implicit whole-doc section of a flat file. */
  title: string;
  /** Relevance score — higher is better. Comparable across documents of one ranking call. */
  score: number;
  /** 0-based index of the representative (best-matching) line. */
  line: number;
  /** The representative line, trimmed + clipped; a table row carries its header ("header → row"). */
  snippet: string;
  /** Original page of the representative line (from `<!-- page:N -->` anchors); null for text imports. */
  page: number | null;
}

/** One document as the ranker sees it. */
export interface SearchableDoc {
  markdown: string;
  outline: KnowledgeSection[];
}

export interface CorpusSearchHit extends SectionSearchHit {
  /** Index into the `docs` array passed to `rankSections`. */
  docIndex: number;
}

const SNIPPET_MAX_CHARS = 200;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
/** A term in the heading is a strong signal — added on top of the body score, IDF-weighted. */
const TITLE_BOOST = 1.5;
/** A term in an enclosing heading (parent section, doc title) — weak context, not a match on its own. */
const ANCESTOR_BOOST = 0.3;

const PAGE_ANCHOR_RE = /^\s*<!-- page:(\d+) -->\s*$/;

/**
 * Code-like tokens — part numbers, material grades, document numbers, thread
 * specs: "6061-t6", "m8×1.25", "wi-smt-003", "q235b". Kept whole (and weighted
 * highest) so the exact identifier outranks sections that merely share its parts.
 */
const CODE_RE = /[a-z0-9]+(?:[-_./×][a-z0-9]+)+/g;
const isCode = (term: string): boolean => /[-_./×]/.test(term);

/** Prior weight on top of IDF: whole codes > words / CJK bigrams > lone CJK chars. */
const termWeight = (term: string): number => (isCode(term) ? 3 : term.length >= 2 ? 2 : 1);

/**
 * Split a query into match terms. Code-like tokens are kept whole; ASCII /
 * alphanumeric words (≥2 chars) are kept; each CJK run is expanded into BOTH its
 * single characters — so "餐补" can still reach "餐饮补助" through the shared 餐 +
 * 补 — AND its adjacent bigrams (a stronger, contiguous signal). IDF then makes
 * ubiquitous characters ("的", "么") nearly free. Deduped + lowercased. A
 * `"quoted"` query is exact-substring mode and never reaches here.
 */
export function tokenizeQuery(query: string): string[] {
  const lower = query.toLowerCase();
  const terms = new Set<string>(lower.match(CODE_RE) ?? []);
  for (const tok of lower.split(/[^\p{L}\p{N}]+/u)) {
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

function countOccurrences(haystack: string, needle: string): number {
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) n++;
  return n;
}

/** The original page a line sits on — the nearest `<!-- page:N -->` at or above it. */
export function pageAtLine(lines: string[], line: number): number | null {
  for (let i = Math.min(line, lines.length - 1); i >= 0; i--) {
    const m = PAGE_ANCHOR_RE.exec(lines[i]);
    if (m) return Number(m[1]);
  }
  return null;
}

// ── table-aware snippets ──

const clip = (text: string): string => text.trim().slice(0, SNIPPET_MAX_CHARS);
const stripTags = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const joinCells = (cells: string[]): string => cells.join(" | ");

function gfmCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => c.trim());
}

/** A GFM table row → "header | … → row | …", so a hit like "M8 | 25 | ±10%" says what each column means. */
function gfmRowSnippet(lines: string[], row: number, floor: number): string {
  let top = row;
  while (top - 1 >= floor && lines[top - 1].trim().startsWith("|")) top--;
  if (row <= top + 1) return clip(joinCells(gfmCells(lines[row]))); // the header / separator itself
  return clip(`${joinCells(gfmCells(lines[top]))} → ${joinCells(gfmCells(lines[row]))}`);
}

/** An HTML table (OCR engines emit these) → its header row + the row matching the most terms. */
function htmlRowSnippet(
  lines: string[],
  at: number,
  span: { start: number; end: number },
  terms: string[],
): string | null {
  let top = at;
  while (top > span.start && !/<table[\s>]/i.test(lines[top])) top--;
  let bottom = at;
  while (bottom < span.end - 1 && !/<\/table>/i.test(lines[bottom])) bottom++;
  const html = lines.slice(top, bottom + 1).join(" ");
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)].map((m) =>
    [...m[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map((c) => stripTags(c[1])),
  );
  if (rows.length < 2) return null;
  let best = 1;
  let bestHits = -1;
  for (let r = 1; r < rows.length; r++) {
    const text = rows[r].join(" ").toLowerCase();
    const hits = terms.filter((t) => text.includes(t)).length;
    if (hits > bestHits) {
      bestHits = hits;
      best = r;
    }
  }
  return clip(`${joinCells(rows[0])} → ${joinCells(rows[best])}`);
}

function snippetAt(lines: string[], i: number, span: { start: number; end: number }, terms: string[]): string {
  const line = (lines[i] ?? "").trim();
  if (/<t(able|r|d|h)[\s>]/i.test(line)) return htmlRowSnippet(lines, i, span, terms) ?? clip(stripTags(line));
  if (line.startsWith("|")) return gfmRowSnippet(lines, i, span.start);
  return clip(line);
}

// ── ranking ──

interface Span {
  docIndex: number;
  anchor: string;
  title: string;
  titleLower: string;
  /** Enclosing headings (doc title first), lowercased — context a child section inherits. */
  ancestorsLower: string[];
  start: number;
  end: number;
  lines: string[];
  /** Lowercased lines, page anchors blanked (so "page" never matches an anchor). */
  lower: string[];
  body: string;
}

function sectionSpans(doc: SearchableDoc, docIndex: number): Span[] {
  const lines = doc.markdown.split("\n");
  const lower = lines.map((l) => (PAGE_ANCHOR_RE.test(l) ? "" : l.toLowerCase()));
  // Score each section on its OWN body — from its heading to the NEXT heading in
  // document order (outline is doc-ordered), not its enclosing `lineEnd` (which
  // spans descendants). Otherwise a parent / top-level heading matches everything
  // its children do and floods the ranking with whole-document duplicates.
  if (doc.outline.length === 0) {
    return [
      {
        docIndex,
        anchor: "all",
        title: "",
        titleLower: "",
        ancestorsLower: [],
        start: 0,
        end: lines.length,
        lines,
        lower,
        body: lower.join("\n"),
      },
    ];
  }
  const stack: { level: number; titleLower: string }[] = [];
  const spans: Span[] = [];
  doc.outline.forEach((s, i) => {
    while (stack.length && stack[stack.length - 1].level >= s.level) stack.pop();
    const ancestorsLower = stack.map((a) => a.titleLower);
    stack.push({ level: s.level, titleLower: s.title.toLowerCase() });
    const end = doc.outline[i + 1]?.lineStart ?? lines.length;
    // A heading-only section (the doc title, a parent whose content is all in its
    // children) is never a useful hit — its title still reaches the children as context.
    if (!lower.slice(s.lineStart + 1, end).some((l) => l.trim())) return;
    spans.push({
      docIndex,
      anchor: s.anchor,
      title: s.title,
      titleLower: s.title.toLowerCase(),
      ancestorsLower,
      start: s.lineStart,
      end,
      lines,
      lower,
      body: lower.slice(s.lineStart, end).join("\n"),
    });
  });
  return spans;
}

/**
 * A GFM table's header / separator row is a poor snippet (the header is added to
 * every row snippet anyway) — move to the table's best-matching data row, else its
 * first data row.
 */
function preferDataRow(span: Span, line: number, weigh: (lowerLine: string) => number): number {
  if (!span.lines[line]?.trim().startsWith("|")) return line;
  let top = line;
  while (top - 1 >= span.start && span.lines[top - 1].trim().startsWith("|")) top--;
  if (line > top + 1) return line;
  let best = -1;
  let bestScore = 0;
  for (let i = top + 2; i < span.end && span.lines[i].trim().startsWith("|"); i++) {
    const s = weigh(span.lower[i]);
    if (s > bestScore) {
      bestScore = s;
      best = i;
    }
  }
  if (best >= 0) return best;
  return span.lines[top + 2]?.trim().startsWith("|") ? top + 2 : line;
}

/**
 * Rank sections across a set of documents against a query.
 *
 * Non-quoted: BM25 over each section's own body (term frequency saturation +
 * length normalization, IDF computed over every section in the call — so scores
 * are comparable across documents), plus an IDF-weighted bonus for terms in the
 * heading. Quoted: exact-substring occurrence count (ids, codes, verbatim
 * phrases). Each hit carries a representative snippet (its best line, with a
 * table header when the line is a table row) and that line's original page.
 * Top `capPerDoc` per document, then merged by score.
 */
export function rankSections(docs: SearchableDoc[], query: string, capPerDoc: number): CorpusSearchHit[] {
  const phrase = exactPhrase(query);
  const terms = phrase ? [phrase] : tokenizeQuery(query);
  if (terms.length === 0) return [];

  const spans = docs.flatMap(sectionSpans);
  if (spans.length === 0) return [];
  const avgLen = spans.reduce((sum, s) => sum + s.body.length, 0) / spans.length || 1;
  const idf = new Map<string, number>();
  for (const term of terms) {
    const df = spans.filter((s) => s.body.includes(term) || s.titleLower.includes(term)).length;
    idf.set(term, Math.log(1 + (spans.length - df + 0.5) / (df + 0.5)));
  }
  const lineWeight = (lowerLine: string): number =>
    terms.reduce((acc, t) => (lowerLine.includes(t) ? acc + termWeight(t) * (idf.get(t) ?? 0) : acc), 0);

  const perDoc = new Map<number, CorpusSearchHit[]>();
  for (const span of spans) {
    let score = 0;
    if (phrase) {
      for (let i = span.start; i < span.end; i++) if (span.lower[i].includes(phrase)) score++;
    } else {
      const lengthNorm = 1 - BM25_B + (BM25_B * span.body.length) / avgLen;
      for (const term of terms) {
        const w = termWeight(term) * (idf.get(term) ?? 0);
        const tf = countOccurrences(span.body, term);
        if (tf > 0) score += (w * (tf * (BM25_K1 + 1))) / (tf + BM25_K1 * lengthNorm);
        if (span.titleLower.includes(term)) score += w * TITLE_BOOST;
        else if (span.ancestorsLower.some((a) => a.includes(term))) score += w * ANCESTOR_BOOST;
      }
    }
    if (score <= 0) continue;

    // Representative line: the best-matching BODY line — the heading already shows
    // as `title`, so it's only the fallback when nothing in the body matches.
    const bodyStart = span.title ? span.start + 1 : span.start;
    let bestLine = span.start;
    let bestLineScore = 0;
    for (let i = bodyStart; i < span.end; i++) {
      const s = phrase ? (span.lower[i].includes(phrase) ? 1 : 0) : lineWeight(span.lower[i]);
      if (s > bestLineScore) {
        bestLineScore = s;
        bestLine = i;
      }
    }
    bestLine = preferDataRow(span, bestLine, lineWeight);
    const hit: CorpusSearchHit = {
      docIndex: span.docIndex,
      anchor: span.anchor,
      title: span.title,
      score,
      line: bestLine,
      snippet: snippetAt(span.lines, bestLine, span, terms),
      page: pageAtLine(span.lines, bestLine),
    };
    const list = perDoc.get(span.docIndex) ?? [];
    list.push(hit);
    perDoc.set(span.docIndex, list);
  }

  return [...perDoc.values()]
    .flatMap((hits) => hits.sort((a, b) => b.score - a.score).slice(0, capPerDoc))
    .sort((a, b) => b.score - a.score);
}

/** Rank one document's sections (IDF over that document alone). */
export function searchSections(
  markdown: string,
  outline: KnowledgeSection[],
  query: string,
  capPerDoc: number,
): SectionSearchHit[] {
  return rankSections([{ markdown, outline }], query, capPerDoc).map(({ docIndex: _docIndex, ...hit }) => hit);
}
