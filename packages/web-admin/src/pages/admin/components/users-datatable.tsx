import { Icon } from "@iconify/react";
import { useTranslation } from "react-i18next";

import { DataTable } from "@aibuddy/app/components/table";
import { useRouter } from "@aibuddy/app/context/router-context";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminUsers } from "@aibuddy/web-admin/hooks/use-admin";

import { useColumns } from "./users-columns";
import { Toolbar } from "./users-toolbar";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fuzzyFilter = (row: any, _columnId: string, value: string) => {
  const search = value.toLowerCase();
  const original = row.original as AdminUserItem;
  return (
    original.email.toLowerCase().includes(search) ||
    (original.name?.toLowerCase().includes(search) ?? false) ||
    (original.username?.toLowerCase().includes(search) ?? false)
  );
};

export function UsersDatatable() {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const columns = useColumns();
  const { data, isLoading, error, refetch } = useAdminUsers({ pageSize: 100 });

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Icon icon="mdi:refresh-circle" className="text-muted-foreground size-8 animate-spin" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2">
        <p className="text-destructive text-sm">{error.message}</p>
        <button onClick={() => void refetch()} className="text-primary text-sm underline">
          {t("users.retry")}
        </button>
      </div>
    );
  }

  const users = data?.items ?? [];

  return (
    <DataTable<AdminUserItem>
      columns={columns}
      data={users}
      storageKey="admin-users-1"
      enableSelection={true}
      showSelectColumn={false}
      globalFilterFn={fuzzyFilter}
      renderToolbar={(table) => <Toolbar table={table} />}
      onRefetch={() => void refetch()}
      onRowClick={(row) => navigate(`/admin/users/${row.original.id}`)}
    />
  );
}
