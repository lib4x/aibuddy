import { useState } from "react";
import type { Column } from "@tanstack/react-table";
import { CalendarDays } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ── Types ────────────────────────────────────────────────────────

interface DateRangeFilterProps<TData, TValue> {
  column: Column<TData, TValue>;
  title: string;
}

// ── Component ────────────────────────────────────────────────────

export function DateRangeFilter<TData, TValue>({ column, title }: DateRangeFilterProps<TData, TValue>) {
  const filterValue = column.getFilterValue() as [number, number] | undefined;

  const [from, setFrom] = useState(() => (filterValue?.[0] ? new Date(filterValue[0]).toISOString().slice(0, 10) : ""));
  const [to, setTo] = useState(() => (filterValue?.[1] ? new Date(filterValue[1]).toISOString().slice(0, 10) : ""));

  const apply = (newFrom: string, newTo: string) => {
    const fromTs = newFrom ? new Date(newFrom).getTime() : undefined;
    const toTs = newTo ? new Date(newTo).getTime() : undefined;
    if (fromTs || toTs) {
      column.setFilterValue([fromTs ?? 0, toTs ?? Infinity]);
    } else {
      column.setFilterValue(undefined);
    }
  };

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 border-dashed">
          <CalendarDays className="size-4" />
          {title}
          {filterValue && (
            <span className="bg-secondary text-secondary-foreground ml-1 rounded px-1 text-xs">Active</span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto space-y-3 p-3" align="start">
        <p className="text-sm font-medium">{title}</p>
        <div className="flex items-center gap-2">
          <label className="text-muted-foreground text-xs">From</label>
          <input
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
              apply(e.target.value, to);
            }}
            className="border-input bg-background h-8 rounded-md border px-2 text-sm"
          />
        </div>
        <div className="flex items-center gap-2">
          <label className="text-muted-foreground min-w-[2rem] text-xs">To</label>
          <input
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              apply(from, e.target.value);
            }}
            className="border-input bg-background h-8 rounded-md border px-2 text-sm"
          />
        </div>
        {filterValue && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => {
              setFrom("");
              setTo("");
              column.setFilterValue(undefined);
            }}
          >
            Clear
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
