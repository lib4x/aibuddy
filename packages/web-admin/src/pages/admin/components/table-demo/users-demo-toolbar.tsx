import type { Column, Table } from "@tanstack/react-table";
import { LayoutGrid, LayoutList, Search } from "lucide-react";

import { TableConfig } from "@aibuddy/app/components/table";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@aibuddy/app/components/ui/input-group";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";

import { ROLE_OPTIONS, type DemoUser } from "./users-demo-data";

// ── Tab-style role filter ────────────────────────────────────────

function RoleFilter({ column }: { column: Column<DemoUser> }) {
  const selectedValue = (column.getFilterValue() as string) || "";

  return (
    <SegmentedControl
      value={selectedValue || "all"}
      onChange={(v) => column.setFilterValue(v === "all" ? "" : v)}
      options={[{ value: "all", label: "All" }, ...ROLE_OPTIONS.map((o) => ({ value: o.value, label: o.label }))]}
    />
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
        <SegmentedControl
          value="list"
          onChange={() => {}}
          options={[
            { value: "list", icon: <LayoutList className="size-4" /> },
            { value: "grid", icon: <LayoutGrid className="size-4" /> },
          ]}
        />
      </div>
    </div>
  );
}
