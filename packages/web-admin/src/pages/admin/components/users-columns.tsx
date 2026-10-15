import { useMemo } from "react";
import type { ColumnDef } from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";

import {
  ActionsCell,
  AuthProviderCell,
  CreatedAtCell,
  EmailCell,
  LastLoginCell,
  RolesCell,
  TaskCountCell,
  TierCell,
  UserCell,
  VerificationCell,
} from "./users-cell-renderers";

export function useColumns(): ColumnDef<AdminUserItem>[] {
  const { t } = useTranslation("admin");

  return useMemo(
    () => [
      {
        id: "user",
        accessorKey: "name",
        header: t("users.columnUser"),
        cell: UserCell,
        size: 280,
        minSize: 220,
        enableHiding: false,
      },
      {
        id: "email",
        accessorKey: "email",
        header: t("users.columnEmail"),
        cell: EmailCell,
        size: 220,
        minSize: 160,
      },
      {
        id: "roles",
        enableSorting: false,
        accessorKey: "roles",
        header: t("users.columnRoles"),
        cell: RolesCell,
        size: 110,
        filterFn: (row, _columnId, value: string) => {
          if (!value) return true;
          return row.original.roles.includes(value);
        },
      },
      {
        id: "tier",
        enableSorting: false,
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
        id: "isVerified",
        accessorKey: "isVerified",
        header: t("users.columnVerification"),
        cell: VerificationCell,
        size: 110,
        enableSorting: false,
      },
      {
        id: "authProvider",
        enableSorting: false,
        accessorKey: "authProvider",
        header: t("users.columnAuth"),
        cell: AuthProviderCell,
        size: 90,
      },
      {
        id: "taskCount",
        enableSorting: false,
        accessorKey: "taskCount",
        header: t("users.columnTasks"),
        cell: TaskCountCell,
        size: 80,
      },
      {
        id: "createdAt",
        accessorKey: "createdAt",
        header: t("users.columnCreated"),
        cell: CreatedAtCell,
        size: 120,
      },
      {
        id: "lastLoginAt",
        accessorKey: "lastLoginAt",
        header: t("users.columnLastLogin"),
        cell: LastLoginCell,
        size: 150,
      },
      {
        id: "actions",
        header: t("users.columnActions"),
        cell: ActionsCell,
        size: 90,
        enableSorting: false,
        enableHiding: false,
      },
    ],
    [t],
  );
}
