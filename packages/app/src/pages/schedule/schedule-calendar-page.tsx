import { useMemo } from "react";
import { Calendar as CalendarIcon, List, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";

import { CalendarView, type CalendarEvent } from "@/components/calendar-view";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { useScheduleList } from "@/hooks/queries/use-schedule";

import { getCronSummary } from "./components/cron-summary";

export function ScheduleCalendarPage() {
  const { t } = useTranslation("schedule");
  const navigate = useNavigate();
  const list = useScheduleList();

  const events = useMemo<CalendarEvent[]>(() => {
    const schedules = list.data ?? [];
    return schedules
      .filter((s) => s.enabled && s.kind !== "continuation" && Number.isFinite(s.nextRunAt))
      .map((s) => ({
        id: s.id,
        title: s.name,
        description: getCronSummary(s.cronPreset, s.cronPresetData ?? {}, t),
        start: s.nextRunAt,
        timezone: s.timezone,
        variant: s.lastStatus === "failed" ? ("destructive" as const) : ("default" as const),
      }));
  }, [list.data, t]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={<h1 className="text-sm font-semibold">{t("title")}</h1>}
        right={
          <div className="flex items-center gap-1">
            <Button size="sm" variant="ghost" asChild>
              <Link to="/schedules">
                <List />
                {t("view.list")}
              </Link>
            </Button>
            <Button size="sm" onClick={() => navigate("/schedules/new")}>
              <Plus />
              {t("newSchedule")}
            </Button>
          </div>
        }
      />

      {list.isLoading ? (
        <div className="flex-1 p-6">
          <Skeleton className="h-full w-full" />
        </div>
      ) : events.length === 0 ? (
        <Empty className="flex-1">
          <CalendarIcon className="text-muted-foreground size-10" />
          <div className="text-muted-foreground text-sm">{t("calendar.empty")}</div>
          <Button onClick={() => navigate("/schedules/new")}>
            <Plus />
            {t("newSchedule")}
          </Button>
        </Empty>
      ) : (
        <CalendarView
          events={events}
          views={["month-grid", "week", "day"]}
          onEventClick={(event) => navigate(`/schedules/${event.id}`)}
        />
      )}
    </div>
  );
}
