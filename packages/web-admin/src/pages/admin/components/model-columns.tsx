import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import {
  CachePriceCell,
  ContextCell,
  EnabledCell,
  InputPriceCell,
  NameCell,
  OutputPriceCell,
  ProviderCell,
} from "./model-cell-renderers";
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
        size: 320,
        minSize: 240,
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
        id: "inputPrice",
        accessorKey: "inputPrice",
        header: t("models.columnInput"),
        cell: InputPriceCell,
        size: 96,
      },
      {
        id: "outputPrice",
        accessorKey: "outputPrice",
        header: t("models.columnOutput"),
        cell: OutputPriceCell,
        size: 96,
      },
      {
        id: "cachePrice",
        accessorFn: (row) => row.cacheWritePrice,
        header: t("models.columnCache"),
        cell: CachePriceCell,
        size: 128,
      },
      {
        id: "contextWindow",
        accessorKey: "contextWindow",
        header: t("models.columnContext"),
        cell: ContextCell,
        size: 110,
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
