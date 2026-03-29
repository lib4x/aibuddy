import { useEffect } from "react";
import { Icon } from "@iconify/react";
import type { Column } from "@tanstack/react-table";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

// ── Types ────────────────────────────────────────────────────────

interface FacetedFilterOption {
  label: string;
  value: string;
  icon?: string;
}

interface FacetedFilterProps<TData, TValue> {
  column: Column<TData, TValue>;
  title: string;
  options: FacetedFilterOption[];
  icon?: string;
}

// ── Component ────────────────────────────────────────────────────

export function FacetedFilter<TData, TValue>({ column, title, options, icon }: FacetedFilterProps<TData, TValue>) {
  const selectedValues = new Set((column.getFilterValue() as string[]) ?? []);
  const facets = column.getFacetedUniqueValues();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant={selectedValues.size > 0 ? "secondary" : "outline"} size="sm" className="h-8 border-dashed">
          {icon && <Icon icon={icon} className="size-4" />}
          {title}
          {selectedValues.size > 0 && (
            <>
              <div className="bg-border mx-1 h-4 w-px" />
              <Badge variant="secondary" className="lg:hidden">
                {selectedValues.size}
              </Badge>
              {selectedValues.size > 2 ? (
                <Badge variant="secondary" className="hidden lg:inline-flex">
                  {selectedValues.size} selected
                </Badge>
              ) : (
                <div className="hidden gap-1 lg:flex">
                  {options
                    .filter((opt) => selectedValues.has(opt.value))
                    .map((opt) => (
                      <Badge key={opt.value} variant="secondary">
                        {opt.label}
                      </Badge>
                    ))}
                </div>
              )}
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56 p-0" align="start">
        <Command>
          <CommandInput placeholder={title} />
          <CommandList>
            <CommandEmpty>No results found.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isSelected = selectedValues.has(option.value);
                const count = facets?.get(option.value);

                return (
                  <CommandItem
                    key={option.value}
                    onSelect={() => {
                      const next = new Set(selectedValues);
                      if (isSelected) {
                        next.delete(option.value);
                      } else {
                        next.add(option.value);
                      }
                      const arr = Array.from(next);
                      column.setFilterValue(arr.length ? arr : undefined);
                    }}
                  >
                    <Checkbox checked={isSelected} className="pointer-events-none" />
                    {option.icon && <Icon icon={option.icon} className="size-4" />}
                    <span className="flex-1 truncate">{option.label}</span>
                    {count !== undefined && (
                      <span className="text-muted-foreground ml-auto font-mono text-xs">{count}</span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {selectedValues.size > 0 && (
              <>
                <CommandSeparator />
                <CommandGroup>
                  <CommandItem onSelect={() => column.setFilterValue(undefined)} className="justify-center text-center">
                    Clear filter
                  </CommandItem>
                </CommandGroup>
              </>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
