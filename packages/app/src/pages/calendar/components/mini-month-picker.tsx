import { useMemo, useState } from "react";
import {
  addDays,
  addMonths,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  isWithinInterval,
  startOfMonth,
  startOfWeek,
  subMonths,
} from "date-fns";
import { enUS, zhCN } from "date-fns/locale";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

export interface MiniMonthPickerProps {
  selected: Date;
  onSelect: (date: Date) => void;
  className?: string;
}

/**
 * Outlook-style dense month picker for the calendar L2 sidebar.
 *
 * Hand-rolled rather than wrapping shadcn's DayPicker because:
 *   - We want up/down month nav (Outlook), not the default left/right.
 *   - We want a current-week row tint that highlights the whole row
 *     containing `selected`, which DayPicker doesn't model natively.
 *   - We want extremely tight 28×28 cells; DayPicker's defaults are
 *     much bigger and fighting them via classNames gets hostile.
 * ~100 lines of date-fns; cheaper than the customisation alternative.
 */
export function MiniMonthPicker({ selected, onSelect, className }: MiniMonthPickerProps) {
  const { i18n, t } = useTranslation("calendar");
  const [displayedMonth, setDisplayedMonth] = useState<Date>(() => selected);

  const locale = i18n.language === "zh" ? zhCN : enUS;

  // Week starts: Sunday for en (default), Monday for zh.
  const weekStartsOn = i18n.language === "zh" ? 1 : 0;

  const monthHeader = useMemo(
    () => format(displayedMonth, i18n.language === "zh" ? "yyyy 年 M 月" : "MMMM yyyy", { locale }),
    [displayedMonth, i18n.language, locale],
  );

  // 6×7 grid: from the first day of week containing month start to the last
  // day of week containing month end (or past it to fill 42 cells).
  const days = useMemo(() => {
    const monthStart = startOfMonth(displayedMonth);
    const gridStart = startOfWeek(monthStart, { weekStartsOn });
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  }, [displayedMonth, weekStartsOn]);

  const today = useMemo(() => new Date(), []);

  // Whole-row highlight for the week containing the selected date.
  const selectedWeekRange = useMemo(
    () => ({
      start: startOfWeek(selected, { weekStartsOn }),
      end: endOfWeek(selected, { weekStartsOn }),
    }),
    [selected, weekStartsOn],
  );

  const weekdayLabels =
    i18n.language === "zh"
      ? [
          t("weekday.short.mon"),
          t("weekday.short.tue"),
          t("weekday.short.wed"),
          t("weekday.short.thu"),
          t("weekday.short.fri"),
          t("weekday.short.sat"),
          t("weekday.short.sun"),
        ]
      : [
          t("weekday.short.sun"),
          t("weekday.short.mon"),
          t("weekday.short.tue"),
          t("weekday.short.wed"),
          t("weekday.short.thu"),
          t("weekday.short.fri"),
          t("weekday.short.sat"),
        ];

  return (
    <div className={cn("px-2 py-2 text-sm select-none", className)}>
      <div className="mb-2 flex items-center gap-1 px-1">
        <span className="flex-1 text-[0.8125rem] font-semibold">{monthHeader}</span>
        <button
          type="button"
          onClick={() => setDisplayedMonth((m) => subMonths(m, 1))}
          className="hover:bg-sidebar-accent text-muted-foreground hover:text-foreground flex size-6 items-center justify-center rounded-md transition-colors"
          aria-label={t("toolbar.previous")}
        >
          <ChevronUp className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setDisplayedMonth((m) => addMonths(m, 1))}
          className="hover:bg-sidebar-accent text-muted-foreground hover:text-foreground flex size-6 items-center justify-center rounded-md transition-colors"
          aria-label={t("toolbar.next")}
        >
          <ChevronDown className="size-3.5" />
        </button>
      </div>

      <div className="text-muted-foreground mb-1 grid grid-cols-7 gap-0.5 text-center text-[0.6875rem] font-medium">
        {weekdayLabels.map((label, i) => (
          <div key={i} className="flex h-6 items-center justify-center">
            {label}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-0.5">
        {days.map((day) => {
          const isCurrentMonth = isSameMonth(day, displayedMonth);
          const isToday = isSameDay(day, today);
          const isSelected = isSameDay(day, selected);
          const isInSelectedWeek = isWithinInterval(day, selectedWeekRange);

          return (
            <button
              key={day.toISOString()}
              type="button"
              onClick={() => onSelect(day)}
              className={cn(
                "flex h-7 items-center justify-center rounded-md text-[0.75rem] transition-colors",
                "hover:bg-sidebar-accent",
                // Out-of-month days fade out.
                !isCurrentMonth && "text-muted-foreground/40",
                // Today gets a filled primary background here — the mini
                // picker is a "context locator" that needs a strong marker so
                // operators can immediately see "where am I now". Main grid
                // intentionally stays text-only so it doesn't compete.
                isToday && "bg-primary text-primary-foreground hover:bg-primary font-bold",
                // Selected (different from today): primary text only.
                isSelected && !isToday && "text-primary font-medium",
                // Plain in-month day.
                isCurrentMonth && !isToday && !isSelected && "text-foreground font-medium",
                // Week-row tint stays — it's a soft "context" cue, not a
                // border-style indicator on the cell itself.
                isInSelectedWeek && !isSelected && !isToday && "bg-primary/8",
              )}
            >
              {day.getDate()}
            </button>
          );
        })}
      </div>
    </div>
  );
}
