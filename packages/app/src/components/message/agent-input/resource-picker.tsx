import { useState, type ReactNode } from "react";
import { CheckCheck } from "lucide-react";

import { cn } from "@/lib/utils";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ─────────────────────────────────────────────
// ResourcePicker — one generic "search + multi-select checklist" popover, reused
// by every editable composer capability (skills / knowledge / MCP). Search-first
// like the model selector: the trigger already names the capability, so there's
// no title header — the popover opens straight to the search box + list. Purely
// presentational; the caller owns the data + selection store.
// ─────────────────────────────────────────────

export interface ResourcePickerItem {
  id: string;
  name: string;
  /** One-line secondary text (e.g. summary · scope). */
  desc?: string;
  /** Per-row leading icon. */
  icon?: ReactNode;
}

export function ResourcePicker({
  trigger,
  items,
  selected,
  onToggle,
  searchPlaceholder,
  emptyText,
  align = "start",
}: {
  trigger: ReactNode;
  items: ResourcePickerItem[];
  selected: Set<string>;
  onToggle: (id: string) => void;
  searchPlaceholder: string;
  emptyText: string;
  align?: "start" | "center" | "end";
}) {
  // Controlled so selecting a row toggles WITHOUT closing — multi-select stays
  // open until the user clicks out / presses Esc (Radix drives those via onOpenChange).
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      {/* Composer sits at the viewport bottom — open upward, matching the model /
          planning-mode selectors so every footer picker pops the same direction. */}
      <PopoverContent side="top" align={align} sideOffset={8} className="w-72 overflow-hidden p-0">
        <Command>
          <CommandInput placeholder={searchPlaceholder} className="h-9" />
          {/* p-1 insets the rows so the rounded hover doesn't bleed to the popover edge */}
          <CommandList className="max-h-64 p-1">
            <CommandEmpty className="text-muted-foreground py-6 text-center text-xs">{emptyText}</CommandEmpty>
            {items.map((item) => {
              const on = selected.has(item.id);
              return (
                <CommandItem
                  key={item.id}
                  value={`${item.name} ${item.desc ?? ""}`}
                  onSelect={() => onToggle(item.id)}
                  className="gap-2.5 rounded-md"
                >
                  {item.icon && <span className="flex size-4 shrink-0 items-center justify-center">{item.icon}</span>}
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm", on && "text-primary font-medium")}>{item.name}</span>
                    {item.desc && <span className="text-muted-foreground block truncate text-xs">{item.desc}</span>}
                  </span>
                  {on && <CheckCheck className="text-primary size-4 shrink-0" />}
                </CommandItem>
              );
            })}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
