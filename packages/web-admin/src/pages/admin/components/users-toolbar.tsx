import type { Column, Table } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import { TableConfig } from "@aibuddy/app/components/table";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { FilterBar, FilterBarSearch } from "@aibuddy/web-admin/components/filter-bar";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";

function RoleFilter({ column }: { column: Column<AdminUserItem> }) {
  const { t } = useTranslation("admin");
  const selectedValue = (column.getFilterValue() as string) || "";

  return (
    <SegmentedControl
      value={selectedValue || "all"}
      onChange={(v) => column.setFilterValue(v === "all" ? "" : v)}
      options={[
        { value: "all", label: t("users.roleAll") },
        { value: "admin", label: t("users.roleAdmin") },
        { value: "user", label: t("users.roleUser") },
      ]}
    />
  );
}

export function Toolbar({ table }: { table: Table<AdminUserItem> }) {
  const { t } = useTranslation("admin");

  return (
    // px-0: the page frame already provides the horizontal padding around the DataTable.
    <FilterBar className="px-0">
      {/* Left: Role tab filter */}
      {table.getColumn("roles") && <RoleFilter column={table.getColumn("roles")!} />}

      {/* Right: Search + View config */}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        <FilterBarSearch
          value={(table.getState().globalFilter as string) ?? ""}
          onChange={(v) => table.setGlobalFilter(v)}
          placeholder={t("users.searchPlaceholder")}
        />
        <TableConfig table={table} excludeColumns={["select", "actions"]} />
      </div>
    </FilterBar>
  );
}
