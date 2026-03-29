import { useMemo, useState } from "react";
import type { ColumnDef, Row } from "@tanstack/react-table";
import { Check, Copy, EllipsisVertical, SquarePen, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Switch } from "@/components/ui/switch";

import { ROLE_COLORS, ROLE_OPTIONS, type DemoUser } from "./users-demo-data";

// ── Cell renderers ───────────────────────────────────────────────

function NameCell({ row }: { row: Row<DemoUser> }) {
  const { name, email } = row.original;
  const isSelected = row.getIsSelected();

  return (
    <div className="flex items-center gap-3">
      <button type="button" className="shrink-0 focus:outline-none" onClick={() => row.toggleSelected(!isSelected)}>
        {isSelected ? (
          <div className="bg-primary flex size-8 items-center justify-center rounded-full">
            <Check className="text-primary-foreground size-4" />
          </div>
        ) : (
          <Avatar
            size="sm"
            className="border-muted-foreground/30 hover:border-foreground/50 border-2 border-dashed transition-colors"
          >
            <AvatarFallback className="text-xs">{name.slice(0, 2).toUpperCase()}</AvatarFallback>
          </Avatar>
        )}
      </button>
      <div className="min-w-0">
        <p className="truncate font-medium">{name}</p>
        <p className="text-muted-foreground truncate text-xs">{email}</p>
      </div>
    </div>
  );
}

function RoleCell({ row }: { row: Row<DemoUser> }) {
  const role = row.original.role;
  const option = ROLE_OPTIONS.find((o) => o.value === role);
  return (
    <Badge variant="secondary" className={ROLE_COLORS[role] || ""}>
      {option?.label ?? role}
    </Badge>
  );
}

function StatusCell({ row }: { row: Row<DemoUser> }) {
  const [checked, setChecked] = useState(row.original.status);
  const [loading, setLoading] = useState(false);

  const handleChange = (value: boolean) => {
    setLoading(true);
    setTimeout(() => {
      setChecked(value);
      setLoading(false);
      toast.success("Status updated");
    }, 500);
  };

  return <Switch checked={checked} onCheckedChange={handleChange} disabled={loading} size="sm" />;
}

function PhoneCell({ row }: { row: Row<DemoUser> }) {
  const phone = row.original.phone;
  return (
    <div className="group/cell flex items-center gap-1">
      <span>{phone}</span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="opacity-0 group-hover/cell:opacity-100"
        onClick={() => {
          void navigator.clipboard.writeText(phone);
          toast.success("Copied");
        }}
      >
        <Copy className="size-3" />
      </Button>
    </div>
  );
}

function RowActions({ row }: { row: Row<DemoUser> }) {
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

export function useDemoUserColumns(): ColumnDef<DemoUser>[] {
  return useMemo(
    () => [
      {
        id: "status",
        accessorKey: "status",
        header: "Stat",
        cell: StatusCell,
        size: 50,
        enableSorting: false,
      },
      {
        id: "name",
        accessorKey: "name",
        header: "Name",
        cell: NameCell,
        size: 260,
        minSize: 200,
      },
      {
        id: "role",
        accessorKey: "role",
        header: "Role",
        cell: RoleCell,
        size: 120,
        filterFn: "equalsString",
      },
      {
        id: "age",
        accessorKey: "age",
        header: "Age",
        size: 80,
      },
      {
        id: "phone",
        accessorKey: "phone",
        header: "Phone",
        cell: PhoneCell,
        size: 160,
      },
      {
        id: "email",
        accessorKey: "email",
        header: "Email",
        size: 240,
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
