import { Table } from "@tanstack/react-table";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { FacetedFilter, TableConfig } from "@/components/table";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import type { AdminUserItem } from "@/contracts/admin.contract";

// ── Toolbar ──────────────────────────────────────────────────────

export function Toolbar({ table }: { table: Table<AdminUserItem> }) {
  const { t } = useTranslation("admin");

  const roleFilterOptions = [
    { value: "admin", label: t("users.roleAdmin") },
    { value: "user", label: t("users.roleUser") },
  ];

  const tierFilterOptions = [
    { value: "lite", label: t("users.tierLite") },
    { value: "pro", label: t("users.tierPro") },
    { value: "ultra", label: t("users.tierUltra") },
  ];

  const isFiltered = table.getState().columnFilters.length > 0;

  return (
    <div className="flex items-center justify-between gap-4 px-4 pt-3">
      {/* Left: Search + Filters */}
      <div className="flex items-center gap-2">
        <InputGroup className="h-8 w-auto max-w-56 shrink-0">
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

        {table.getColumn("roles") && (
          <FacetedFilter
            column={table.getColumn("roles")!}
            title={t("users.filterRole")}
            options={roleFilterOptions}
            icon="mdi:shield-account-outline"
          />
        )}

        {table.getColumn("tier") && (
          <FacetedFilter
            column={table.getColumn("tier")!}
            title={t("users.filterTier")}
            options={tierFilterOptions}
            icon="mdi:diamond-outline"
          />
        )}

        {isFiltered && (
          <button
            onClick={() => table.resetColumnFilters()}
            className="text-muted-foreground hover:text-foreground text-xs transition-colors"
          >
            {t("users.resetFilters")}
          </button>
        )}
      </div>

      {/* Right: View config */}
      <TableConfig table={table} excludeColumns={["select", "actions"]} />
    </div>
  );
}
