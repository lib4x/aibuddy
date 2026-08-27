import { useMemo } from "react";
import type { ColumnDef, Row } from "@tanstack/react-table";
import { Clock, DollarSign, EllipsisVertical, SquarePen, Star, Trash2, Users } from "lucide-react";

import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@aibuddy/app/components/ui/dropdown-menu";
import { cn } from "@aibuddy/app/lib/utils";

import { LEVEL_OPTIONS, STATUS_COLORS, STATUS_OPTIONS, type DemoCourse } from "./courses-demo-data";

// ── Helpers ──────────────────────────────────────────────────────

function msToTime(ms: number): string {
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  if (h === 0) return `${m}m`;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatNumber(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

// ── Cell renderers ───────────────────────────────────────────────

function CourseNameCell({ row }: { row: Row<DemoCourse> }) {
  const { name, duration, lesson_count } = row.original;
  return (
    <div className="min-w-0">
      <p className="truncate font-medium">{name}</p>
      <div className="text-muted-foreground mt-1 flex items-center gap-2 text-xs">
        <span className="flex items-center gap-1">
          <Clock className="size-3.5" />
          {msToTime(duration)}
        </span>
        <span className="bg-border h-3 w-px" />
        <span>{lesson_count} Lessons</span>
      </div>
    </div>
  );
}

function LevelCell({ row }: { row: Row<DemoCourse> }) {
  const option = LEVEL_OPTIONS.find((o) => o.value === row.original.level);
  if (!option) return null;

  return (
    <div className="flex items-center gap-2">
      <div className="flex items-end gap-0.5">
        {Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            style={{ height: `${(i + 1) * 3 + 4}px` }}
            className={cn("w-1 rounded-sm", i < option.index ? "bg-primary" : "bg-muted")}
          />
        ))}
      </div>
      <span className="text-sm">{option.label}</span>
    </div>
  );
}

function RatingCell({ row }: { row: Row<DemoCourse> }) {
  return (
    <div className="flex items-center gap-1">
      <Star className="size-3.5 fill-yellow-400 text-yellow-400" />
      <span>{row.original.rating}</span>
    </div>
  );
}

function PriceCell({ row }: { row: Row<DemoCourse> }) {
  return <span>${row.original.price}</span>;
}

function EarningCell({ row }: { row: Row<DemoCourse> }) {
  return (
    <div className="flex items-center gap-3 text-sm">
      <span className="text-muted-foreground flex items-center gap-0.5">
        <DollarSign className="size-3.5" />
        {formatNumber(row.original.earning)}
      </span>
      <span className="text-muted-foreground flex items-center gap-1">
        <Users className="size-3.5" />
        {formatNumber(row.original.students)}
      </span>
    </div>
  );
}

function StatusCell({ row }: { row: Row<DemoCourse> }) {
  const status = row.original.status;
  const option = STATUS_OPTIONS.find((o) => o.value === status);
  return (
    <Badge variant="secondary" className={cn("rounded-full", STATUS_COLORS[status] || "")}>
      {option?.label ?? status}
    </Badge>
  );
}

function RowActions() {
  return (
    <div className="flex justify-center">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm">
            <EllipsisVertical className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem>
            <SquarePen className="size-4" />
            Edit
          </DropdownMenuItem>
          <DropdownMenuItem className="text-destructive">
            <Trash2 className="size-4" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

// ── Column definitions ───────────────────────────────────────────

export function useDemoCourseColumns(): ColumnDef<DemoCourse>[] {
  return useMemo(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: "Course",
        cell: CourseNameCell,
        size: 280,
        minSize: 200,
      },
      {
        id: "category",
        accessorKey: "category",
        header: "Category",
        size: 120,
        cell: ({ row }) => <span className="capitalize">{row.original.category}</span>,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return value.includes(row.original.category);
        },
      },
      {
        id: "level",
        accessorKey: "level",
        header: "Level",
        cell: LevelCell,
        size: 140,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return value.includes(row.original.level);
        },
      },
      {
        id: "rating",
        accessorKey: "rating",
        header: "Rating",
        cell: RatingCell,
        size: 90,
        filterFn: "inNumberRange",
      },
      {
        id: "price",
        accessorKey: "price",
        header: "Price",
        cell: PriceCell,
        size: 80,
        filterFn: "inNumberRange",
      },
      {
        id: "earning",
        accessorKey: "earning",
        header: "Earning / Students",
        cell: EarningCell,
        size: 180,
      },
      {
        id: "status",
        accessorKey: "status",
        header: "Status",
        cell: StatusCell,
        size: 110,
        filterFn: (row, _columnId, value: string[]) => {
          if (!value || value.length === 0) return true;
          return value.includes(row.original.status);
        },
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
    [],
  );
}
