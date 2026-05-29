import { Bell, ClipboardList, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { UserEventType } from "./types";

/**
 * Schedule-X event-tile renderers. Take over the default rendering so we can:
 * 1. Inject a type icon (meeting / reminder / agenda) next to the title.
 * 2. Tighten typography to match shadcn's text-xs / text-2xs scale.
 * 3. Vary content density per view (month/week-compact = single line,
 *    week/day-tall = title row + time row).
 *
 * Schedule-X passes calendarEvent (CalendarEventInternal) to each component.
 * Foreign properties we set in toScheduleXEvent (e.g. `type`) come through too.
 *
 * IMPORTANT: schedule-x explicitly sets backgroundColor/borderInlineStart to
 * `undefined` on the outer wrapper when a customComponent is used (it assumes
 * you're taking over visuals entirely). To keep the colored background + left
 * accent bar we want, our tile root applies those styles itself using the
 * same CSS vars schedule-x would have used: `--sx-color-{name}-container`
 * (background) and `--sx-color-{name}` (left bar). The vars come from the
 * EVENT_CALENDARS registry in calendar-view.tsx.
 */

const TYPE_ICON: Record<UserEventType, LucideIcon> = {
  meeting: Users,
  reminder: Bell,
  agenda: ClipboardList,
};

interface ScheduleXEvent {
  title?: string;
  start: { hour?: number; minute?: number; epochMilliseconds?: number };
  end: { hour?: number; minute?: number; epochMilliseconds?: number };
  type?: UserEventType;
  /**
   * Calendar key registered in EVENT_CALENDARS. By project convention,
   * `calendarId === colorName`, so we can plug it directly into the
   * `--sx-color-{name}-*` CSS vars schedule-x registers on <html>.
   *
   * NOTE: schedule-x passes us the EXTERNAL event (via `_getExternalEvent()`),
   * which does NOT include the internal `_color` getter. Use `calendarId`,
   * not `_color`.
   */
  calendarId?: string;
}

interface EventTileProps {
  calendarEvent: ScheduleXEvent;
}

/** Background + left accent bar styles, keyed off the event's resolved color. */
function getTileStyle(color: string): React.CSSProperties {
  return {
    backgroundColor: `var(--sx-color-${color}-container)`,
    borderLeft: `3px solid var(--sx-color-${color})`,
  };
}

// ---------------------------------------------------------------------------
// MonthGridEvent — single horizontal row in the month grid.
// ---------------------------------------------------------------------------
export function MonthGridEventTile({ calendarEvent }: EventTileProps) {
  const color = calendarEvent.calendarId ?? "default";
  const Icon = calendarEvent.type ? TYPE_ICON[calendarEvent.type] : null;
  return (
    <div className="flex h-full min-w-0 items-center gap-1 rounded-[inherit] px-1.5 py-0.5" style={getTileStyle(color)}>
      {Icon && <Icon className="size-3 shrink-0 opacity-70" />}
      <span className="truncate text-xs">{calendarEvent.title ?? ""}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// DateGridEvent — all-day events in week/day view. Same shape as month.
// ---------------------------------------------------------------------------
export function DateGridEventTile({ calendarEvent }: EventTileProps) {
  return <MonthGridEventTile calendarEvent={calendarEvent} />;
}

// ---------------------------------------------------------------------------
// TimeGridEvent — variable-height tiles inside the week/day time grid.
// Compact layout (single line w/ start time) for events < 45 min; otherwise
// two-line layout with title row + time range row.
// ---------------------------------------------------------------------------
export function TimeGridEventTile({ calendarEvent }: EventTileProps) {
  const color = calendarEvent.calendarId ?? "default";
  const Icon = calendarEvent.type ? TYPE_ICON[calendarEvent.type] : null;
  const startMs = calendarEvent.start.epochMilliseconds ?? 0;
  const endMs = calendarEvent.end.epochMilliseconds ?? startMs;
  const durationMin = (endMs - startMs) / 60000;
  const isCompact = durationMin < 45;
  const tileStyle = getTileStyle(color);

  if (isCompact) {
    return (
      <div className={cn("flex h-full min-w-0 items-center gap-1 rounded-[inherit] px-1.5 py-0.5")} style={tileStyle}>
        {Icon && <Icon className="size-3 shrink-0 opacity-70" />}
        <span className="truncate text-xs leading-tight font-medium">{calendarEvent.title ?? ""}</span>
        <span className="text-muted-foreground text-2xs ml-auto shrink-0 tabular-nums">{formatTime(startMs)}</span>
      </div>
    );
  }

  return (
    <div className="flex h-full min-w-0 flex-col gap-0.5 rounded-[inherit] px-1.5 py-1" style={tileStyle}>
      <div className="flex min-w-0 items-center gap-1">
        {Icon && <Icon className="size-3 shrink-0 opacity-70" />}
        <span className="truncate text-xs leading-tight font-medium">{calendarEvent.title ?? ""}</span>
      </div>
      <div className="text-muted-foreground text-2xs tabular-nums">{formatTimeRange(startMs, endMs)}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTime(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatTimeRange(startMs: number, endMs: number): string {
  return `${formatTime(startMs)} – ${formatTime(endMs)}`;
}

function pad(n: number): string {
  return n.toString().padStart(2, "0");
}
