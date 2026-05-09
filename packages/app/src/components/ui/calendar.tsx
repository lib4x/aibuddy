"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker } from "react-day-picker";

import { cn } from "@/lib/utils";

import { buttonVariants } from "./button";

/**
 * Calendar — wrapped shadcn DayPicker with two important defaults:
 *
 * 1. `fixedWeeks` (default true): every month renders 6 rows of week cells.
 *    Without this, months with ≤4 visible weeks (e.g. Feb non-leap-year)
 *    render shorter than other months and the popover's height visibly jumps
 *    when navigating month-to-month — looks broken.
 *
 * 2. Nav layout fix: react-day-picker v9 renders `<Nav>` as a sibling of
 *    `<Month>` inside `<Months>`, NOT inside `<MonthCaption>`. Earlier configs
 *    that used `absolute` on `button_previous` / `button_next` ended up
 *    anchoring to whatever ancestor happened to be `position: relative` —
 *    often the popover root or body — which let the buttons drift over the
 *    day grid. This config:
 *      - adds `relative` to `months`, giving Nav a stable anchor
 *      - makes Nav itself an absolute strip across the top h-8 of Months,
 *        with `pointer-events-none` so the underlying caption text is visible
 *      - puts buttons as normal flex items inside the strip with
 *        `pointer-events-auto` so they remain clickable
 */
function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  fixedWeeks = true,
  ...props
}: React.ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      data-slot="calendar"
      showOutsideDays={showOutsideDays}
      fixedWeeks={fixedWeeks}
      className={cn("p-3", className)}
      classNames={{
        // Months is the outer container. Adding `relative` here gives the
        // absolutely-positioned Nav (sibling to Month) a stable anchor.
        months: "flex flex-col gap-4 sm:flex-row relative",
        month: "flex flex-col gap-4",
        // Caption is just centered text — nav buttons are no longer inside it.
        month_caption: "flex h-8 justify-center items-center w-full",
        caption_label: "text-sm font-medium",
        // Nav: absolute strip overlaying the first h-8 row of Months (= the
        // caption row). pointer-events-none allows visual overlay without
        // blocking the caption; buttons override with pointer-events-auto.
        nav: "absolute inset-x-0 top-0 z-10 flex h-8 items-center justify-between pointer-events-none",
        button_previous: cn(
          buttonVariants({ variant: "ghost" }),
          "size-7 p-0 opacity-50 hover:opacity-100 border-0 pointer-events-auto",
        ),
        button_next: cn(
          buttonVariants({ variant: "ghost" }),
          "size-7 p-0 opacity-50 hover:opacity-100 border-0 pointer-events-auto",
        ),
        month_grid: "w-full border-collapse space-y-1",
        weekdays: "flex",
        weekday: "text-muted-foreground rounded-md w-8 font-normal text-[0.8rem]",
        week: "flex w-full mt-2",
        // Single-mode: all visual states (hover / selected / today) live on
        // `day_button`. The `day` cell is a layout-only container — no bg, no
        // rounded. This avoids the previous bug where the cell's bg-accent
        // square showed through past the button's rounded edges.
        day: cn(
          "relative p-0 text-center text-sm focus-within:relative focus-within:z-20",
          props.mode === "range"
            ? "[&:has(>.day-range-end)]:rounded-r-md [&:has(>.day-range-start)]:rounded-l-md first:[&:has([aria-selected])]:rounded-l-md last:[&:has([aria-selected])]:rounded-r-md [&:has([aria-selected])]:bg-accent [&:has([aria-selected].day-range-end)]:rounded-r-md"
            : "",
        ),
        day_button: cn(buttonVariants({ variant: "ghost" }), "size-8 p-0 font-normal aria-selected:opacity-100"),
        range_end: "day-range-end",
        range_start: "day-range-start",
        selected:
          "bg-primary text-primary-foreground rounded-md hover:bg-primary hover:text-primary-foreground focus:bg-primary focus:text-primary-foreground",
        today: "bg-accent text-accent-foreground rounded-md",
        outside:
          "day-outside text-muted-foreground aria-selected:text-muted-foreground opacity-50 aria-selected:opacity-30",
        disabled: "text-muted-foreground opacity-50",
        range_middle: "aria-selected:bg-accent aria-selected:text-accent-foreground",
        hidden: "invisible",
        ...classNames,
      }}
      components={{
        Chevron: ({ orientation }) => {
          const Icon = orientation === "left" ? ChevronLeft : ChevronRight;
          return <Icon className="size-4" />;
        },
      }}
      {...props}
    />
  );
}

export { Calendar };
