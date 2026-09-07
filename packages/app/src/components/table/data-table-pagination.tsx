import { useMemo } from "react";
import type { Table } from "@tanstack/react-table";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { getPageRange } from "@/components/pagination";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

interface DataTablePaginationProps<TData> {
  table: Table<TData>;
  pageSizeOptions?: number[];
}

export function DataTablePagination<TData>({
  table,
  pageSizeOptions = [10, 20, 30, 50, 100],
}: DataTablePaginationProps<TData>) {
  const { pageIndex, pageSize } = table.getState().pagination;
  const pageCount = table.getPageCount();
  const totalRows = table.getCoreRowModel().rows.length;
  const from = pageIndex * pageSize + 1;
  const to = Math.min((pageIndex + 1) * pageSize, totalRows);

  const pages = useMemo(() => getPageRange(pageIndex + 1, pageCount), [pageIndex, pageCount]);

  return (
    <div className="flex items-center justify-between gap-4">
      {/* Left: page size */}
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground text-xs">Show</span>
        <Select value={`${pageSize}`} onValueChange={(value) => table.setPageSize(Number(value))}>
          <SelectTrigger size="sm" className="w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent matchTriggerWidth side="top" align="center">
            {pageSizeOptions.map((size) => (
              <SelectItem key={size} value={`${size}`}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground text-xs">entries</span>
      </div>

      {/* Center: page numbers */}
      {pageCount > 1 && (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => table.previousPage()}
            disabled={!table.getCanPreviousPage()}
          >
            <ChevronLeft className="size-4" />
          </Button>

          {pages.map((page, i) =>
            page === "..." ? (
              <span key={`dots-${i}`} className="text-muted-foreground px-1 text-xs">
                ...
              </span>
            ) : (
              <Button
                key={page}
                variant={page === pageIndex + 1 ? "default" : "ghost"}
                size="icon-sm"
                className={cn("tabular-nums", page === pageIndex + 1 && "pointer-events-none")}
                onClick={() => table.setPageIndex((page as number) - 1)}
              >
                {page}
              </Button>
            ),
          )}

          <Button variant="ghost" size="icon-sm" onClick={() => table.nextPage()} disabled={!table.getCanNextPage()}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}

      {/* Right: entry info */}
      <p className="text-muted-foreground text-xs tabular-nums">
        {from} - {to} of {totalRows} entries
      </p>
    </div>
  );
}
