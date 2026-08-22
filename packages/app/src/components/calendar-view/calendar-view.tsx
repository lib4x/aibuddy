// Side-effect import: installs `globalThis.Temporal` with the polyfill version.
//
// Schedule-X's bundle doesn't import temporal-polyfill — it uses `Temporal` as
// a runtime global. If the browser has native Temporal (Chrome shipped it in
// 2026), schedule-x picks up the native class. But our code imports Temporal
// from the polyfill module, which is a DIFFERENT class identity. Result:
// `polyfillInstance instanceof nativeTemporal.PlainDate === false`, breaking
// schedule-x's internal type checks with a confusing `toPlainDate is not a
// function` error.
//
// Installing the polyfill globally forces both sides to use the SAME class.
// MUST come before any `@schedule-x/*` import.
import "temporal-polyfill/global";

import { useEffect, useMemo, useState } from "react";
import {
  createViewDay,
  createViewMonthAgenda,
  createViewMonthGrid,
  createViewWeek,
  type CalendarEventExternal,
} from "@schedule-x/calendar";
import type { createCalendarControlsPlugin } from "@schedule-x/calendar-controls";
import { createCurrentTimePlugin } from "@schedule-x/current-time";
import { createEventsServicePlugin } from "@schedule-x/events-service";
import { ScheduleXCalendar, useNextCalendarApp } from "@schedule-x/react";
import { useTranslation } from "react-i18next";
import { Temporal } from "temporal-polyfill";

import "@schedule-x/theme-default/dist/index.css";
import "./calendar-view.css";

import { cn } from "@/lib/utils";
import { useTheme } from "@/theme/theme-provider";

import { subscribeCalendarView } from "./controls";
import { toScheduleXEvent } from "./event-mapping";
import { DateGridEventTile, MonthGridEventTile, TimeGridEventTile } from "./event-tile";
import type { CalendarEvent, CalendarViewName } from "./types";

const CUSTOM_COMPONENTS = {
  timeGridEvent: TimeGridEventTile,
  dateGridEvent: DateGridEventTile,
  monthGridEvent: MonthGridEventTile,
};

const LOCAL_TIMEZONE: string = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
})();

/**
 * Calendars registered with schedule-x — one per `CalendarEventVariant`.
 *
 * Schedule-X resolves event colors by looking up the event's `calendarId` in
 * this map; each entry's `lightColors` / `darkColors` define the actual CSS
 * variable values applied inline to the event tile (background = container,
 * border-left = main, text = on-container).
 *
 * We pipe project tokens through here so events inherit theme switches
 * automatically — `var(--token-green-500)` resolves differently in light vs
 * dark mode. `darkColors` mirrors `lightColors` because the tokens themselves
 * already swap with theme. Schedule-X requires both keys present.
 */
