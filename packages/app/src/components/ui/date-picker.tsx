"use client";

import * as React from "react";
import dayjs from "dayjs";
import { CalendarDays } from "lucide-react";

import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Calendar } from "./calendar";
import { useFieldId } from "./field";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

function DatePicker({
  value,
  onChange,
  placeholder = "Pick a date",
  format = "YYYY-MM-DD",
  disabled = false,
  className,
  id,
  ...calendarProps
}: {
  value?: Date;
  onChange?: (date: Date | undefined) => void;
  placeholder?: string;
  format?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
} & Omit<React.ComponentProps<typeof Calendar>, "mode" | "selected" | "onSelect">) {
  const fieldId = useFieldId();
  const [open, setOpen] = React.useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id ?? fieldId}
          data-slot="date-picker"
          variant="outline"
          disabled={disabled}
          className={cn("w-full justify-start text-left font-normal", !value && "text-muted-foreground", className)}
        >
          <CalendarDays className="text-muted-foreground" />
          {value ? dayjs(value).format(format) : <span>{placeholder}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={value}
          onSelect={(date) => {
            onChange?.(date);
            setOpen(false);
          }}
          {...calendarProps}
        />
      </PopoverContent>
    </Popover>
  );
}

function DateRangePicker({
  value,
  onChange,
  placeholder = "Pick a date range",
  format = "YYYY-MM-DD",
  disabled = false,
  className,
  id,
  numberOfMonths = 2,
  ...calendarProps
}: {
  value?: { from: Date | undefined; to?: Date };
  onChange?: (range: { from: Date | undefined; to?: Date } | undefined) => void;
  placeholder?: string;
  format?: string;
  disabled?: boolean;
  className?: string;
  id?: string;
} & Omit<React.ComponentProps<typeof Calendar>, "mode" | "selected" | "onSelect">) {
  const fieldId = useFieldId();

  const displayValue = React.useMemo(() => {
    if (!value?.from) return null;
    if (!value.to) return dayjs(value.from).format(format);
    return `${dayjs(value.from).format(format)} - ${dayjs(value.to).format(format)}`;
  }, [value, format]);

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          id={id ?? fieldId}
          data-slot="date-range-picker"
          variant="outline"
          disabled={disabled}
          className={cn(
            "w-full justify-start text-left font-normal",
            !value?.from && "text-muted-foreground",
            className,
          )}
        >
          <CalendarDays className="text-muted-foreground" />
          {displayValue ?? <span>{placeholder}</span>}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="range"
          selected={value}
          onSelect={onChange}
          numberOfMonths={numberOfMonths}
          {...calendarProps}
        />
      </PopoverContent>
    </Popover>
  );
}

export { DatePicker, DateRangePicker };
