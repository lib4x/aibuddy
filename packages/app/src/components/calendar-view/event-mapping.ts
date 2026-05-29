import type { CalendarEventExternal } from "@schedule-x/calendar";
import { Temporal } from "temporal-polyfill";

import type { CalendarEvent } from "./types";

const DEFAULT_TIMEZONE: string = (() => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
})();

const POINT_IN_TIME_DURATION_MS = 30 * 60 * 1000;

export function toScheduleXEvent(event: CalendarEvent): CalendarEventExternal {
  const tz = event.timezone ?? DEFAULT_TIMEZONE;
  const startMs = toEpochMs(event.start);
  const endMs = event.end != null ? toEpochMs(event.end) : startMs + POINT_IN_TIME_DURATION_MS;

  return {
    id: event.id,
    title: event.title,
    description: event.description,
    start: Temporal.Instant.fromEpochMilliseconds(startMs).toZonedDateTimeISO(tz),
    end: Temporal.Instant.fromEpochMilliseconds(endMs).toZonedDateTimeISO(tz),
    // calendarId drives schedule-x's color lookup via EVENT_CALENDARS.
    calendarId: event.variant ?? "default",
    // Foreign property — schedule-x passes it through to custom tile components.
    type: event.type,
  };
}

function toEpochMs(value: number | Date): number {
  return typeof value === "number" ? value : value.getTime();
}
