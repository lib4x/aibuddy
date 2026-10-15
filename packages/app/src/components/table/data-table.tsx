import { useEffect, useState, type ReactNode } from "react";
import {
  flexRender,
  getCoreRowModel,
  getFacetedMinMaxValues,
  getFacetedUniqueValues,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnPinningState,
  type FilterFn,
  type Row,
  type RowSelectionState,
  type SortingState,
  type Table,
  type TableOptions,
  type VisibilityState,
} from "@tanstack/react-table";
import { FolderOpen, Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { DEFAULT_PAGE_SIZE, TablePaginationFooter } from "@/components/pagination";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { TableBody, TableCell, TableHead, TableHeader, TableRow, Table as TableUI } from "@/components/ui/table";
import { useLocalStorage } from "@/hooks/use-local-storage";
import { useSkipper } from "@/hooks/use-skipper";

import { DataTablePagination } from "./data-table-pagination";
import { SelectedRowsActions } from "./selected-rows-actions";
import type { TableSettings } from "./table-config";
import { TableSortIcon } from "./table-sort-icon";

// ── Augment TanStack types ───────────────────────────────────────

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface TableMeta<TData> {
    deleteRow?: (row: Row<TData>) => void;
    deleteRows?: (rows: Row<TData>[]) => void;
    setTableSettings?: React.Dispatch<React.SetStateAction<TableSettings>>;
    refetchData?: () => void;
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface TableState {
    tableSettings?: TableSettings;
  }
}

// ── Types ────────────────────────────────────────────────────────

export interface DataTableProps<TData> {
  columns: ColumnDef<TData>[];
  data: TData[];
  storageKey: string;
  initialColumnVisibility?: VisibilityState;
  initialColumnPinning?: ColumnPinningState;
  hiddenDataColumns?: string[];
  enableSelection?: boolean;
  /** Show the select-all checkbox column. Defaults to enableSelection value. */
  showSelectColumn?: boolean;
  initialPageSize?: number;
  /** Controlled server pagination, filtering and sorting. */
  serverSide?: Pick<
    TableOptions<TData>,
    "rowCount" | "onPaginationChange" | "onSortingChange" | "onGlobalFilterChange" | "onColumnFiltersChange"
  > & {
    state: Pick<
      import("@tanstack/react-table").TableState,
      "pagination" | "sorting" | "globalFilter" | "columnFilters"
    >;
  };
  /** Show loading spinner instead of table body. */
  loading?: boolean;
  globalFilterFn?: FilterFn<TData>;
  filterFns?: Record<string, FilterFn<TData>>;
  renderToolbar?: (table: Table<TData>) => ReactNode;
  renderSelectedActions?: (table: Table<TData>) => ReactNode;
  renderEmpty?: () => ReactNode;
  /** Row click handler. Ignored on interactive elements (buttons, checkboxes, links). */
  onRowClick?: (row: Row<TData>) => void;
  /** Optional per-row className — use for state-based row decorations (e.g. status rail). */
  getRowClassName?: (row: Row<TData>) => string | undefined;
  onDeleteRow?: (row: Row<TData>) => void;
  onDeleteRows?: (rows: Row<TData>[]) => void;
  onRefetch?: () => void;
}

// ── ColGroup ─────────────────────────────────────────────────────

function ColGroup({
  headers,
  hiddenSet,
}: {
  headers: { column: { id: string; columnDef: { size?: number } } }[];
  hiddenSet: Set<string>;
}) {
  const hasAnySized = headers.some((h) => !hiddenSet.has(h.column.id) && h.column.columnDef.size);
  if (!hasAnySized) return null;

  return (
    <colgroup>
      {headers.map((header) => {
        if (hiddenSet.has(header.column.id)) return null;
        const w = header.column.columnDef.size;
        return <col key={header.column.id} style={w ? { width: w } : undefined} />;
      })}
    </colgroup>
  );
}

// ── Constants ────────────────────────────────────────────────────

const PINNED_CELL_CLS =
  "bg-card transition-colors duration-150 group-hover/row:bg-accent/50 group-data-[state=selected]/row:bg-table-selected";

// ── DataTable Component ──────────────────────────────────────────

export function DataTable<TData>({
  columns,
  data,
  storageKey,
  initialColumnVisibility = {},
  initialColumnPinning = {},
  hiddenDataColumns = [],
  enableSelection = false,
  showSelectColumn,
  initialPageSize = DEFAULT_PAGE_SIZE,
  serverSide,
  loading = false,
  globalFilterFn,
  filterFns,
  renderToolbar,
  renderSelectedActions,
  renderEmpty,
  onRowClick,
  getRowClassName,
  onDeleteRow,
  onDeleteRows,
  onRefetch,
}: DataTableProps<TData>) {
  const hiddenSet = new Set(hiddenDataColumns);

  // Build columns with optional select column
  const hasSelectColumn = showSelectColumn ?? enableSelection;
  const fullColumns: ColumnDef<TData>[] = [];
  if (hasSelectColumn) {
    fullColumns.push({
      id: "select",
      size: 40,
      enableSorting: false,
      enableHiding: false,
      header: () => null,
      cell: () => null,
    });
  }
  fullColumns.push(...columns);

  // State
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [globalFilter, setGlobalFilter] = useState("");
  const [sorting, setSorting] = useState<SortingState>([]);
  const [tableSettings, setTableSettings] = useState<TableSettings>({
    enableFullScreen: false,
    enableRowDense: false,
    enableSorting: true,
    enableColumnFilters: true,
  });
  const [columnVisibility, setColumnVisibility] = useLocalStorage<VisibilityState>(
    `${storageKey}-col-vis`,
    initialColumnVisibility,
  );
  const [columnPinning, setColumnPinning] = useLocalStorage<ColumnPinningState>(
    `${storageKey}-col-pin`,
    initialColumnPinning,
  );
  const [autoResetPageIndex, skipAutoResetPageIndex] = useSkipper();

  // Table instance
  const table = useReactTable<TData>({
    data,
    columns: fullColumns,
    initialState: { pagination: { pageSize: initialPageSize } },
    state: {
      globalFilter,
      sorting,
      columnVisibility,
      columnPinning,
      rowSelection,
      tableSettings,
      ...serverSide?.state,
    },
    manualPagination: Boolean(serverSide),
    manualFiltering: Boolean(serverSide),
    manualSorting: Boolean(serverSide),
    enableMultiSort: !serverSide,
    rowCount: serverSide?.rowCount,
    ...(serverSide
      ? { onPaginationChange: serverSide.onPaginationChange, onColumnFiltersChange: serverSide.onColumnFiltersChange }
      : {}),
    meta: {
      deleteRow: onDeleteRow
        ? (row) => {
            skipAutoResetPageIndex();
            onDeleteRow(row);
          }
        : undefined,
      deleteRows: onDeleteRows
        ? (rows) => {
            skipAutoResetPageIndex();
            onDeleteRows(rows);
          }
        : undefined,
      setTableSettings,
      refetchData: onRefetch,
    },
    filterFns,
    enableSorting: tableSettings.enableSorting,
    enableColumnFilters: tableSettings.enableColumnFilters,
    getCoreRowModel: getCoreRowModel(),
    onGlobalFilterChange: serverSide?.onGlobalFilterChange ?? setGlobalFilter,
    getFilteredRowModel: getFilteredRowModel(),
    getFacetedUniqueValues: getFacetedUniqueValues(),
    getFacetedMinMaxValues: getFacetedMinMaxValues(),
    globalFilterFn,
    onSortingChange: serverSide?.onSortingChange ?? setSorting,
    getSortedRowModel: getSortedRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    onColumnVisibilityChange: setColumnVisibility as (
      v: VisibilityState | ((p: VisibilityState) => VisibilityState),
    ) => void,
    onColumnPinningChange: setColumnPinning as (
      v: ColumnPinningState | ((p: ColumnPinningState) => ColumnPinningState),
    ) => void,
    onRowSelectionChange: setRowSelection,
    autoResetPageIndex: serverSide ? false : autoResetPageIndex,
  });

  useEffect(() => {
    table.resetRowSelection();
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  // Derived
  const firstHeaders = table.getHeaderGroups()[0]?.headers ?? [];
  const hasColumnSizes = firstHeaders.some((h) => !hiddenSet.has(h.column.id) && h.column.columnDef.size);
  const tableClassName = cn("w-full text-left", hasColumnSizes && "table-fixed");
  const hasRows = table.getRowModel().rows.length > 0;
  const hasSelection = table.getIsSomeRowsSelected() || table.getIsAllRowsSelected();
  const isDense = tableSettings.enableRowDense;

  const handleRowClick = onRowClick
    ? (e: React.MouseEvent, row: Row<TData>) => {
        const target = e.target as HTMLElement;
        if (target.closest("button, a, input, [role=checkbox], [data-no-row-click]")) return;
        onRowClick(row);
      }
    : undefined;

  // ── Render ──────────────────────────────────────────────────────

  return (
    <div
      className={cn(
        "flex min-h-0 w-full flex-1 flex-col",
        // Fullscreen detaches from the page frame (fixed inset-0), so it must
        // supply its own outer padding. In normal flow the page frame owns the
        // outer margin (px / top / bottom); the component only owns the internal
        // toolbar↔table gap (the pt-3 on the wrapper below).
        tableSettings.enableFullScreen && "bg-background fixed inset-0 z-40 px-4 pt-3 pb-2",
      )}
    >
      {renderToolbar?.(table)}

      <div className="flex min-h-0 flex-1 flex-col pt-3">
        <div className="card flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl">
          {/* Fixed header */}
          <TableUI className={cn(tableClassName, "shrink-0")} data-dense={isDense || undefined}>
            <ColGroup headers={firstHeaders} hiddenSet={hiddenSet} />
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow key={headerGroup.id} className="hover:bg-transparent">
                  {headerGroup.headers.map((header) => {
                    if (hiddenSet.has(header.column.id)) return null;
                    const isPinnedLeft = header.column.getIsPinned() === "left";
                    const isPinnedRight = header.column.getIsPinned() === "right";

                    return (
                      <TableHead
                        key={header.id}
                        className={cn(
                          "bg-muted text-xs font-medium tracking-normal",
                          isPinnedLeft && "sticky left-0 z-30",
                          isPinnedRight && "sticky right-0 z-30",
                        )}
                      >
                        {header.column.id === "select" ? (
                          <Checkbox
                            checked={
                              table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() && "indeterminate")
                            }
                            onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
                            aria-label="Select all"
                          />
                        ) : header.column.getCanSort() ? (
                          <div
                            className="flex cursor-pointer items-center gap-2 select-none"
                            onClick={header.column.getToggleSortingHandler()}
                          >
                            <span>
                              {header.isPlaceholder
                                ? null
                                : flexRender(header.column.columnDef.header, header.getContext())}
                            </span>
                            <TableSortIcon sorted={header.column.getIsSorted()} />
                          </div>
                        ) : header.isPlaceholder ? null : (
                          flexRender(header.column.columnDef.header, header.getContext())
                        )}
                      </TableHead>
                    );
                  })}
                </TableRow>
              ))}
            </TableHeader>
          </TableUI>

          {/* Body: loading / content / empty */}
          {loading ? (
            <div className="flex min-h-0 flex-1 items-center justify-center py-16">
              <Loader2 className="text-muted-foreground size-6 animate-spin" />
            </div>
          ) : (
            <ScrollAreaShadow className="min-h-0 flex-1" shadowSize={32} enableStartShadow={false}>
              <TableUI className={tableClassName} data-dense={isDense || undefined}>
                <ColGroup headers={firstHeaders} hiddenSet={hiddenSet} />
                <TableBody>
                  {hasRows ? (
                    table.getRowModel().rows.map((row) => (
                      <TableRow
                        key={row.id}
                        data-state={row.getIsSelected() ? "selected" : undefined}
                        className={cn("group/row", onRowClick && "cursor-pointer", getRowClassName?.(row))}
                        onClick={handleRowClick ? (e) => handleRowClick(e, row) : undefined}
                      >
                        {row.getVisibleCells().map((cell) => {
                          if (hiddenSet.has(cell.column.id)) return null;
                          const isPinnedLeft = cell.column.getIsPinned() === "left";
                          const isPinnedRight = cell.column.getIsPinned() === "right";
                          const isPinned = isPinnedLeft || isPinnedRight;

                          return (
                            <TableCell
                              key={cell.id}
                              data-dense={isDense || undefined}
                              className={cn(
                                isPinned && PINNED_CELL_CLS,
                                isPinnedLeft && "sticky left-0 z-10",
                                isPinnedRight && "sticky right-0 z-10",
                              )}
                            >
                              {cell.column.id === "select" ? (
                                <Checkbox
                                  checked={row.getIsSelected()}
                                  onCheckedChange={(value) => row.toggleSelected(!!value)}
                                  aria-label="Select row"
                                />
                              ) : (
                                flexRender(cell.column.columnDef.cell, cell.getContext())
                              )}
                            </TableCell>
                          );
                        })}
                      </TableRow>
                    ))
                  ) : (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={fullColumns.length} className="p-0">
                        {renderEmpty ? (
                          renderEmpty()
                        ) : (
                          <Empty className="py-12">
                            <EmptyHeader>
                              <EmptyMedia variant="icon">
                                <FolderOpen />
                              </EmptyMedia>
                              <EmptyTitle className="text-base">No results found</EmptyTitle>
                              <EmptyDescription>Try adjusting your search or filters.</EmptyDescription>
                            </EmptyHeader>
                          </Empty>
                        )}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </TableUI>
            </ScrollAreaShadow>
          )}

          {/* Footer: selected actions OR pagination */}
          {hasSelection ? (
            renderSelectedActions ? (
              renderSelectedActions(table)
            ) : (
              enableSelection && <SelectedRowsActions table={table} />
            )
          ) : (
            <TablePaginationFooter>
              <DataTablePagination table={table} disabled={loading} />
            </TablePaginationFooter>
          )}
        </div>
      </div>
    </div>
  );
}

export type { Table, Row, TableSettings };
