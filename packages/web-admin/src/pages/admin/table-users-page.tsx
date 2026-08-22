import { Download, EllipsisVertical, Plus, Printer } from "lucide-react";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { DataTable } from "@aibuddy/app/components/table";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";

import { useDemoUserColumns } from "./components/table-demo/users-demo-columns";
import { demoUsers } from "./components/table-demo/users-demo-data";
import { UsersDemoToolbar } from "./components/table-demo/users-demo-toolbar";

const fuzzyFilter = (
  row: { original: { name: string; email: string; phone: string } },
  _columnId: string,
  value: string,
) => {
  const s = value.toLowerCase();
  const o = row.original;
  return o.name.toLowerCase().includes(s) || o.email.toLowerCase().includes(s) || o.phone.includes(s);
};

function HeaderActions() {
  return (
    <div className="flex items-center gap-1.5">
      <Button variant="outline" size="sm" className="h-8">
        <Plus className="size-4" />
        New User
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon-sm">
            <EllipsisVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem>
            <Download className="size-4" />
            Export
          </DropdownMenuItem>
          <DropdownMenuItem>
            <Printer className="size-4" />
            Print
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem>Import Users</DropdownMenuItem>
          <DropdownMenuItem>Save Table as View</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function TableUsersPage() {
  const columns = useDemoUserColumns();

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<PageBreadcrumb items={[{ label: "Admin", href: "/admin/users" }, { label: "Table Users Demo" }]} />}
        right={<HeaderActions />}
      />
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-0 pb-2">
        <DataTable
          columns={columns}
          data={demoUsers}
          storageKey="demo-users"
          enableSelection={true}
          showSelectColumn={false}
          globalFilterFn={fuzzyFilter}
          renderToolbar={(table) => <UsersDemoToolbar table={table} />}
        />
      </div>
    </div>
  );
}
