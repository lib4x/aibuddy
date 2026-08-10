/**
 * Calendar events created by the user from the Calendar page.
 *
 * SPIKE storage: client-only, persisted to localStorage so the demo survives
 * a refresh. This will be replaced by a real `Event` entity going through
 * Phases 1-8 (common types → backend service → server PG + desktop SQLite +
 * contract + hooks). When that lands, swap this hook out for `useEventList()`
 * / `useCreateEvent()` and delete this file.
 *
 * Schedule fires are NOT stored here — they're read from useScheduleList()
 * and merged into the display list at the page level. Two separate sources;
 * the calendar UI is agnostic.
 */

import { nanoid } from "nanoid";
import { create } from "zustand";
import { useShallow } from "zustand/react/shallow";

import type { UserEventType, UserEventVariant } from "@/components/calendar-view";

// ============================================================================
// Schema
// ============================================================================

const SCHEMA_VERSION = 1;

export interface UserCalendarEvent {
  id: string;
  title: string;
  /** Unix ms. */
  start: number;
  /** Unix ms. */
  end: number;
  description?: string;
  /** Display color preset; defaults to "default" (project primary). */
  variant?: UserEventVariant;
  /** Semantic type; defaults to "meeting". */
  type?: UserEventType;
  createdAt: number;
}

interface CalendarEventStateV1 {
  __v: 1;
  events: UserCalendarEvent[];
}

const DEFAULT_STATE: CalendarEventStateV1 = {
  __v: SCHEMA_VERSION,
  events: [],
};

// ============================================================================
// localStorage I/O
// ============================================================================

const STORAGE_KEY = "aibuddy:calendar-events";

function loadEvents(): CalendarEventStateV1 {
  if (typeof window === "undefined") return DEFAULT_STATE;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<CalendarEventStateV1> | null;
    if (!parsed || parsed.__v !== SCHEMA_VERSION || !Array.isArray(parsed.events)) {
      return DEFAULT_STATE;
    }
    return { __v: SCHEMA_VERSION, events: parsed.events as UserCalendarEvent[] };
  } catch {
    return DEFAULT_STATE;
  }
}

function persistEvents(state: CalendarEventStateV1): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // quota / private mode — silent, in-memory state still works.
  }
}

// ============================================================================
// Store
// ============================================================================

export interface NewEventInput {
  title: string;
  start: number;
  end: number;
  description?: string;
  variant?: UserEventVariant;
  type?: UserEventType;
}

interface CalendarEventState extends CalendarEventStateV1 {
  addEvent: (input: NewEventInput) => UserCalendarEvent;
  updateEvent: (id: string, patch: Partial<NewEventInput>) => void;
  removeEvent: (id: string) => void;
}

export const useCalendarEventStore = create<CalendarEventState>((set) => ({
  ...loadEvents(),

  addEvent: (input) => {
    const event: UserCalendarEvent = {
      id: nanoid(),
      title: input.title,
      start: input.start,
      end: input.end,
      description: input.description,
      variant: input.variant ?? "default",
      type: input.type ?? "meeting",
      createdAt: Date.now(),
    };
    set((state) => {
      const next: CalendarEventStateV1 = {
        __v: SCHEMA_VERSION,
        events: [...state.events, event],
      };
      persistEvents(next);
      return next;
    });
    return event;
  },

  updateEvent: (id, patch) =>
    set((state) => {
      const next: CalendarEventStateV1 = {
        __v: SCHEMA_VERSION,
        events: state.events.map((e) => (e.id === id ? { ...e, ...patch } : e)),
      };
      persistEvents(next);
      return next;
    }),

  removeEvent: (id) =>
    set((state) => {
      const next: CalendarEventStateV1 = {
        __v: SCHEMA_VERSION,
        events: state.events.filter((e) => e.id !== id),
      };
      persistEvents(next);
      return next;
    }),
}));

// ============================================================================
// Cross-tab sync
// ============================================================================

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key !== STORAGE_KEY || e.newValue === null) return;
    try {
      const parsed = JSON.parse(e.newValue) as CalendarEventStateV1 | null;
      if (parsed?.__v === SCHEMA_VERSION && Array.isArray(parsed.events)) {
        useCalendarEventStore.setState({ __v: parsed.__v, events: parsed.events });
      }
    } catch {
      // ignore malformed payloads from other tabs
    }
  });
}

// ============================================================================
// Atomic hooks
// ============================================================================

export const useUserEvents = (): UserCalendarEvent[] => useCalendarEventStore((s) => s.events);

export const useCalendarEventActions = () =>
  useCalendarEventStore(
    useShallow((s) => ({
      addEvent: s.addEvent,
      updateEvent: s.updateEvent,
      removeEvent: s.removeEvent,
    })),
  );
