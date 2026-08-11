import { useMemo } from "react";
import { Table } from "@tanstack/react-table";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { formatProviderName } from "@aibuddy/common";

import { FacetedFilter, TableConfig } from "@aibuddy/app/components/table";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@aibuddy/app/components/ui/input-group";

import type { AdminModel } from "./model-types";

export function Toolbar({ table, data }: { table: Table<AdminModel>; data: AdminModel[] }) {
  const { t } = useTranslation("admin");

  const providerOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: { value: string; label: string }[] = [];
    for (const m of data) {
      if (seen.has(m.provider)) continue;
      seen.add(m.provider);
      opts.push({ value: m.provider, label: formatProviderName(m.provider) });
    }
    return opts.sort((a, b) => a.label.localeCompare(b.label));
  }, [data]);

  const tierOptions = [
    { value: "lite", label: t("models.tierLite") },
    { value: "pro", label: t("models.tierPro") },
    { value: "ultra", label: t("models.tierUltra") },
  ];

  const statusOptions = [
    { value: "enabled", label: t("models.statusEnabled") },
    { value: "disabled", label: t("models.statusDisabled") },
  ];

  const isFiltered = table.getState().columnFilters.length > 0;

  return (
    <div className="flex items-center justify-between gap-4 px-4 pt-3">
      <div className="flex items-center gap-2">
        <InputGroup className="h-8 w-auto max-w-56 shrink-0">
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            value={table.getState().globalFilter ?? ""}
            onChange={(e) => table.setGlobalFilter(e.target.value)}
            placeholder={t("models.searchPlaceholder")}
            className="h-8 text-xs"
          />
        </InputGroup>

        {table.getColumn("provider") && (
          <FacetedFilter
            column={table.getColumn("provider")!}
            title={t("models.filterProvider")}
            options={providerOptions}
            icon="mdi:cube-outline"
          />
        )}

        {table.getColumn("minTier") && (
          <FacetedFilter
            column={table.getColumn("minTier")!}
            title={t("models.filterTier")}
            options={tierOptions}
            icon="mdi:diamond-outline"
          />
        )}

        {table.getColumn("enabled") && (
          <FacetedFilter
            column={table.getColumn("enabled")!}
            title={t("models.filterStatus")}
            options={statusOptions}
            icon="mdi:toggle-switch-outline"
          />
        )}

        {isFiltered && (
          <button
            onClick={() => table.resetColumnFilters()}
            className="text-muted-foreground hover:text-foreground text-xs transition-colors"
          >
            {t("models.resetFilters")}
          </button>
        )}
      </div>

      <TableConfig table={table} excludeColumns={["select", "actions"]} />
    </div>
  );
}
