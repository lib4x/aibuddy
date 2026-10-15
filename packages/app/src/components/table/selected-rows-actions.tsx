import { useState, type ReactNode } from "react";
import type { Table } from "@tanstack/react-table";
import { Loader2, Trash2, Undo2 } from "lucide-react";

import { Button } from "@/components/ui/button";

// ── Types ────────────────────────────────────────────────────────

interface SelectedRowsActionsProps<TData> {
  table: Table<TData>;
  /** Custom action buttons rendered after Delete / Cancel. Receives selected rows. */
  actions?: (table: Table<TData>) => ReactNode;
  /** Hide the default Delete button */
  hideDelete?: boolean;
}

// ── Component ────────────────────────────────────────────────────

export function SelectedRowsActions<TData>({ table, actions, hideDelete = false }: SelectedRowsActionsProps<TData>) {
  const [deleting, setDeleting] = useState(false);
  const selectedRows = table.getSelectedRowModel().rows;

  if (!table.getIsSomeRowsSelected() && !table.getIsAllRowsSelected()) {
    return null;
  }

  const handleDelete = () => {
    const deleteFn = table.options.meta?.deleteRows;
    if (!deleteFn || selectedRows.length === 0) return;

    setDeleting(true);
    setTimeout(() => {
      deleteFn(selectedRows);
      setDeleting(false);
    }, 500);
  };

  return (
    <div className="bg-foreground text-background z-30 flex min-h-12 shrink-0 items-center justify-between border-t px-4 py-2">
      <p className="text-sm font-medium">
        {selectedRows.length} Selected
        <span className="opacity-60 max-sm:hidden"> from {table.getCoreRowModel().rows.length}</span>
      </p>

      <div className="flex items-center gap-1.5">
        {!hideDelete && table.options.meta?.deleteRows && (
          <Button
            variant="destructive"
            size="sm"
            className="h-7 gap-1.5 text-xs"
            disabled={deleting || selectedRows.length === 0}
            onClick={handleDelete}
          >
            {deleting ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
            <span className="max-sm:hidden">Delete</span>
          </Button>
        )}

        {actions?.(table)}

        <Button variant="secondary" size="sm" className="h-7 gap-1.5 text-xs" onClick={() => table.resetRowSelection()}>
          <Undo2 className="size-3.5" />
          <span className="max-sm:hidden">Cancel</span>
        </Button>
      </div>
    </div>
  );
}
