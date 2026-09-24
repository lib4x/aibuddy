/**
 * Knowledge citations — the one wire format between the knowledge tools (which
 * emit ready-made citations), the agent (which copies them verbatim into its
 * answer) and the client (which renders them as chips that open the original).
 *
 * A citation is a plain Markdown link with a `kb://` href, so it survives any
 * Markdown pipeline and degrades to readable text where chips aren't rendered:
 *
 *   [WI-ASM-012 Rev.D §4.2 p.7](kb://<documentId>?section=4.2&page=7)
 */

export const KNOWLEDGE_CITATION_SCHEME = "kb://";

export interface KnowledgeCitationTarget {
  documentId: string;
  /** Section anchor (e.g. "4.2"); omitted when citing the whole document. */
  section?: string | null;
  /** Original page (converted scans); omitted for text imports. */
  page?: number | null;
}

export interface KnowledgeCitationLabelParts {
  title: string;
  docNumber?: string | null;
  revision?: string | null;
  section?: string | null;
  page?: number | null;
}

export function buildKnowledgeCitationHref({ documentId, section, page }: KnowledgeCitationTarget): string {
  const params = new URLSearchParams();
  if (section) params.set("section", section);
  if (page) params.set("page", String(page));
  const query = params.toString();
  return `${KNOWLEDGE_CITATION_SCHEME}${documentId}${query ? `?${query}` : ""}`;
}

/** "WI-ASM-012 Rev.D §4.2 p.7" — the document number + revision when controlled, else the title. */
export function buildKnowledgeCitationLabel({
  title,
  docNumber,
  revision,
  section,
  page,
}: KnowledgeCitationLabelParts): string {
  const head = docNumber ? [docNumber, revision].filter(Boolean).join(" ") : title;
  return [head, section ? `§${section}` : null, page ? `p.${page}` : null].filter(Boolean).join(" ");
}

/** The full Markdown citation link. */
export function buildKnowledgeCitation(parts: KnowledgeCitationLabelParts & KnowledgeCitationTarget): string {
  // Brackets in a title would break the link label.
  const label = buildKnowledgeCitationLabel(parts).replace(/[[\]]/g, "");
  return `[${label}](${buildKnowledgeCitationHref(parts)})`;
}

/** Parse a `kb://` href; null for anything else. */
export function parseKnowledgeCitationHref(href: string | null | undefined): KnowledgeCitationTarget | null {
  if (!href?.startsWith(KNOWLEDGE_CITATION_SCHEME)) return null;
  const rest = href.slice(KNOWLEDGE_CITATION_SCHEME.length);
  const [id, query = ""] = rest.split("?");
  if (!id) return null;
  const params = new URLSearchParams(query);
  const page = Number(params.get("page"));
  return {
    documentId: decodeURIComponent(id),
    section: params.get("section"),
    page: Number.isInteger(page) && page > 0 ? page : null,
  };
}
