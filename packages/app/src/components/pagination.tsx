import { useMemo, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;

/**
 * Page numbers with ellipsis around current — a window of pages either side of
 * `current`, anchored by the first + last page. Shared by {@link Pagination} and
 * DataTablePagination so client- and server-paginated views match.
 *
 * Note: a windowed number strip inherently re-shuffles (the window re-centers on the
 * current page) as you navigate. Views where that motion is undesirable should use the
 * `simple` prev/next mode of {@link Pagination} instead of numbered pages.
 */
export function getPageRange(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "...")[] = [];
  const siblings = 1;
  const start = Math.max(2, current - siblings);
  const end = Math.min(total - 1, current + siblings);
  pages.push(1);
  if (start > 2) pages.push("...");
  for (let i = start; i <= end; i++) pages.push(i);
  if (end < total - 1) pages.push("...");
  pages.push(total);
  return pages;
}

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (p: number) => void;
  onPageSizeChange: (s: number) => void;
  /**
   * Prev/next + "page X of Y" instead of numbered pages. A numbered strip re-centers on
   * the current page as you navigate (the numbers visibly re-shuffle); for lists where
   * that motion reads as flicker, `simple` is calmer and never re-shuffles.
   */
  simple?: boolean;
  pageSizeOptions?: readonly number[];
  disabled?: boolean;
}

/**
 * Controlled pagination bar: given `page` / `pageSize` / `total` it renders the
 * page-size selector, page numbers, and prev/next, and emits change events. The
 * caller owns the data — it works the same whether pages are fetched from the
 * server or sliced on the client. Reads `pagination.*` from the shared `common`
 * namespace. (For pagination bound to a DataTable instance, see DataTablePagination.)
 */
export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  simple,
  pageSizeOptions = PAGE_SIZE_OPTIONS,
  disabled = false,
}: PaginationProps) {
  const { t } = useTranslation("common");
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const pages = useMemo(() => getPageRange(page, pageCount), [page, pageCount]);

  return (
    <div className="@container w-full">
      {/* Equal side tracks keep navigation centered regardless of label widths. */}
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 @3xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        {/* Page size selector */}
        <div className="col-start-1 row-start-1 flex items-center gap-2 justify-self-start">
          <span className="text-muted-foreground text-xs">{t("pagination.show")}</span>
          <Select disabled={disabled} value={`${pageSize}`} onValueChange={(v) => onPageSizeChange(Number(v))}>
            <SelectTrigger size="sm" className="w-20" aria-label={t("pagination.pageSize")}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent matchTriggerWidth side="top" align="center">
              {pageSizeOptions.map((s) => (
                <SelectItem key={s} value={`${s}`}>
                  {s}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground text-xs">{t("pagination.entries")}</span>
        </div>

        {/* Range counter */}
        <p className="text-muted-foreground col-start-2 row-start-1 min-w-0 justify-self-end text-right text-xs tabular-nums @3xl:col-start-3">
          {t("pagination.summary", { start: from, end: to, total })}
        </p>

        {/* Page nav — prev/next + "page X of Y" (simple, never re-shuffles) or numbered pages */}
        {pageCount > 1 &&
          (simple ? (
            <div className="col-span-2 col-start-1 row-start-2 flex max-w-full flex-wrap items-center justify-center gap-1.5 justify-self-center @3xl:col-span-1 @3xl:col-start-2 @3xl:row-start-1">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => onPageChange(page - 1)}
                disabled={disabled || page <= 1}
                aria-label={t("pagination.previous")}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <span className="text-muted-foreground px-1 text-xs tabular-nums">
                {t("pagination.pageOf", { page, pageCount })}
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => onPageChange(page + 1)}
                disabled={disabled || page >= pageCount}
                aria-label={t("pagination.next")}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          ) : (
            <div className="col-span-2 col-start-1 row-start-2 flex max-w-full flex-wrap items-center justify-center gap-1 justify-self-center @3xl:col-span-1 @3xl:col-start-2 @3xl:row-start-1">
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => onPageChange(page - 1)}
                disabled={disabled || page <= 1}
                aria-label={t("pagination.previous")}
              >
                <ChevronLeft className="size-4" />
              </Button>
              {pages.map((p, i) =>
                p === "..." ? (
                  <span key={`dots-${i}`} className="text-muted-foreground px-1 text-xs">
                    ...
                  </span>
                ) : (
                  <Button
                    key={p}
                    disabled={disabled}
                    aria-current={p === page ? "page" : undefined}
                    aria-label={t("pagination.goToPage", { page: p })}
                    variant={p === page ? "default" : "ghost"}
                    size="icon-sm"
                    className={cn("tabular-nums", p === page && "pointer-events-none")}
                    onClick={() => onPageChange(p as number)}
                  >
                    {p}
                  </Button>
                ),
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => onPageChange(page + 1)}
                disabled={disabled || page >= pageCount}
                aria-label={t("pagination.next")}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          ))}
      </div>
    </div>
  );
}

/** Shared frame for pagination inside a table panel. */
export function TablePaginationFooter({ children }: { children: ReactNode }) {
  return (
    <div className="bg-card border-border/60 flex min-h-12 shrink-0 items-center border-t px-4 py-2">{children}</div>
  );
}
