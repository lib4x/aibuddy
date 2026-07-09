"use client";

import type { ReactNode } from "react";
import { ExternalLink } from "lucide-react";

/**
 * Shared primitives for the exa people/company search tool renderers and their
 * detail sheets. Kept here (not duplicated per file) because both entity views
 * share the same helpers, highlight rendering, labelled-section shell, and
 * meta footer — only the entity body differs.
 */

// ── Pure helpers ──

export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();
}

export function formatNumber(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

/**
 * Collapse markdown links `[label](url)` down to just `label`. Exa highlights are
 * scraped LinkedIn text full of long, unbreakable link URLs — rendered as plain
 * text they overflow horizontally (a URL is one space-less token). The URL is
 * noise in an excerpt, so drop it and keep the label.
 */
function cleanExcerpt(text: string): string {
  return text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
}

/**
 * Exa concatenates a page's relevant excerpts into one string joined by `\n...\n`.
 * Split back into discrete quote blocks for the highlights section.
 */
export function splitHighlights(highlights: string[]): string[] {
  return highlights
    .flatMap((h) => h.split(/\n\.\.\.\n/))
    .map((s) => cleanExcerpt(s).trim())
    .filter(Boolean);
}

/**
 * Detail sheet styled as a floating "island": inset from the viewport edges
 * (`inset-y-2 right-2` + `h-auto`, replacing the base Sheet's flush
 * `inset-y-0 right-0 h-full`), with rounded corners, a full border, shadow and
 * clipped overflow. A literal `m-1` can't detach the base Sheet because it's
 * edge-pinned and forced full-height — insetting is the equivalent that actually
 * floats it. `sm:max-w-lg` widens it past the default; `w-3/4` base is kept.
 */
export const DETAIL_SHEET_CONTENT_CLASS =
  "inset-y-2 right-2 h-auto gap-0 overflow-hidden rounded-xl border p-0 shadow-xl sm:max-w-lg";

// ── Presentational shells ──

/** Labelled section inside a detail sheet body. */
export function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className="text-muted-foreground text-2xs font-medium tracking-wide uppercase">{title}</h3>
      {children}
    </section>
  );
}

/** Full summary text — no clamp; preserves exa's line breaks / bullet markers. */
export function SummaryText({ text }: { text: string }) {
  return <p className="text-foreground/80 text-xs leading-relaxed break-words whitespace-pre-line">{text}</p>;
}

export function HighlightsSection({ highlights, title }: { highlights: string[]; title: string }) {
  const blocks = splitHighlights(highlights);
  if (blocks.length === 0) return null;
  return (
    <DetailSection title={title}>
      <div className="space-y-2">
        {blocks.map((block, i) => (
          <blockquote
            key={i}
            className="border-muted-foreground/20 text-muted-foreground border-l-2 pl-3 text-xs leading-relaxed break-words whitespace-pre-line"
          >
            {block}
          </blockquote>
        ))}
      </div>
    </DetailSection>
  );
}

/** Source / author / date meta + open-original link, pinned to the sheet footer. */
export function DetailMetaFooter({
  url,
  source,
  publishedDate,
  author,
  openLabel,
}: {
  url: string;
  source?: string;
  publishedDate?: string;
  author?: string;
  openLabel: string;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="text-muted-foreground/70 text-2xs flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
        {source && <span className="uppercase">{source}</span>}
        {author && <span className="truncate">{author}</span>}
        {publishedDate && <span>{publishedDate}</span>}
      </div>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="text-primary hover:text-primary/80 inline-flex shrink-0 items-center gap-1 text-xs font-medium"
      >
        {openLabel}
        <ExternalLink className="size-3" />
      </a>
    </div>
  );
}
