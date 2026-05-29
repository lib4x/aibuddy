"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { enUS, zhCN } from "date-fns/locale";
import { CalendarIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

/**
 * shadcn-native datetime picker — Popover with Calendar (left) + two-column
 * scrollable time picker (hour | minute). Each column independently picks its
 * dimension. Reads like Google Calendar's hour/minute split.
 */
export interface DateTimePickerProps {
  value: Date | null;
  onChange: (next: Date) => void;
  /** Minute step in the minute column. Default 15 → 4 entries (00, 15, 30, 45).
   * Matches Google Calendar's default granularity; coarse enough that the
   * minute column doesn't need scrolling, fine enough for most calendar use. */
  minuteStep?: number;
  placeholder?: string;
  /** Forwarded to the trigger button. */
  className?: string;
  disabled?: boolean;
  id?: string;
}

export function DateTimePicker({
  value,
  onChange,
  minuteStep = 15,
  placeholder,
  className,
  disabled,
  id,
}: DateTimePickerProps) {
  const { i18n } = useTranslation();
  const [open, setOpen] = useState(false);

  const locale = i18n.language === "zh" ? zhCN : enUS;
  const displayFormat = i18n.language === "zh" ? "yyyy 年 M 月 d 日 HH:mm" : "PP HH:mm";

  const handleDateSelect = (selected: Date | undefined) => {
    if (!selected) return;
    const next = new Date(selected);
    if (value) {
      next.setHours(value.getHours(), value.getMinutes(), 0, 0);
    } else {
      const now = new Date();
      next.setHours(now.getHours(), quantize(now.getMinutes(), minuteStep), 0, 0);
    }
    onChange(next);
  };

  const handleTimeSelect = (hour: number, minute: number) => {
    const next = value ? new Date(value) : new Date();
    next.setHours(hour, minute, 0, 0);
    onChange(next);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          id={id}
          type="button"
          variant="outline"
          disabled={disabled}
          className={cn(
            "h-9 w-full justify-start gap-2 px-3 font-normal",
            !value && "text-muted-foreground",
            className,
          )}
        >
          <CalendarIcon className="text-muted-foreground size-4 shrink-0" />
          <span className="truncate">{value ? format(value, displayFormat, { locale }) : (placeholder ?? "")}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[22rem] p-0" align="start">
        {/* h-[21rem] anchors the popup to size-8 Calendar's natural height so
         * the single-column time list can scroll (96 × 28px = 2688px content
         * would otherwise blow up the popup vertically). */}
        <div className="flex h-[21rem]">
          <Calendar
            mode="single"
            selected={value ?? undefined}
            onSelect={handleDateSelect}
            locale={locale}
            classNames={CALENDAR_LARGE_CELLS}
          />
          <div className="flex min-h-0 flex-1 flex-col border-l p-2">
            <TimeScrollList
              value={value}
              onChange={handleTimeSelect}
              minuteStep={minuteStep}
              open={open}
              disabled={disabled}
            />
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

// ---------------------------------------------------------------------------
// TimeScrollList — single scrollable column of combined HH:MM slots. Matches
// Google Calendar's time picker UX: 96 slots (15-min step) of "00:00" through
// "23:45", scroll + click. One column = one decision; no coordination between
// separate hour/minute pickers.
// ---------------------------------------------------------------------------

interface TimeScrollListProps {
  value: Date | null;
  onChange: (hour: number, minute: number) => void;
  minuteStep: number;
  open: boolean;
  disabled?: boolean;
}

interface TimeSlot {
  hour: number;
  minute: number;
  key: string;
  label: string;
}

function TimeScrollList({ value, onChange, minuteStep, open, disabled }: TimeScrollListProps) {
  const listRef = useRef<HTMLDivElement>(null);

  const slots = useMemo<TimeSlot[]>(() => {
    const out: TimeSlot[] = [];
    for (let h = 0; h < 24; h++) {
      for (let m = 0; m < 60; m += minuteStep) {
        const label = `${pad(h)}:${pad(m)}`;
        out.push({ hour: h, minute: m, key: label, label });
      }
    }
    return out;
  }, [minuteStep]);

  const activeKey = useMemo(() => {
    if (!value) return null;
    return `${pad(value.getHours())}:${pad(quantize(value.getMinutes(), minuteStep))}`;
  }, [value, minuteStep]);

  // Scroll the active slot into view whenever the popup opens. requestAnimationFrame
  // waits for the slot list to render before querying.
  useEffect(() => {
    if (!open || !activeKey) return;
    const handle = requestAnimationFrame(() => {
      const el = listRef.current?.querySelector<HTMLButtonElement>(`[data-slot-key="${activeKey}"]`);
      el?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(handle);
  }, [open, activeKey]);

  // Restore mouse-wheel scrolling: Radix Dialog + Popover both wrap their
  // content with react-remove-scroll, which attaches a CAPTURE-phase wheel
  // listener on document to lock body scroll. That listener fires before any
  // bubble-phase handler on our element and can block native scroll inside
  // nested overflow containers. Workaround: attach a higher-priority capture
  // listener on WINDOW (which fires before document's capture) that calls
  // stopPropagation when the event targets our element. Browser still does
  // native scroll because we never preventDefault.
  useEffect(() => {
    if (!open) return;
    const el = listRef.current;
    if (!el) return;
    const handler = (e: WheelEvent) => {
      if (el.contains(e.target as Node)) {
        e.stopPropagation();
      }
    };
    window.addEventListener("wheel", handler, { capture: true, passive: false });
    return () => window.removeEventListener("wheel", handler, true);
  }, [open]);

  return (
    // Native `overflow-y-auto` instead of Radix ScrollArea — ScrollArea's
    // wheel handling gets blocked when nested inside a Radix Popover (pointer
    // event ownership conflict; you can scroll by dragging the bar but not by
    // mouse wheel). Native overflow scrolls reliably. We tighten the native
    // scrollbar appearance with `scrollbar-width: thin` (Firefox / Chrome 121+
    // / Safari 18.2+) plus WebKit fallback for legacy browsers.
    <div
      ref={listRef}
      className={cn(
        "flex min-h-0 flex-1 flex-col overflow-y-auto",
        "[scrollbar-width:thin] [scrollbar-color:var(--border)_transparent]",
        "[&::-webkit-scrollbar]:w-1.5",
        "[&::-webkit-scrollbar-track]:bg-transparent",
        "[&::-webkit-scrollbar-thumb]:bg-border [&::-webkit-scrollbar-thumb]:rounded-full",
      )}
    >
      {slots.map((slot) => {
        const isActive = slot.key === activeKey;
        return (
          <button
            key={slot.key}
            type="button"
            data-slot-key={slot.key}
            disabled={disabled}
            onClick={() => onChange(slot.hour, slot.minute)}
            className={cn(
              "h-7 shrink-0 rounded-sm text-center text-sm tabular-nums transition-colors",
              "text-foreground/70 hover:bg-muted hover:text-foreground",
              "disabled:cursor-not-allowed disabled:opacity-50",
              isActive &&
                "bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground font-medium",
            )}
          >
            {slot.label}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}

/** Snap a minute value to the nearest multiple of `step`. */
function quantize(minute: number, step: number): number {
  return Math.round(minute / step) * step;
}

/**
 * Calendar in this picker uses size-8 (shadcn default) — keeps the popup
 * compact since it's an attached overlay, not a primary surface. The override
 * map stays in case we want to revisit cell size later without re-importing
 * buttonVariants at the call site.
 */
const CALENDAR_LARGE_CELLS: Partial<Record<string, string>> = {
  day_button: cn(buttonVariants({ variant: "ghost" }), "size-8 p-0 font-normal aria-selected:opacity-100"),
  weekday: "text-muted-foreground rounded-md w-8 font-normal text-[0.8rem]",
};
