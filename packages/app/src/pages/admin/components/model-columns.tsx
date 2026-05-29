import { useMemo } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import { ContextCell, EnabledCell, NameCell, PriceCell, ProviderCell, TierCell } from "./model-cell-renderers";
import { RowActions } from "./model-row-actions";
import type { AdminModel } from "./model-types";

export function useColumns(): ColumnDef<AdminModel>[] {
  const { t } = useTranslation("admin");

  return useMemo(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: t("models.columnName"),
        cell: NameCell,
        size: 280,
        minSize: 220,
      },
      {
        id: "provider",
        accessorKey: "provider",
        header: t("models.columnProvider"),
        cell: ProviderCell,
        size: 140,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return value.includes(row.original.provider);
        },
      },
      {
        id: "minTier",
        accessorKey: "minTier",
        header: t("models.columnTier"),
        cell: TierCell,
        size: 100,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return value.includes(row.original.minTier);
        },
      },
      {
        id: "contextWindow",
        accessorKey: "contextWindow",
        header: t("models.columnContext"),
        cell: ContextCell,
        size: 110,
      },
      {
        id: "price",
        accessorFn: (row) => row.inputPrice,
        header: t("models.columnPrice"),
        cell: PriceCell,
        size: 160,
      },
      {
        id: "enabled",
        accessorKey: "enabled",
        header: t("models.columnStatus"),
        cell: EnabledCell,
        size: 140,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          const status = row.original.enabled ? "enabled" : "disabled";
          return value.includes(status);
        },
      },
      {
        id: "actions",
        header: "",
        cell: RowActions,
        size: 80,
        enableSorting: false,
        enableHiding: false,
      },
    ],
    [t],
  );
}
