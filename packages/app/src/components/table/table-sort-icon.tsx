import type { SortDirection } from "@tanstack/react-table";
import { ChevronDown, ChevronsUpDown, ChevronUp } from "lucide-react";

export function TableSortIcon({ sorted }: { sorted: SortDirection | false }) {
  if (sorted === "asc") return <ChevronUp className="text-foreground size-3.5" />;
  if (sorted === "desc") return <ChevronDown className="text-foreground size-3.5" />;
  return <ChevronsUpDown className="text-muted-foreground/50 size-3.5" />;
}
