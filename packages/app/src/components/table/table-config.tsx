import type { Table } from "@tanstack/react-table";
import { Columns3, Pin, PinOff } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";

// ── Types ────────────────────────────────────────────────────────

export interface TableSettings {
  enableFullScreen?: boolean;
  enableRowDense?: boolean;
  enableSorting?: boolean;
  enableColumnFilters?: boolean;
}

interface TableConfigProps<TData> {
  table: Table<TData>;
  /** Column IDs to exclude from the visibility config */
  excludeColumns?: string[];
}

// ── Component ────────────────────────────────────────────────────

export function TableConfig<TData>({ table, excludeColumns = ["select", "actions"] }: TableConfigProps<TData>) {
  const settings = table.getState().tableSettings as TableSettings | undefined;
  const setSettings = table.options.meta?.setTableSettings as
    | React.Dispatch<React.SetStateAction<TableSettings>>
    | undefined;

  const excludeSet = new Set(excludeColumns);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8">
          <Columns3 className="size-4" />
          View
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-64 p-0" align="end">
        {/* Settings toggles */}
        {settings && setSettings && (
          <div className="space-y-3 border-b px-3 py-3">
            <p className="text-muted-foreground text-xs font-medium uppercase">Settings</p>
            {settings.enableFullScreen !== undefined && (
              <SettingToggle
                label="Full Screen"
                checked={!!settings.enableFullScreen}
                onCheckedChange={(checked) => setSettings((prev) => ({ ...prev, enableFullScreen: !!checked }))}
              />
            )}
            {settings.enableRowDense !== undefined && (
              <SettingToggle
                label="Dense Rows"
                checked={!!settings.enableRowDense}
                onCheckedChange={(checked) => setSettings((prev) => ({ ...prev, enableRowDense: !!checked }))}
              />
            )}
            {settings.enableSorting !== undefined && (
              <SettingToggle
                label="Enable Sorting"
                checked={settings.enableSorting ?? true}
                onCheckedChange={(checked) => {
                  setSettings((prev) => ({ ...prev, enableSorting: !!checked }));
                  if (!checked) table.resetSorting();
                }}
              />
            )}
            {settings.enableColumnFilters !== undefined && (
              <SettingToggle
                label="Enable Filters"
                checked={settings.enableColumnFilters ?? true}
                onCheckedChange={(checked) => {
                  setSettings((prev) => ({ ...prev, enableColumnFilters: !!checked }));
                  if (!checked) table.resetColumnFilters();
                }}
              />
            )}
          </div>
        )}

        {/* Column visibility */}
        <div className="space-y-2 px-3 py-3">
          <p className="text-muted-foreground text-xs font-medium uppercase">Columns</p>
          <div className="max-h-[50vh] space-y-2 overflow-y-auto">
            {table
              .getAllLeafColumns()
              .filter((column) => !excludeSet.has(column.id))
              .map((column) => (
                <div key={column.id} className="flex items-center justify-between">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={column.getIsVisible()}
                      onCheckedChange={(value) => column.toggleVisibility(!!value)}
                    />
                    <span className="capitalize">
                      {(column.columnDef as { label?: string }).label || column.id.replace(/_/g, " ")}
                    </span>
                  </label>

                  {/* Pin controls */}
                  {column.getCanPin() && (
                    <div className="flex">
                      {column.getIsPinned() ? (
                        <Button variant="ghost" size="icon-sm" onClick={() => column.pin(false)} title="Unpin">
                          <PinOff className="size-3.5" />
                        </Button>
                      ) : (
                        <>
                          <Button variant="ghost" size="icon-sm" onClick={() => column.pin("left")} title="Pin Left">
                            <Pin className="size-3.5 rotate-[-45deg]" />
                          </Button>
                          <Button variant="ghost" size="icon-sm" onClick={() => column.pin("right")} title="Pin Right">
                            <Pin className="size-3.5 rotate-[45deg]" />
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              ))}
          </div>
        </div>

        {/* Reset button */}
        <Button
          variant="ghost"
          className="h-9 w-full rounded-t-none border-t text-xs"
          onClick={() => table.resetColumnVisibility()}
        >
          Show All Columns
        </Button>
      </PopoverContent>
    </Popover>
  );
}

function SettingToggle({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between text-sm">
      {label}
      <Switch size="sm" checked={checked} onCheckedChange={onCheckedChange} />
    </label>
  );
}
