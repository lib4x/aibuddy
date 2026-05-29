/**
 * Workarounds for gaps in Schedule-X's public CalendarControls API.
 *
 * The public `controls.setDate(plainDate)` only updates the date-picker signal
 * — the visible grid watches a separate `calendarState.range` signal, and the
 * two are only synced via the popover's internal `dateSelectionCallback`. So
 * external callers (our L2 mini month picker) have to reach into `$app` and
 * call `calendarState.setView(view, date)` directly to atomically batch the
 * view + range update — the same path schedule-x's own popover takes.
 *
 * If a future schedule-x release exposes a public method for this, replace
 * the body of `navigateCalendarTo` with that call and delete the cast.
 */

import { Temporal } from "temporal-polyfill";

import type { CalendarControls } from "./calendar-view";

interface ScheduleXInternalState {
  $app?: {
    calendarState?: {
      view?: { value: string };
      setView?: (view: string, date: Temporal.PlainDate) => void;
      setRange?: (date: Temporal.PlainDate) => void;
    };
  };
}

/**
 * Navigate the calendar to a specific date. Use this instead of
 * `controls.setDate()` — that alone doesn't move the visible grid.
 */
export function navigateCalendarTo(controls: CalendarControls, date: Temporal.PlainDate): void {
  controls.setDate(date);

  const calendarState = (controls as unknown as ScheduleXInternalState).$app?.calendarState;
  const currentView = calendarState?.view?.value;

  if (calendarState?.setView && currentView) {
    // setView batches _view + setRange inside Preact's batch() — atomic update.
    calendarState.setView(currentView, date);
  } else {
    // Fallback if schedule-x's internal shape ever changes.
    calendarState?.setRange?.(date);
  }
}

/** Convenience: same as `navigateCalendarTo` but accepts a JS Date. */
export function navigateCalendarToDate(controls: CalendarControls, date: Date): void {
  navigateCalendarTo(
    controls,
    Temporal.PlainDate.from({
      year: date.getFullYear(),
      month: date.getMonth() + 1,
      day: date.getDate(),
    }),
  );
}
