import { Icon } from "@iconify/react";
import type { Column } from "@tanstack/react-table";

import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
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

interface RadioFilterOption {
  label: string;
  value: string;
}

interface RadioFilterProps<TData, TValue> {
  column: Column<TData, TValue>;
  title: string;
  options: RadioFilterOption[];
  icon?: string;
}

// ── Component ────────────────────────────────────────────────────

export function RadioFilter<TData, TValue>({ column, title, options, icon }: RadioFilterProps<TData, TValue>) {
  const selectedValue = column.getFilterValue() as string | undefined;
  const selectedOption = options.find((opt) => opt.value === selectedValue);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 border-dashed">
          {icon && <Icon icon={icon} className="size-4" />}
          {title}
          {selectedOption && (
            <>
              <div className="bg-border mx-1 h-4 w-px" />
              <Badge variant="secondary">{selectedOption.label}</Badge>
            </>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-52 p-0" align="start">
        <Command>
          <CommandInput placeholder={title} />
          <CommandList>
            <CommandEmpty>No results found.</CommandEmpty>
            <CommandGroup>
              {options.map((option) => {
                const isSelected = selectedValue === option.value;

                return (
                  <CommandItem
                    key={option.value}
                    onSelect={() => {
                      column.setFilterValue(isSelected ? undefined : option.value);
                    }}
                  >
                    <div
                      className={cn(
                        "border-primary flex size-4 shrink-0 items-center justify-center rounded-full border",
                        isSelected ? "bg-primary" : "bg-transparent",
                      )}
                    >
                      {isSelected && <div className="bg-primary-foreground size-1.5 rounded-full" />}
                    </div>
                    <span className="flex-1 truncate">{option.label}</span>
                  </CommandItem>
                );
              })}
            </CommandGroup>
            {selectedValue && (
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
