import { useState } from "react";
import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { navigateCalendarToDate, type CalendarControls } from "@/components/calendar-view";

import { MiniMonthPicker } from "./mini-month-picker";

export interface CalendarSidebarProps {
  controls: CalendarControls;
  /** Surfaced next to the source name so the operator knows the source has data. */
  scheduleCount: number;
  /** Surfaced next to "My events" for the user-created event source. */
  userEventCount: number;
  schedulesVisible: boolean;
  onSchedulesVisibleChange: (visible: boolean) => void;
  userEventsVisible: boolean;
  onUserEventsVisibleChange: (visible: boolean) => void;
}

/**
 * L2 sidebar for the Calendar module.
 *
 * Mini month picker drives the main calendar via `controls.setDate()`.
 * "My calendars" lists each event source separately — schedules are
 * display-only (read from useScheduleList), user events are first-class
 * (own store, full CRUD). Each toggle filters its source out of the grid.
 */
export function CalendarSidebar({
  controls,
  scheduleCount,
  userEventCount,
  schedulesVisible,
  onSchedulesVisibleChange,
  userEventsVisible,
  onUserEventsVisibleChange,
}: CalendarSidebarProps) {
  const { t } = useTranslation("calendar");
  const [selected, setSelected] = useState<Date>(() => new Date());

  const handleSelect = (date: Date) => {
    setSelected(date);
    navigateCalendarToDate(controls, date);
  };

  return (
    <aside className="bg-sidebar text-sidebar-foreground flex h-full w-72 shrink-0 flex-col overflow-hidden">
      <div className="flex h-14 shrink-0 items-center px-4">
        <span className="text-sm font-semibold">{t("title")}</span>
      </div>

      <div className="flex-1 space-y-2 overflow-y-auto pb-3">
        <MiniMonthPicker selected={selected} onSelect={handleSelect} />

        <div className="border-sidebar-border/60 mx-3 my-2 border-t" />

        <div className="px-2">
          <div className="text-sidebar-foreground mb-1.5 px-2.5 text-sm font-semibold">{t("sidebar.myCalendars")}</div>

          <SourceToggle
            checked={userEventsVisible}
            onChange={onUserEventsVisibleChange}
            label={t("sidebar.sourceEvents")}
            count={userEventCount}
            color="primary"
          />
          <SourceToggle
            checked={schedulesVisible}
            onChange={onSchedulesVisibleChange}
            label={t("sidebar.sourceSchedules")}
            count={scheduleCount}
            color="muted"
          />
        </div>
      </div>
    </aside>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function SourceToggle({
  checked,
  onChange,
  label,
  count,
  color,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  count: number;
  color: "primary" | "muted";
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="hover:bg-sidebar-accent flex w-full items-center gap-3 rounded-md px-2.5 py-2 text-sm transition-colors"
    >
      <span
        className={cn(
          "flex size-4 shrink-0 items-center justify-center rounded-[3px] border-2 transition-colors",
          color === "primary" ? "border-primary" : "border-muted-foreground/50",
          checked && color === "primary" && "bg-primary",
          checked && color === "muted" && "bg-muted-foreground/60 border-muted-foreground/60",
        )}
      >
        {checked && <Check className="text-primary-foreground size-3" strokeWidth={3.5} />}
      </span>
      <span className="flex-1 truncate text-left">{label}</span>
      {count > 0 && (
        <span className="text-muted-foreground bg-muted rounded px-1.5 py-0.5 text-xs tabular-nums">{count}</span>
      )}
    </button>
  );
}
