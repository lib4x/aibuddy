import { useMemo, useState } from "react";
import { Check, ChevronsUpDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface Props {
  value: string;
  onChange: (value: string) => void;
  id?: string;
}

const SYSTEM_TZ = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" : "UTC";

/** Searchable combobox of every IANA timezone. System tz is pinned at top. */
export function TimezoneCombobox({ value, onChange, id }: Props) {
  const { t } = useTranslation("schedule");
  const [open, setOpen] = useState(false);

  const zones = useMemo(() => {
    const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [SYSTEM_TZ, "UTC"];
    // Pin system tz at top, then UTC, then everything else (de-duped, alpha-sorted).
    const pinned = [SYSTEM_TZ, "UTC"];
    const rest = all.filter((tz) => !pinned.includes(tz)).sort();
    const seen = new Set<string>();
    return [...pinned, ...rest].filter((tz) => {
      if (seen.has(tz)) return false;
      seen.add(tz);
      return true;
    });
  }, []);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          className="w-full justify-between font-normal"
        >
          <span className="truncate font-mono">{value || t("form.timezonePlaceholder")}</span>
          <ChevronsUpDown className="text-muted-foreground size-4 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-[var(--radix-popover-trigger-width)] p-0"
        align="start"
        sideOffset={4}
      >
        <Command>
          <CommandInput placeholder={t("form.timezoneSearch")} />
          <CommandList className="max-h-72">
            <CommandEmpty>{t("form.timezoneNoMatch")}</CommandEmpty>
            <CommandGroup>
              {zones.map((tz) => (
                <CommandItem
                  key={tz}
                  value={tz}
                  onSelect={(picked) => {
                    onChange(picked);
                    setOpen(false);
                  }}
                  className="font-mono text-xs"
                >
                  <Check className={cn("size-4", value === tz ? "opacity-100" : "opacity-0")} />
                  {tz}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
