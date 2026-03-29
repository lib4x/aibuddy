import { useEffect, type ReactNode } from "react";
import { Icon } from "@iconify/react";
import type { Column } from "@tanstack/react-table";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ── Types ────────────────────────────────────────────────────────

interface RangeFilterProps<TData, TValue> {
  column: Column<TData, TValue>;
  title: string;
  icon?: string;
  /** Custom button text when range is selected */
  formatRange?: (min?: number, max?: number) => ReactNode;
}

// ── Component ────────────────────────────────────────────────────

export function RangeFilter<TData, TValue>({ column, title, icon, formatRange }: RangeFilterProps<TData, TValue>) {
  const filterValue = column.getFilterValue() as [number, number] | undefined;
  const [facetMin, facetMax] = (column.getFacetedMinMaxValues() as [number, number]) ?? [0, 100];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 border-dashed">
          {icon && <Icon icon={icon} className="size-4" />}
          {title}
          {filterValue && (
            <>
              <div className="bg-border mx-1 h-4 w-px" />
              <span className="text-xs">
                {formatRange
                  ? formatRange(filterValue[0], filterValue[1])
                  : `${filterValue[0] ?? "–"} – ${filterValue[1] ?? "–"}`}
              </span>
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 space-y-3 p-3" align="start">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">{title}</p>
          {filterValue && (
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={() => column.setFilterValue(undefined)}>
              Clear
            </Button>
          )}
        </div>

        <div className="flex gap-3">
          <div className="flex-1 space-y-1.5">
            <Label className="text-xs">Min</Label>
            <Input
              type="number"
              placeholder={String(facetMin)}
              value={filterValue?.[0] ?? ""}
              onChange={(e) =>
                column.setFilterValue((old: [number, number] | undefined) => [
                  e.target.value ? Number(e.target.value) : undefined,
                  old?.[1],
                ])
              }
              className="h-8"
            />
          </div>
          <div className="flex-1 space-y-1.5">
            <Label className="text-xs">Max</Label>
            <Input
              type="number"
              placeholder={String(facetMax)}
              value={filterValue?.[1] ?? ""}
              onChange={(e) =>
                column.setFilterValue((old: [number, number] | undefined) => [
                  old?.[0],
                  e.target.value ? Number(e.target.value) : undefined,
                ])
              }
              className="h-8"
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
