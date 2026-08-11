import type { Table } from "@tanstack/react-table";
import { Filter, Search } from "lucide-react";

import { FacetedFilter, RangeFilter, TableConfig } from "@aibuddy/app/components/table";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@aibuddy/app/components/ui/input-group";

import { LEVEL_OPTIONS, STATUS_OPTIONS, type DemoCourse } from "./courses-demo-data";

export function CoursesDemoToolbar({ table }: { table: Table<DemoCourse> }) {
  const filterCount = table.getState().columnFilters.length;

  return (
    <div className="flex items-center justify-between gap-4 px-4 pt-3">
      {/* Left: Search + Filters */}
      <div className="flex items-center gap-2">
        <InputGroup className="h-8 w-auto max-w-56">
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            value={table.getState().globalFilter ?? ""}
            onChange={(e) => table.setGlobalFilter(e.target.value)}
            placeholder="Search Course, Category..."
            className="h-8 text-xs"
          />
        </InputGroup>

        {table.getColumn("level") && (
          <FacetedFilter column={table.getColumn("level")!} title="Level" options={LEVEL_OPTIONS} icon="mdi:signal" />
        )}

        {table.getColumn("status") && (
          <FacetedFilter
            column={table.getColumn("status")!}
            title="Status"
            options={STATUS_OPTIONS}
            icon="mdi:circle-outline"
          />
        )}

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="sm" className="h-8 border-dashed">
              <Filter className="size-4" />
              Filter
              {filterCount > 0 && (
                <>
                  <div className="bg-border mx-0.5 h-4 w-px" />
                  <Badge variant="secondary">{filterCount}</Badge>
                </>
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-40">
            {filterCount > 0 && (
              <>
                <DropdownMenuItem onClick={() => table.resetColumnFilters()}>Clear all filters</DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            <DropdownMenuItem disabled className="text-muted-foreground text-xs uppercase">
              More filters
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <div className="p-0">
                {table.getColumn("price") && (
                  <RangeFilter
                    column={table.getColumn("price")!}
                    title="Price"
                    icon="mdi:currency-usd"
                    formatRange={(min, max) => `$${min ?? "–"} – $${max ?? "–"}`}
                  />
                )}
              </div>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Right: View config */}
      <TableConfig table={table} excludeColumns={["select", "actions"]} />
    </div>
  );
}
