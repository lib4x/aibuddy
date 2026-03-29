import type { Column, Table } from "@tanstack/react-table";
import { LayoutGrid, LayoutList, Search } from "lucide-react";

import { cn } from "@/lib/utils";
import { TableConfig } from "@/components/table";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";

import { ROLE_OPTIONS, type DemoUser } from "./users-demo-data";

// ── Tab-style role filter ────────────────────────────────────────

function RoleFilter({ column }: { column: Column<DemoUser> }) {
  const selectedValue = (column.getFilterValue() as string) || "";

  return (
    <div className="bg-muted flex rounded-md p-1 text-xs">
      <button
        type="button"
        onClick={() => column.setFilterValue("")}
        className={cn(
          "shrink-0 rounded-sm px-2.5 py-1 font-medium whitespace-nowrap transition-colors",
          selectedValue === ""
            ? "bg-background text-foreground shadow-sm"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        All
      </button>
      {ROLE_OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => column.setFilterValue(option.value)}
          className={cn(
            "shrink-0 rounded-sm px-2.5 py-1 font-medium whitespace-nowrap transition-colors",
            selectedValue === option.value
              ? "bg-background text-foreground shadow-sm"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// ── Toolbar ──────────────────────────────────────────────────────

export function UsersDemoToolbar({ table }: { table: Table<DemoUser> }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 pt-3">
      {/* Left: Role tabs */}
      {table.getColumn("role") && <RoleFilter column={table.getColumn("role")!} />}

      {/* Right: Search + View + View toggle */}
      <div className="flex shrink-0 items-center gap-2">
        <InputGroup className="h-8 w-auto max-w-56">
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            value={table.getState().globalFilter ?? ""}
            onChange={(e) => table.setGlobalFilter(e.target.value)}
            placeholder="Search..."
            className="h-8 text-xs"
          />
        </InputGroup>

        <TableConfig table={table} excludeColumns={["select", "actions"]} />

        {/* View type toggle */}
        <div className="bg-muted flex rounded-md p-1">
          <button type="button" className="bg-background text-foreground rounded-sm p-1.5 shadow-sm" title="List View">
            <LayoutList className="size-4" />
          </button>
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground rounded-sm p-1.5 transition-colors"
            title="Grid View"
          >
            <LayoutGrid className="size-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
