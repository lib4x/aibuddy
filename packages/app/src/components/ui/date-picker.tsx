"use client";

import * as React from "react";
import type { Locale } from "date-fns";
import { enUS, zhCN } from "date-fns/locale";
import dayjs from "dayjs";
import { CalendarDays } from "lucide-react";
import { useTranslation } from "react-i18next";

import { startOfDay } from "@zapvol/common";

import { cn } from "@/lib/utils";

import { Button } from "./button";
import { Calendar } from "./calendar";
import { useFieldId } from "./field";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/**
 * DatePicker — composed Popover + Calendar.
 *
 * Auto-localizes:
 *   - **Display format** uses `Intl.DateTimeFormat` with the current i18next
 *     language ("May 8, 2026" in en, "2026年5月8日" in zh).
 *   - **Calendar internal labels** (weekday names, month names) use a date-fns
 *     `Locale` resolved from the same i18next language.
 *
 * Two visual variants:
 *   - `default` — bordered, looks like a normal form input
 *   - `ghost` — transparent until hover/focus (Notion-style property tables)
 *
 * `todayLabel` / `clearLabel` accept localized strings from the caller — the
 * component is i18n-namespace agnostic so any feature can use it without
 * coupling to a specific translation namespace.
 */
export interface DatePickerProps {
  value: Date | null;
  onChange: (next: Date | null) => void;
  placeholder?: string;
  /** Localized "Today" label for the quick-set button. */
  todayLabel?: string;
  /** Localized "Clear" label (only shown when value is set). */
  clearLabel?: string;
  /** Override display format. Default uses Intl with current i18next language. */
  formatDate?: (date: Date) => string;
  /** "default" = bordered shadcn input; "ghost" = transparent inline. */
  variant?: "default" | "ghost";
  className?: string;
  disabled?: boolean;
  id?: string;
  /** Override the auto-resolved date-fns locale (testing / forcing). */
  locale?: Locale;
  /** Earliest selectable date (inclusive). Days before are disabled in the calendar. */
  minDate?: Date;
  /** Latest selectable date (inclusive). Days after are disabled in the calendar. */
  maxDate?: Date;
}

/** Clamp a date into [minDate, maxDate]. Used for the calendar's defaultMonth. */
function clampDate(d: Date, min?: Date, max?: Date): Date {
  if (min && d < min) return min;
  if (max && d > max) return max;
  return d;
}

/** Map i18next language tag → date-fns Locale for the Calendar's internals. */
function pickDateFnsLocale(lang: string | undefined): Locale {
  if (lang?.toLowerCase().startsWith("zh")) return zhCN;
  return enUS;
}

/**
 * Module-level Intl.DateTimeFormat cache, keyed by language. `Intl.DateTimeFormat`
 * construction is non-trivially expensive (~30–100µs in V8); this avoids
 * rebuilding it on every parent re-render.
 */
const intlFormatterCache = new Map<string, Intl.DateTimeFormat>();
function getDateFormatter(lang: string): Intl.DateTimeFormat {
  let f = intlFormatterCache.get(lang);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat(lang, { year: "numeric", month: "short", day: "numeric" });
    } catch {
      f = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "short", day: "numeric" });
    }
    intlFormatterCache.set(lang, f);
  }
  return f;
}

function DatePicker({
  value,
  onChange,
  placeholder = "—",
  todayLabel = "Today",
  clearLabel = "Clear",
  formatDate,
  variant = "default",
  className,
  disabled,
  id,
  locale: localeOverride,
  minDate,
  maxDate,
}: DatePickerProps) {
  const { i18n } = useTranslation();
  const fieldId = useFieldId();
  const [open, setOpen] = React.useState(false);

  const lang = i18n.language || "en";
  const calendarLocale = localeOverride ?? pickDateFnsLocale(lang);

  // react-day-picker matcher: disable days before minDate or after maxDate.
  // `disabled` accepts a single matcher or an array; we flatten to either undefined
  // (no constraint) or a single matcher when only one bound is set.
  const calendarDisabled = React.useMemo(() => {
    const matchers: Array<{ before: Date } | { after: Date }> = [];
    if (minDate) matchers.push({ before: startOfDay(minDate) });
    if (maxDate) matchers.push({ after: startOfDay(maxDate) });
    if (matchers.length === 0) return undefined;
    if (matchers.length === 1) return matchers[0];
    return matchers;
  }, [minDate, maxDate]);

  // Today button is disabled if today falls outside the [min, max] range.
  const todayDisabled = React.useMemo(() => {
    const t = startOfDay(new Date());
    if (minDate && t < startOfDay(minDate)) return true;
    if (maxDate && t > startOfDay(maxDate)) return true;
    return false;
  }, [minDate, maxDate]);

  // Calendar's defaultMonth: prefer current value, otherwise clamp today
  // into the allowed range so the calendar opens on a useful month.
  const defaultMonth = React.useMemo(
    () => value ?? clampDate(new Date(), minDate, maxDate),
    [value, minDate, maxDate],
  );

  const display = React.useMemo(() => {
    if (!value) return null;
    if (formatDate) return formatDate(value);
    return getDateFormatter(lang).format(value);
  }, [value, formatDate, lang]);

  const triggerClass = cn(
    "flex w-full items-center gap-2 rounded-md text-sm transition-colors",
    variant === "ghost"
      ? "h-8 border border-transparent bg-transparent px-2 shadow-none hover:bg-muted/40 focus:bg-background focus:border-input data-[state=open]:bg-background data-[state=open]:border-input focus-visible:ring-1 focus-visible:ring-ring/40 focus:outline-none"
      : "h-9 border border-input bg-transparent px-3 shadow-xs hover:bg-muted/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40 focus:outline-none",
    !display && "text-muted-foreground/60",
    disabled && "cursor-not-allowed opacity-50",
    className,
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button id={id ?? fieldId} type="button" disabled={disabled} data-slot="date-picker" className={triggerClass}>
          <CalendarDays className="text-muted-foreground/60 size-3.5 shrink-0" />
          <span className="flex-1 truncate text-left">{display ?? placeholder}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={value ?? undefined}
          onSelect={(d) => {
            onChange(d ?? null);
            setOpen(false);
          }}
          defaultMonth={defaultMonth}
          locale={calendarLocale}
          disabled={calendarDisabled}
        />
        <div className="border-border/50 flex items-center justify-between border-t p-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            disabled={todayDisabled}
            onClick={() => {
              onChange(new Date());
              setOpen(false);
            }}
          >
            {todayLabel}
          </Button>
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground h-7 text-xs"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              {clearLabel}
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

/**
 * DateRangePicker — for picking a date range. Kept on its original simpler
 * API since no caller currently needs i18n / variants on it.
 */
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
