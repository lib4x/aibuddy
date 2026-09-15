import type { FeaturedScenario, FeaturedScenarioItem } from "@aibuddy/common";

import type { featuredScenario } from "@/db/schemas";

type FeaturedScenarioRow = typeof featuredScenario.$inferSelect;

function toItems(raw: unknown): FeaturedScenarioItem[] {
  return Array.isArray(raw) ? (raw as FeaturedScenarioItem[]) : [];
}

export function toFeaturedScenario(row: FeaturedScenarioRow): FeaturedScenario {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    coverImage: row.coverImage,
    items: toItems(row.items),
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
  };
}
