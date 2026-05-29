/**
 * Project-facing calendar event shape — domain-agnostic.
 *
 * Times are unix ms or `Date`; the wrapper converts to `Temporal.ZonedDateTime`
 * for Schedule-X internally. Consumers should never import schedule-x types.
 */
export interface CalendarEvent {
  id: string;
  title: string;
  /** Start time (unix ms or Date). */
  start: number | Date;
  /** End time. Defaults to `start + 30 min` if omitted — useful for point-in-time triggers. */
  end?: number | Date;
  description?: string;
  /** IANA timezone (e.g. "Asia/Shanghai"). Defaults to the browser's resolved zone. */
  timezone?: string;
  /** Semantic color binding — drives schedule-x's calendarId / EVENT_CALENDARS lookup. */
  variant?: CalendarEventVariant;
  /** Semantic type — drives the icon shown on the event tile. */
  type?: UserEventType;
}

/**
 * Color presets. "default" is the project primary; the rest map to project
 * `--token-{name}-500` tokens. "destructive" is reserved for failure surfaces
 * (e.g. a schedule whose last run failed) — don't expose it in user pickers.
 */
export type CalendarEventVariant = "default" | "green" | "amber" | "red" | "purple" | "gray" | "destructive" | "info";

/** Variants safe to offer in the user-facing color picker. */
export const USER_EVENT_VARIANTS = ["default", "green", "amber", "red", "purple", "gray"] as const;
export type UserEventVariant = (typeof USER_EVENT_VARIANTS)[number];

/**
 * Event type — a semantic category that's orthogonal to color. Picked at
 * event creation, stored on the event, and (eventually) shown next to the
 * title with a type-specific icon.
 */
export const USER_EVENT_TYPES = ["meeting", "reminder", "agenda"] as const;
export type UserEventType = (typeof USER_EVENT_TYPES)[number];

export type CalendarViewName = "month-grid" | "week" | "day" | "month-agenda";
