import { useState } from "react";
import type { Column, Table } from "@tanstack/react-table";
import { Loader2, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { TableConfig } from "@aibuddy/app/components/table";
import { Button } from "@aibuddy/app/components/ui/button";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { useIsAdmin } from "@aibuddy/app/hooks/use-auth";
import { FilterBar, FilterBarSearch } from "@aibuddy/web-admin/components/filter-bar";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";

import { CreateUserDialog } from "./create-user-dialog";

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

export function Toolbar({ table, fetching }: { table: Table<AdminUserItem>; fetching: boolean }) {
  const { t } = useTranslation("admin");
  const canCreate = useIsAdmin();
  const [createOpen, setCreateOpen] = useState(false);
  const roleColumn = table.getColumn("roles");
  const filtered = Boolean(table.getState().globalFilter || roleColumn?.getFilterValue());
  return (
    <>
      <FilterBar className="gap-y-3 px-0">
        {roleColumn && <RoleFilter column={roleColumn} />}
        <span className="text-muted-foreground flex min-h-4 items-center gap-1.5 text-xs" role="status">
          {fetching && (
            <>
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              {t("users.updating")}
            </>
          )}
        </span>
        <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          <FilterBarSearch
            value={(table.getState().globalFilter as string) ?? ""}
            onChange={(v) => table.setGlobalFilter(v)}
            placeholder={t("users.identitySearch")}
            className="max-w-none min-w-0 flex-1 sm:w-64 sm:flex-none"
          />
          {filtered && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                table.setGlobalFilter("");
                table.resetColumnFilters();
              }}
            >
              {t("users.resetFilters")}
            </Button>
          )}
          <TableConfig table={table} excludeColumns={["select", "actions", "user"]} />
          {canCreate && (
            <Button size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              {t("users.create.title")}
            </Button>
          )}
        </div>
      </FilterBar>
      {createOpen && <CreateUserDialog onClose={() => setCreateOpen(false)} />}
    </>
  );
}
