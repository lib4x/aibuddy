import { useCallback, useMemo, useState } from "react";
import { createCalendarControlsPlugin } from "@schedule-x/calendar-controls";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import {
  CalendarView,
  USER_EVENT_VARIANTS,
  type CalendarEvent,
  type CalendarViewName,
  type UserEventVariant,
} from "@/components/calendar-view";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { useScheduleList } from "@/hooks/queries/use-schedule";
import { useUserEvents } from "@/stores/calendar-event-store";

import { getCronSummary } from "../schedule/components/cron-summary";
import { EVENT_SOURCES, type EventSource } from "./components/calendar-filter-menu";
import { CalendarSidebar } from "./components/calendar-sidebar";
import { CalendarToolbar } from "./components/calendar-toolbar";
import { EventDialog } from "./components/event-dialog";

const DEFAULT_VIEW: CalendarViewName = "week";
const EVENT_ID_PREFIX = "event-";
const SCHEDULE_ID_PREFIX = "schedule-";

/**
 * Standalone calendar module.
 *
 * Two independent event sources merged at the display layer:
 *   - User-created events from the calendar store (full CRUD, owned by the
 *     calendar feature).
 *   - Schedule fires from useScheduleList (read-only projection — schedules
 *     are their own feature, surfaced here for visibility).
 *
 * Clicks:
 *   - Empty cell → open EventDialog in create mode with that time pre-filled.
 *   - User event → open EventDialog in edit mode (pre-fill + delete button).
 *   - Schedule fire → navigate to the schedule's own detail page (schedules
 *     have their own editor; this calendar only shows them).
 */
