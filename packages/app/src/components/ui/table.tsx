import * as React from "react";

import { cn } from "@/lib/utils";

function Table({
  className,
  ...props
}: React.ComponentProps<"table"> & {
  "data-dense"?: boolean;
  "data-sticky"?: boolean;
}) {
  return (
    <table
      data-slot="table"
      className={cn("w-full caption-bottom text-sm", "data-[dense]:text-xs", className)}
      {...props}
    />
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={cn("", className)} {...props} />;
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={cn("[&>tr:last-child>td]:border-b-0", className)} {...props} />;
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn("bg-muted/50 border-t font-medium [&>tr]:last:border-b-0", className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn(
        "bg-card transition-colors duration-150",
        "hover:bg-accent/50",
        "data-[state=selected]:bg-table-selected",
        className,
      )}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "text-muted-foreground border-border/60 h-10 border-b px-4 text-left align-middle font-semibold tracking-wider whitespace-nowrap [&:has([role=checkbox])]:w-14 [&:has([role=checkbox])]:pr-2 [&:has([role=checkbox])]:pl-4 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn(
        "border-border/60 border-b px-4 py-3 align-middle whitespace-nowrap data-[dense]:px-3 data-[dense]:py-1.5 [&:has([role=checkbox])]:w-14 [&:has([role=checkbox])]:pr-2 [&:has([role=checkbox])]:pl-4 [&>[role=checkbox]]:translate-y-[2px]",
        className,
      )}
      {...props}
    />
  );
}

function TableCaption({ className, ...props }: React.ComponentProps<"caption">) {
  return (
    <caption data-slot="table-caption" className={cn("text-muted-foreground mt-4 text-sm", className)} {...props} />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableRow, TableHead, TableCell, TableCaption };
