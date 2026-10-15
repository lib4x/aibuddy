import type { Table } from "@tanstack/react-table";

import { Pagination } from "@/components/pagination";

interface DataTablePaginationProps<TData> {
  table: Table<TData>;
  pageSizeOptions?: readonly number[];
  disabled?: boolean;
}
export function DataTablePagination<TData>({ table, pageSizeOptions, disabled }: DataTablePaginationProps<TData>) {
  const { pageIndex, pageSize } = table.getState().pagination;
  return (
    <Pagination
      page={pageIndex + 1}
      pageSize={pageSize}
      total={table.getRowCount()}
      pageSizeOptions={pageSizeOptions}
      disabled={disabled}
      onPageChange={(page) => table.setPageIndex(page - 1)}
      onPageSizeChange={(size) => table.setPagination({ pageIndex: 0, pageSize: size })}
    />
  );
}
