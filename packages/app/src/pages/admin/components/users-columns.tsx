import { useMemo } from "react";
import { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import type { AdminUserItem } from "@/contracts/admin.contract";

import { CreatedAtCell, LastLoginCell, RolesCell, StatusCell, TierCell, UserCell } from "./users-cell-renderers";
import { RowActions } from "./users-row-actions";

export function useColumns(): ColumnDef<AdminUserItem>[] {
  const { t } = useTranslation("admin");

  return useMemo(
    () => [
      {
        id: "user",
        accessorKey: "email",
        header: t("users.columnUser"),
        cell: UserCell,
        size: 260,
        minSize: 200,
      },
      {
        id: "roles",
        accessorKey: "roles",
        header: t("users.columnRoles"),
        cell: RolesCell,
        size: 100,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return row.original.roles.some((r) => value.includes(r));
        },
      },
      {
        id: "tier",
        accessorKey: "tier",
        header: t("users.columnTier"),
        cell: TierCell,
        size: 90,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return value.includes(row.original.tier);
        },
      },
      {
        id: "status",
        accessorKey: "isVerified",
        header: t("users.columnStatus"),
        cell: StatusCell,
        size: 100,
      },
      {
        id: "createdAt",
        accessorKey: "createdAt",
        header: t("users.columnCreated"),
        cell: CreatedAtCell,
        size: 160,
      },
      {
        id: "lastLoginAt",
        accessorKey: "lastLoginAt",
        header: t("users.columnLastLogin"),
        cell: LastLoginCell,
        size: 160,
      },
      {
        id: "actions",
        header: "",
        cell: RowActions,
        size: 60,
        enableSorting: false,
        enableHiding: false,
      },
    ],
    [t],
  );
}
