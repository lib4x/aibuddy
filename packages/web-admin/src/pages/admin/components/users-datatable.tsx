import { useEffect, useState } from "react";
import {
  functionalUpdate,
  type ColumnFiltersState,
  type PaginationState,
  type SortingState,
} from "@tanstack/react-table";
import { useTranslation } from "react-i18next";

import type { AdminUsersQuery } from "@aibuddy/common";
import { DEFAULT_PAGE_SIZE } from "@aibuddy/app/components/pagination";
import { DataTable } from "@aibuddy/app/components/table";
import { useRouter } from "@aibuddy/app/context/router-context";
import type { AdminUserItem } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminUsers } from "@aibuddy/web-admin/hooks/use-admin";

import { useColumns } from "./users-columns";
import { Toolbar } from "./users-toolbar";

const EMPTY_USERS: AdminUserItem[] = [];
const SORT_FIELDS: Record<string, AdminUsersQuery["sortBy"]> = {
  user: "name",
  email: "email",
  createdAt: "createdAt",
  lastLoginAt: "lastLoginAt",
};

export function UsersDatatable() {
  const { t } = useTranslation("admin");
  const { navigate } = useRouter();
  const columns = useColumns();
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: DEFAULT_PAGE_SIZE });
  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = useState("");
  const role = columnFilters.find((filter) => filter.id === "roles")?.value;
  const sort = sorting[0];
  const { data, isFetching, isPlaceholderData, error, refetch } = useAdminUsers({
    page: pagination.pageIndex + 1,
    pageSize: pagination.pageSize,
    search: globalFilter.trim() || undefined,
    role: typeof role === "string" && role ? role : undefined,
    sortBy: sort ? (SORT_FIELDS[sort.id] ?? "createdAt") : "createdAt",
    sortOrder: sort ? (sort.desc ? "desc" : "asc") : "desc",
  });

  // Concurrent changes can remove the last page.
  useEffect(() => {
    if (!data || isPlaceholderData) return;
    const lastPageIndex = Math.max(0, Math.ceil(data.total / pagination.pageSize) - 1);
    if (pagination.pageIndex > lastPageIndex) {
      setPagination((prev) => ({ ...prev, pageIndex: lastPageIndex }));
    }
  }, [data, isPlaceholderData, pagination.pageIndex, pagination.pageSize]);

  const resetPage = () => setPagination((prev) => ({ ...prev, pageIndex: 0 }));
  return (
    <DataTable<AdminUserItem>
      columns={columns}
      data={error ? EMPTY_USERS : (data?.items ?? EMPTY_USERS)}
      loading={isFetching && !data}
      storageKey="admin-users-2"
      initialColumnVisibility={{ email: false, authProvider: false, createdAt: false }}
      serverSide={{
        state: { pagination, sorting, columnFilters, globalFilter },
        rowCount: data?.total ?? 0,
        onPaginationChange: setPagination,
        onSortingChange: (updater) => {
          setSorting(updater);
          resetPage();
        },
        onColumnFiltersChange: (updater) => {
          setColumnFilters(updater);
          resetPage();
        },
        onGlobalFilterChange: (updater) => {
          setGlobalFilter((previous) => String(functionalUpdate(updater, previous)));
          resetPage();
        },
      }}
      renderEmpty={
        error
          ? () => (
              <div className="flex flex-col items-center justify-center gap-2 py-12">
                <p className="text-destructive text-sm">{error.message}</p>
                <button onClick={() => void refetch()} className="text-primary text-sm underline">
                  {t("users.retry")}
                </button>
              </div>
            )
          : undefined
      }
      renderToolbar={(table) => <Toolbar table={table} fetching={isFetching} />}
      onRefetch={() => void refetch()}
      onRowClick={(row) => navigate("/admin/users/" + row.original.id)}
    />
  );
}