const EVENT_CALENDARS = {
  default: {
    colorName: "default",
    lightColors: {
      main: "var(--primary)",
      container: "color-mix(in oklab, var(--primary) 14%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--primary)",
      container: "color-mix(in oklab, var(--primary) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
  green: {
    colorName: "green",
    lightColors: {
      main: "var(--token-green-500)",
      container: "color-mix(in oklab, var(--token-green-500) 14%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--token-green-500)",
      container: "color-mix(in oklab, var(--token-green-500) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
  amber: {
    colorName: "amber",
    lightColors: {
      main: "var(--token-amber-500)",
      container: "color-mix(in oklab, var(--token-amber-500) 14%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--token-amber-500)",
      container: "color-mix(in oklab, var(--token-amber-500) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
  red: {
    colorName: "red",
    lightColors: {
      main: "var(--token-rose-500)",
      container: "color-mix(in oklab, var(--token-rose-500) 14%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--token-rose-500)",
      container: "color-mix(in oklab, var(--token-rose-500) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
  purple: {
    colorName: "purple",
    lightColors: {
      main: "var(--token-purple-500)",
      container: "color-mix(in oklab, var(--token-purple-500) 14%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--token-purple-500)",
      container: "color-mix(in oklab, var(--token-purple-500) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
  gray: {
    colorName: "gray",
    lightColors: {
      main: "var(--token-gray-500)",
      container: "color-mix(in oklab, var(--token-gray-500) 12%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--token-gray-500)",
      container: "color-mix(in oklab, var(--token-gray-500) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
  // System variants for schedule fires.
  info: {
    colorName: "info",
    lightColors: {
      main: "var(--token-info)",
      container: "color-mix(in oklab, var(--token-info) 14%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--token-info)",
      container: "color-mix(in oklab, var(--token-info) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
  destructive: {
    colorName: "destructive",
    lightColors: {
      main: "var(--destructive)",
      container: "color-mix(in oklab, var(--destructive) 14%, var(--background))",
      onContainer: "var(--foreground)",
    },
    darkColors: {
      main: "var(--destructive)",
      container: "color-mix(in oklab, var(--destructive) 18%, var(--background))",
      onContainer: "var(--foreground)",
    },
  },
};

const VIEW_FACTORIES = {
  "month-grid": createViewMonthGrid,
  week: createViewWeek,
  day: createViewDay,
  "month-agenda": createViewMonthAgenda,
} satisfies Record<CalendarViewName, () => ReturnType<typeof createViewMonthGrid>>;

type ViewTuple = [ReturnType<typeof createViewMonthGrid>, ...ReturnType<typeof createViewMonthGrid>[]];

export type CalendarControls = ReturnType<typeof createCalendarControlsPlugin>;

export interface CalendarViewProps {
  events: CalendarEvent[];
  /** Default: `["month-grid", "week"]`. */
  views?: CalendarViewName[];
  /** Default: first entry of `views`. */
  defaultView?: CalendarViewName;
  /**
   * Reflects the parent's view state. Used to render view-conditional chrome
   * (e.g. month-view weekday header). Schedule-X's own view state isn't
   * exposed reactively to React, so the parent has to mirror it.
   */
  activeView?: CalendarViewName;
  /**
   * Fired whenever schedule-x's own view changes — including the responsive
   * small-screen auto-switch on mount (below 700px it forces `day` regardless
   * of `defaultView`). Mirror this into the state you pass back as `activeView`
   * so the toolbar's active tab always matches the rendered grid. Requires
   * `controls` (the signal lives on the controls plugin's `$app`).
   */
  onActiveViewChange?: (view: CalendarViewName) => void;
  onEventClick?: (event: CalendarEvent) => void;
  /**
   * Fired when the user clicks an empty time cell (week/day view) or empty
   * date cell (month view). The Date is the start time the user clicked —
   * use it as the pre-filled start in a "new event" dialog.
   */
  onClickEmpty?: (start: Date) => void;
  /**
   * Pass a controls plugin to drive the calendar imperatively from a parent
   * (e.g. mini month picker sets the date, toolbar switches the view). Owned
   * by the parent so the same instance can be shared across siblings.
   */
  controls?: CalendarControls;
  className?: string;
}

export function CalendarView({
  events,
  views = ["month-grid", "week"],
  defaultView,
  activeView,
  onActiveViewChange,
  onEventClick,
  onClickEmpty,
  controls,
  className,
}: CalendarViewProps) {
  const { i18n } = useTranslation();
  const { isDark } = useTheme();

  const [eventsService] = useState(() => createEventsServicePlugin());
  const [currentTime] = useState(() => createCurrentTimePlugin());

  const viewPlugins = useMemo(() => {
    const built = views.map((name) => VIEW_FACTORIES[name]());
    if (built.length === 0) throw new Error("CalendarView: `views` must contain at least one entry.");
    return built as ViewTuple;
  }, [views]);
  const sxEvents = useMemo(() => events.map(toScheduleXEvent), [events]);

  // Lookup table to map schedule-x's onEventClick payload back to the project event.
  const eventById = useMemo(() => {
    const map = new Map<string, CalendarEvent>();
    for (const e of events) map.set(e.id, e);
    return map;
  }, [events]);

  const calendarApp = useNextCalendarApp(
    {
      views: viewPlugins,
      defaultView: defaultView ?? views[0],
      events: sxEvents,
      isDark,
      // Schedule-X defaults to 'UTC'. We render events in the user's local
      // zone (see event-mapping.ts), so the view MUST also be in local — else
      // clicks on a time cell report epochMs that converts to a different
      // local hour, and the NewEvent dialog pre-fills the wrong time.
      timezone: LOCAL_TIMEZONE,
      // Calendars registry — schedule-x looks up `calendarId` here to resolve
      // each event's color. Without this, every event falls back to the
      // primary color regardless of its `variant`. The colorName becomes the
      // suffix in CSS vars (`--sx-color-{colorName}`, `--sx-color-{colorName}-container`,
      // `--sx-color-on-{colorName}-container`) that schedule-x applies inline.
      calendars: EVENT_CALENDARS,
      locale: i18n.language === "zh" ? "zh-CN" : "en-US",
      callbacks: {
        onEventClick: onEventClick
          ? (sx: CalendarEventExternal) => {
              const original = eventById.get(String(sx.id));
              if (original) onEventClick(original);
            }
          : undefined,
        onClickDateTime: onClickEmpty
          ? (dateTime: Temporal.ZonedDateTime) => onClickEmpty(temporalToDate(dateTime))
          : undefined,
        onClickDate: onClickEmpty ? (date: Temporal.PlainDate) => onClickEmpty(plainDateToDate(date)) : undefined,
      },
    },
    controls ? [eventsService, currentTime, controls] : [eventsService, currentTime],
  );

  // Reactive event updates without recreating the calendar app.
  useEffect(() => {
    if (!calendarApp) return;
    eventsService.set(sxEvents);
  }, [calendarApp, eventsService, sxEvents]);

  // Reactive light/dark — Schedule-X's setTheme is always available.
  useEffect(() => {
    if (!calendarApp) return;
    calendarApp.setTheme(isDark ? "dark" : "light");
  }, [calendarApp, isDark]);

  // Reactive locale — only when caller provided a controls plugin; without it
  // schedule-x's CalendarApp has no setLocale.
  useEffect(() => {
    if (!calendarApp || !controls) return;
    controls.setLocale(i18n.language === "zh" ? "zh-CN" : "en-US");
  }, [calendarApp, controls, i18n.language]);

  // Mirror schedule-x's actual view into the parent. Fires immediately with the
  // current view, so the parent's `activeView` is corrected even when schedule-x
  // auto-switches to `day` on a sub-700px container (otherwise the toolbar would
  // keep highlighting the seeded `defaultView` while the grid shows day).
  useEffect(() => {
    if (!calendarApp || !controls || !onActiveViewChange) return;
    return subscribeCalendarView(controls, (view) => onActiveViewChange(view as CalendarViewName));
  }, [calendarApp, controls, onActiveViewChange]);

  return (
    <div className={cn("calendar-view", isDark && "is-dark", className)}>
      {activeView === "month-grid" && <MonthWeekdayHeader />}
      <ScheduleXCalendar calendarApp={calendarApp} customComponents={CUSTOM_COMPONENTS} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// MonthWeekdayHeader — sticky 7-col row shown above the month grid
//
// Schedule-X bakes weekday names into each cell. We hide those via CSS and
// render a single header row here so month view mirrors the week-view's
// sticky day-name strip. Columns are flex-1 to match the grid's flex layout.
// ---------------------------------------------------------------------------

const WEEKDAY_KEYS_MON_FIRST = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const WEEKDAY_KEYS_SUN_FIRST = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function MonthWeekdayHeader() {
  const { t, i18n } = useTranslation("calendar");
  const keys = i18n.language === "zh" ? WEEKDAY_KEYS_MON_FIRST : WEEKDAY_KEYS_SUN_FIRST;
  return (
    <div className="calendar-view__month-header">
      {keys.map((key) => (
        <div key={key} className="calendar-view__month-header-cell">
          {t(`weekday.short.${key}`)}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers — Temporal → Date for the consumer-facing onClickEmpty signature
// ---------------------------------------------------------------------------

function temporalToDate(zdt: Temporal.ZonedDateTime): Date {
  return new Date(zdt.epochMilliseconds);
}

function plainDateToDate(date: Temporal.PlainDate): Date {
  // Default to noon to avoid DST edge cases at midnight.
  return new Date(date.year, date.month - 1, date.day, 12, 0, 0, 0);
}
