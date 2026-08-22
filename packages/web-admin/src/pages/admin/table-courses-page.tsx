import { useState } from "react";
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

import { useDemoCourseColumns } from "./components/table-demo/courses-demo-columns";
import { demoCourses, type DemoCourse } from "./components/table-demo/courses-demo-data";
import { CoursesDemoToolbar } from "./components/table-demo/courses-demo-toolbar";

const fuzzyFilter = (row: { original: DemoCourse }, _columnId: string, value: string) => {
  const s = value.toLowerCase();
  const o = row.original;
  return o.name.toLowerCase().includes(s) || o.category.toLowerCase().includes(s);
};

function HeaderActions() {
  return (
    <div className="flex items-center gap-1.5">
      <Button variant="outline" size="sm" className="h-8">
        <Plus className="size-4" />
        New Course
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
          <DropdownMenuItem>Import Courses</DropdownMenuItem>
          <DropdownMenuItem>Save Table as View</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function TableCoursesPage() {
  const columns = useDemoCourseColumns();
  const [data] = useState(demoCourses);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<PageBreadcrumb items={[{ label: "Admin", href: "/admin/users" }, { label: "Table Courses Demo" }]} />}
        right={<HeaderActions />}
      />
      <div className="flex min-h-0 flex-1 flex-col px-4 pt-0 pb-2">
        <DataTable
          columns={columns}
          data={data}
          storageKey="demo-courses"
          enableSelection={true}
          globalFilterFn={fuzzyFilter}
          renderToolbar={(table) => <CoursesDemoToolbar table={table} />}
        />
      </div>
    </div>
  );
}
