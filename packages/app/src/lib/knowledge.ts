import type { KnowledgeDocument, KnowledgeDocumentStatus, KnowledgeSection } from "@aibuddy/common";

/** Every document status, in library display order. */
export const KNOWLEDGE_STATUSES: readonly KnowledgeDocumentStatus[] = [
  "converting",
  "pending",
  "ready",
  "rejected",
  "failed",
  "superseded",
];

/** Total rough token size of a document's sections, formatted for display. */
export function formatTokens(outline: KnowledgeSection[]): string {
  const total = outline.reduce((sum, s) => sum + s.tokens, 0);
  return total >= 1000 ? `~${(total / 1000).toFixed(1)}k tok` : `~${total} tok`;
}

/**
 * Transient states that drive the "processing" badge + the list's poll-through:
 * a binary original being converted, or a text import in the brief moment before
 * inline ingestion fills it (`pending` with empty markdown).
 */
export function isProcessing(doc: Pick<KnowledgeDocument, "status" | "markdown">): boolean {
  return doc.status === "converting" || (doc.status === "pending" && !doc.markdown);
}

/** Review actions (edit / publish / reject) apply only to these — the rest are system-driven. */
export function isReviewable(status: KnowledgeDocumentStatus): boolean {
  return status === "pending" || status === "rejected" || status === "ready";
}

// ---------------------------------------------------------------------------
// Page anchors — converted originals carry `<!-- page:N -->` before each page's
// Markdown (see @aibuddy/knowledge document-converter). The review workbench
// splits on them to show original page N beside its converted text.
// ---------------------------------------------------------------------------

const PAGE_ANCHOR_RE = /^<!-- page:(\d+) -->$/;

export interface KnowledgePage {
  /** 1-based page number; null for text before the first anchor (or a text import). */
  page: number | null;
  markdown: string;
}

export function splitPages(markdown: string): KnowledgePage[] {
  const pages: KnowledgePage[] = [];
  let current: KnowledgePage = { page: null, markdown: "" };
  const lines: string[] = [];
  const flush = () => {
    current.markdown = lines.join("\n").trim();
    if (current.page !== null || current.markdown) pages.push(current);
    lines.length = 0;
  };
  for (const line of markdown.split("\n")) {
    const m = PAGE_ANCHOR_RE.exec(line.trim());
    if (m) {
      flush();
      current = { page: Number(m[1]), markdown: "" };
    } else {
      lines.push(line);
    }
  }
  flush();
  return pages;
}

/** Replace one page's Markdown inside the full body (keeps every other page byte-identical). */
export function replacePage(markdown: string, page: number, next: string): string {
  return splitPages(markdown)
    .map((p) =>
      p.page === null ? p.markdown : `<!-- page:${p.page} -->\n${p.page === page ? next.trim() : p.markdown}`,
    )
    .join("\n\n");
}

/** Tables on a page — HTML tables (OCR engines) plus GFM tables (header separator rows). */
export function countTables(markdown: string): number {
  const html = markdown.match(/<table[\s>]/gi)?.length ?? 0;
  const gfm = markdown.split("\n").filter((l) => /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(l)).length;
  return html + gfm;
}

// ---------------------------------------------------------------------------
// Section diff — what changed between two revisions, keyed by section anchor
// (numbered anchors like "3.2" are stable across revisions of a controlled doc).
// ---------------------------------------------------------------------------

export type SectionChangeKind = "added" | "modified" | "removed";

export interface SectionChange {
  kind: SectionChangeKind;
  anchor: string;
  title: string;
  /** First page the section appears on (in the newer revision when present). */
  page: number | null;
  before: string | null;
  after: string | null;
}

interface SectionBody {
  title: string;
  body: string;
  page: number | null;
}

/** Each section's OWN body (heading → next heading), page anchors stripped, whitespace-normalized. */
function sectionBodies(doc: Pick<KnowledgeDocument, "markdown" | "outline">): Map<string, SectionBody> {
  const lines = doc.markdown.split("\n");
  const out = new Map<string, SectionBody>();
  doc.outline.forEach((s, i) => {
    const end = doc.outline[i + 1]?.lineStart ?? lines.length;
    let page: number | null = null;
    for (let k = s.lineStart; k >= 0; k--) {
      const m = PAGE_ANCHOR_RE.exec(lines[k].trim());
      if (m) {
        page = Number(m[1]);
        break;
      }
    }
    const body = lines
      .slice(s.lineStart + 1, end)
      .filter((l) => !PAGE_ANCHOR_RE.test(l.trim()))
      .join("\n")
      .replace(/\s+/g, " ")
      .trim();
    out.set(s.anchor, { title: s.title, body, page });
  });
  return out;
}

export function diffSections(
  previous: Pick<KnowledgeDocument, "markdown" | "outline">,
  next: Pick<KnowledgeDocument, "markdown" | "outline">,
): SectionChange[] {
  const before = sectionBodies(previous);
  const after = sectionBodies(next);
  const changes: SectionChange[] = [];
  for (const [anchor, cur] of after) {
    const old = before.get(anchor);
    if (!old) changes.push({ kind: "added", anchor, title: cur.title, page: cur.page, before: null, after: cur.body });
    else if (old.body !== cur.body || old.title !== cur.title)
      changes.push({ kind: "modified", anchor, title: cur.title, page: cur.page, before: old.body, after: cur.body });
  }
  for (const [anchor, old] of before) {
    if (!after.has(anchor))
      changes.push({ kind: "removed", anchor, title: old.title, page: old.page, before: old.body, after: null });
  }
  return changes;
}

/** Count documents by status, plus the total. */
export function statusCounts(docs: KnowledgeDocument[]): Record<"all" | KnowledgeDocumentStatus, number> {
  const counts = Object.fromEntries(KNOWLEDGE_STATUSES.map((s) => [s, 0])) as Record<KnowledgeDocumentStatus, number>;
  for (const d of docs) counts[d.status] += 1;
  return { all: docs.length, ...counts };
}
