import { useMemo, type ReactNode } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import type { KnowledgeDocument, KnowledgeDocumentStatus } from "@aibuddy/common";

import { KNOWLEDGE_STATUSES, statusCounts } from "@/lib/knowledge";
import { cn } from "@/lib/utils";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { SegmentedControl, type SegmentedControlOption } from "@/components/ui/segmented-control";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export type KnowledgeStatusFilter = "all" | KnowledgeDocumentStatus;

/** Category filter values: a category name, or one of these two sentinels. */
const ALL_CATEGORIES = "__all__";
const UNCATEGORIZED = "__none__";

/** Always offered even when empty — the two states every library has. */
const BASE_STATUSES: KnowledgeDocumentStatus[] = ["pending", "ready"];

export interface KnowledgeListFilters {
  status: KnowledgeStatusFilter;
  setStatus: (status: KnowledgeStatusFilter) => void;
  category: string;
  setCategory: (category: string) => void;
  query: string;
  setQuery: (query: string) => void;
  counts: Record<KnowledgeStatusFilter, number>;
  /** Category name → document count, most populated first. */
  categories: [string, number][];
  uncategorized: number;
  /** The documents that pass every filter. */
  shown: KnowledgeDocument[];
}

/**
 * Library filter state for a document list — status, category and a title /
 * document-number query, kept in the URL (`?status=&category=&q=`) so a filtered
 * view survives refresh and can be shared.
 */
export function useKnowledgeListFilters(documents: KnowledgeDocument[]): KnowledgeListFilters {
  const [params, setParams] = useSearchParams();
  const setParam = (key: string, value: string, fallback: string) =>
    setParams(
      (p) => {
        if (value && value !== fallback) p.set(key, value);
        else p.delete(key);
        return p;
      },
      { replace: true },
    );

  const rawStatus = params.get("status");
  const status: KnowledgeStatusFilter = KNOWLEDGE_STATUSES.includes(rawStatus as KnowledgeDocumentStatus)
    ? (rawStatus as KnowledgeDocumentStatus)
    : "all";
  const category = params.get("category") ?? ALL_CATEGORIES;
  const query = params.get("q") ?? "";

  const counts = useMemo(() => statusCounts(documents), [documents]);
  const categories = useMemo(() => {
    const byName = new Map<string, number>();
    for (const d of documents) if (d.category) byName.set(d.category, (byName.get(d.category) ?? 0) + 1);
    return [...byName.entries()].sort((a, b) => b[1] - a[1]);
  }, [documents]);
  const uncategorized = documents.filter((d) => !d.category).length;

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return documents.filter(
      (d) =>
        (status === "all" || d.status === status) &&
        (category === ALL_CATEGORIES || (category === UNCATEGORIZED ? !d.category : d.category === category)) &&
        (!q ||
          d.title.toLowerCase().includes(q) ||
          (d.docNumber?.toLowerCase().includes(q) ?? false) ||
          (d.source?.toLowerCase().includes(q) ?? false)),
    );
  }, [documents, status, category, query]);

  return {
    status,
    setStatus: (s) => setParam("status", s, "all"),
    category,
    setCategory: (c) => setParam("category", c, ALL_CATEGORIES),
    query,
    setQuery: (q) => setParam("q", q, ""),
    counts,
    categories,
    uncategorized,
    shown,
  };
}

/**
 * The knowledge library's filter row — directly under the page header, the same
 * shell as the admin list pages' FilterBar: status tabs (with counts) and a
 * category select on the left, an optional title / document-number search on the
 * right. Status tabs list only statuses that currently have documents (plus
 * In review / Published and the active one), so the row stays short.
 */
export function KnowledgeFilterBar({
  filters,
  leading,
  searchable = true,
  className,
}: {
  filters: KnowledgeListFilters;
  /** Controls placed before the status tabs (e.g. the settings page's scope switch). */
  leading?: ReactNode;
  /** Off where the page already has its own search (the settings page's retrieval test). */
  searchable?: boolean;
  className?: string;
}) {
  const { t } = useTranslation("knowledge");
  const { status, setStatus, category, setCategory, query, setQuery, counts, categories, uncategorized } = filters;

  const statusOptions: SegmentedControlOption<KnowledgeStatusFilter>[] = [
    { value: "all", label: t("admin.all"), badge: counts.all },
    ...KNOWLEDGE_STATUSES.filter((s) => BASE_STATUSES.includes(s) || counts[s] > 0 || s === status).map((s) => ({
      value: s,
      label: t(`status.${s}`),
      badge: counts[s],
    })),
  ];

  return (
    <div className={cn("flex flex-wrap items-center gap-2 border-b px-4 py-2", className)}>
      {leading}
      <SegmentedControl value={status} onChange={setStatus} options={statusOptions} />
      {categories.length > 0 && (
        <Select value={category} onValueChange={setCategory}>
          <SelectTrigger size="sm" className="w-44 text-xs" aria-label={t("library.categories")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL_CATEGORIES}>{t("library.allCategoriesLabel")}</SelectItem>
            {categories.map(([name, n]) => (
              <SelectItem key={name} value={name}>
                {name}
                <span className="text-muted-foreground ml-1 tabular-nums">{n}</span>
              </SelectItem>
            ))}
            {uncategorized > 0 && (
              <SelectItem value={UNCATEGORIZED}>
                {t("library.uncategorized")}
                <span className="text-muted-foreground ml-1 tabular-nums">{uncategorized}</span>
              </SelectItem>
            )}
          </SelectContent>
        </Select>
      )}
      {searchable && (
        <InputGroup className="ml-auto h-8 w-auto max-w-56">
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("library.searchPlaceholder")}
            aria-label={t("library.searchPlaceholder")}
            className="h-8 text-xs"
          />
        </InputGroup>
      )}
    </div>
  );
}
