import type { Column, Table } from "@tanstack/react-table";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { TableConfig } from "@aibuddy/app/components/table";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@aibuddy/app/components/ui/input-group";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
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
    <div className="flex items-center justify-between gap-4 px-4 pt-3">
      {/* Left: Role tab filter */}
      {table.getColumn("roles") && <RoleFilter column={table.getColumn("roles")!} />}

      {/* Right: Search + View config */}
      <div className="flex shrink-0 items-center gap-2">
        <InputGroup className="h-8 w-auto max-w-56">
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            value={table.getState().globalFilter ?? ""}
            onChange={(e) => table.setGlobalFilter(e.target.value)}
            placeholder={t("users.searchPlaceholder")}
            className="h-8 text-xs"
          />
        </InputGroup>

        <TableConfig table={table} excludeColumns={["select", "actions"]} />
      </div>
    </div>
  );
}
