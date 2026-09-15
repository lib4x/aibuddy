/**
 * Featured scenario ("精选场景") — a curated, themed entry card on the experts
 * discovery page. Each scenario bundles a few catalogue items (experts and/or
 * teams) around a use-case theme (内容创作 / 投资分析 …). Items reference agents
 * and teams by slug; the client resolves them against the already-loaded
 * catalogues for display (no server-side join).
 */

export type FeaturedScenarioItemKind = "agent" | "team";

export interface FeaturedScenarioItem {
  kind: FeaturedScenarioItemKind;
  /** Slug of the referenced agent (kind="agent") or agent-team (kind="team"). */
  slug: string;
}

export interface FeaturedScenario {
  id: string;
  slug: string;
  title: string;
  /** Cover image URL (absolute or /api/upload path). Null → a themed fallback. */
  coverImage: string | null;
  items: FeaturedScenarioItem[];
  /** Ascending display order in the featured row. */
  sortOrder: number;
  createdAt: string;
}