export function CalendarPage() {
  const { t } = useTranslation("calendar");
  const { t: tSchedule } = useTranslation("schedule");
  const navigate = useNavigate();
  const scheduleList = useScheduleList();
  const userEvents = useUserEvents();

  const [controls] = useState(() => createCalendarControlsPlugin());
  const [activeView, setActiveView] = useState<CalendarViewName>(DEFAULT_VIEW);

  // Dialog state: when editingId is set we're editing that event; when null
  // and dialogOpen is true we're in create mode (initialStart pre-fills time).
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogInitialStart, setDialogInitialStart] = useState<Date | undefined>(undefined);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Two-dimensional filter — both surfaces share the same state. The L2
  // sidebar's "My calendars" section and the toolbar's filter dropdown both
  // read/write through these setters.
  //   Source axis: which event sources (user events vs schedule fires).
  //   Variant axis: which user-event color categories.
  const [visibleSources, setVisibleSources] = useState<Set<EventSource>>(() => new Set(EVENT_SOURCES));
  const [visibleVariants, setVisibleVariants] = useState<Set<UserEventVariant>>(() => new Set(USER_EVENT_VARIANTS));

  const toggleSource = useCallback((source: EventSource) => {
    setVisibleSources((prev) => {
      const next = new Set(prev);
      if (next.has(source)) next.delete(source);
      else next.add(source);
      return next;
    });
  }, []);

  const toggleVariant = useCallback((variant: UserEventVariant) => {
    setVisibleVariants((prev) => {
      const next = new Set(prev);
      if (next.has(variant)) next.delete(variant);
      else next.add(variant);
      return next;
    });
  }, []);

  const setAllSources = useCallback((all: boolean) => {
    setVisibleSources(all ? new Set(EVENT_SOURCES) : new Set());
  }, []);

  const setAllVariants = useCallback((all: boolean) => {
    setVisibleVariants(all ? new Set(USER_EVENT_VARIANTS) : new Set());
  }, []);

  const clearFilter = useCallback(() => {
    setVisibleSources(new Set(EVENT_SOURCES));
    setVisibleVariants(new Set(USER_EVENT_VARIANTS));
  }, []);

  const events = useMemo<CalendarEvent[]>(() => {
    const merged: CalendarEvent[] = [];

    // ID prefixes use "-" not ":" — schedule-x validates event ids against CSS
    // identifier rules (must work with document.querySelector). Colon is a
    // pseudo-class char and is rejected. Underscore/dash are both safe; we use
    // dash for readability. The original id (nanoid/uuid) may itself contain
    // dashes — that's fine, the click handler just slices the fixed prefix.
    if (visibleSources.has("events")) {
      for (const e of userEvents) {
        const variant = e.variant ?? "default";
        if (!visibleVariants.has(variant)) continue;
        merged.push({
          id: `${EVENT_ID_PREFIX}${e.id}`,
          title: e.title,
          description: e.description,
          start: e.start,
          end: e.end,
          variant,
          type: e.type ?? "meeting",
        });
      }
    }

    if (visibleSources.has("schedules")) {
      const schedules = scheduleList.data ?? [];
      for (const s of schedules) {
        if (!s.enabled || s.kind === "continuation" || !Number.isFinite(s.nextRunAt)) continue;
        merged.push({
          id: `${SCHEDULE_ID_PREFIX}${s.id}`,
          title: s.name,
          description: getCronSummary(s.cronPreset, s.cronPresetData ?? {}, tSchedule),
          start: s.nextRunAt,
          timezone: s.timezone,
          // Schedules visually distinguished: failed = destructive; the rest
          // share an info-style accent so user events stay the "primary" color
          // and schedule fires are clearly a separate source.
          variant: s.lastStatus === "failed" ? "destructive" : "info",
        });
      }
    }

    return merged;
  }, [userEvents, visibleSources, visibleVariants, scheduleList.data, tSchedule]);

  // Toolbar click → drive schedule-x. The resulting view change flows back into
  // `activeView` via CalendarView's onActiveViewChange (schedule-x's view signal
  // is the single source of truth), so we don't set it here.
  const handleViewChange = useCallback(
    (view: CalendarViewName) => {
      controls.setView(view);
    },
    [controls],
  );

  const openCreate = useCallback(
    (start?: Date) => {
      // Block create on past time-slot clicks. Toolbar new-event (start = undefined)
      // always allowed since the dialog defaults to current time. Day-granularity
      // would feel wrong for week/day views where users click specific times;
      // strict minute-level "before now" is the right cut-off.
      if (start && start.getTime() < Date.now()) {
        toast.error(t("dialog.errors.cannotCreatePast"));
        return;
      }
      setEditingId(null);
      setDialogInitialStart(start);
      setDialogOpen(true);
    },
    [t],
  );

  const openEdit = useCallback((id: string) => {
    setEditingId(id);
    setDialogInitialStart(undefined);
    setDialogOpen(true);
  }, []);

  const handleEventClick = useCallback(
    (event: CalendarEvent) => {
      if (event.id.startsWith(SCHEDULE_ID_PREFIX)) {
        navigate(`/schedules/${event.id.slice(SCHEDULE_ID_PREFIX.length)}`);
        return;
      }
      if (event.id.startsWith(EVENT_ID_PREFIX)) {
        openEdit(event.id.slice(EVENT_ID_PREFIX.length));
      }
    },
    [navigate, openEdit],
  );

  // Resolve the editing event from the store (refreshes when userEvents updates).
  const editingEvent = useMemo(
    () => (editingId ? userEvents.find((e) => e.id === editingId) : undefined),
    [editingId, userEvents],
  );

  // Read-only when the event has already ended. Ongoing events (started but
  // not yet ended) stay editable — a user might want to extend a meeting
  // that's currently in progress.
  const editingReadOnly = editingEvent ? editingEvent.end < Date.now() : false;

  return (
    <div className="flex flex-1 overflow-hidden">
      <CalendarSidebar
        controls={controls}
        scheduleCount={scheduleList.data?.filter((s) => s.enabled && s.kind !== "continuation").length ?? 0}
        userEventCount={userEvents.length}
        schedulesVisible={visibleSources.has("schedules")}
        onSchedulesVisibleChange={(visible) => {
          if (visible !== visibleSources.has("schedules")) toggleSource("schedules");
        }}
        userEventsVisible={visibleSources.has("events")}
        onUserEventsVisibleChange={(visible) => {
          if (visible !== visibleSources.has("events")) toggleSource("events");
        }}
      />

      <div className="flex flex-1 flex-col overflow-hidden">
        <NavPanelHeader
          left={
            <CalendarToolbar
              activeView={activeView}
              onViewChange={handleViewChange}
              onNewEvent={() => openCreate()}
              visibleSources={visibleSources}
              onToggleSource={toggleSource}
              onSetAllSources={setAllSources}
              visibleVariants={visibleVariants}
              onToggleVariant={toggleVariant}
              onSetAllVariants={setAllVariants}
              onClearFilter={clearFilter}
            />
          }
        />

        <CalendarView
          events={events}
          views={["week", "day", "month-grid", "month-agenda"]}
          defaultView={DEFAULT_VIEW}
          activeView={activeView}
          onActiveViewChange={setActiveView}
          controls={controls}
          onEventClick={handleEventClick}
          onClickEmpty={openCreate}
        />
      </div>

      <EventDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        event={editingEvent}
        initialStart={dialogInitialStart}
        readOnly={editingReadOnly}
      />
    </div>
  );
}
