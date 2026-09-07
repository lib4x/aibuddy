/**
 * Schedules — progressive master-detail.
 *
 *   /schedules       → the landing: system header + optional announcement +
 *                      your schedules (or a calm empty state) + a wavy rule +
 *                      a 2-column grid of ready-made templates. Single column.
 *   /schedules/:id   → split view: list rail (left) + the schedule panel (right).
 *   /schedules/new   → split view: list rail (left) + the create draft (right).
 *
 * Selecting a row (or a template) swaps in the right panel; it never navigates
 * away from the list. URL drives selection so refresh + deep links survive.
 */

import { useMemo, useState } from "react";
import {
  AlarmClock,
  Binoculars,
  CalendarClock,
  CalendarDays,
  Clock,
  EllipsisVertical,
  Eye,
  Inbox,
  Lightbulb,
  ListChecks,
  Loader2,
  Pause,
  Play,
  Plus,
  Search,
  Sunrise,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";

import type { CronPreset, CronPresetData, Schedule } from "@aibuddy/common";
import type { DraftScheduleInput } from "@aibuddy/common/tools/draft-schedule.tool";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { ModelSelectorLogo } from "@/components/ai-elements/model-selector";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { Skeleton } from "@/components/ui/skeleton";
import { useRunScheduleNow, useScheduleList, useToggleSchedule } from "@/hooks/queries/use-schedule";

import { getCronSummary } from "./components/cron-summary";
import { ScheduleDraftPanel, SchedulePanel } from "./schedule-panel";

type Filter = "all" | "enabled" | "paused";
type TFn = ReturnType<typeof useTranslation>["t"];

/** Ready-made starting points — clicking one opens the create draft prefilled. */
const SCHEDULE_TEMPLATES: {
  key: string;
  icon: typeof Sunrise;
  cronPreset: CronPreset;
  cronPresetData: CronPresetData;
}[] = [
  { key: "daily", icon: Sunrise, cronPreset: "daily", cronPresetData: { time: "08:00" } },
  { key: "inbox", icon: Inbox, cronPreset: "daily", cronPresetData: { time: "08:00" } },
  { key: "meeting", icon: CalendarDays, cronPreset: "daily", cronPresetData: { time: "08:00" } },
  { key: "weekly", icon: ListChecks, cronPreset: "weekly", cronPresetData: { dayOfWeek: 5, time: "16:00" } },
  { key: "content", icon: Lightbulb, cronPreset: "weekly", cronPresetData: { dayOfWeek: 1, time: "09:00" } },
  { key: "monitor", icon: Binoculars, cronPreset: "daily", cronPresetData: { time: "09:00" } },
];

export function SchedulePage() {
  const { t, i18n } = useTranslation("schedule");
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams<{ id: string }>();

  const isNew = location.pathname.endsWith("/schedules/new");
  const draft = isNew ? readDraftFromState(location.state) : null;

  const list = useScheduleList();
  const toggle = useToggleSchedule();
  const runNow = useRunScheduleNow();

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [showContinuations, setShowContinuations] = useState(false);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = (list.data ?? []).filter((s) => !q || s.name.toLowerCase().includes(q));
    const primary = all.filter((s) => s.kind !== "continuation");
    const byFilter = (s: Schedule) => (filter === "enabled" ? s.enabled : filter === "paused" ? !s.enabled : true);
    return {
      attention: primary.filter((s) => byFilter(s) && s.enabled && s.lastStatus === "failed"),
      active: primary.filter((s) => byFilter(s) && s.enabled && s.lastStatus !== "failed"),
      paused: primary.filter((s) => byFilter(s) && !s.enabled),
      continuations: all.filter((s) => s.kind === "continuation"),
    };
  }, [list.data, search, filter]);

  const selectedId = id;
  const panelActive = isNew || Boolean(id);
  const primaryCount = groups.attention.length + groups.active.length + groups.paused.length;
  const hasAny = primaryCount > 0 || groups.continuations.length > 0;

  function handleRunNow(scheduleId: string) {
    toast.promise(runNow.mutateAsync(scheduleId), {
      loading: t("list.runNowPending"),
      success: t("list.runNowSuccess"),
      error: (err: Error) => err.message || t("list.runNowError"),
    });
  }

  function openDraft(draftInput?: Partial<DraftScheduleInput>) {
    navigate("/schedules/new", draftInput ? { state: { draft: draftInput } } : undefined);
  }

  const rowProps = {
    lang: i18n.language,
    selectedId,
    onSelect: (sid: string) => navigate(`/schedules/${sid}`),
    onToggle: (sid: string, enabled: boolean) => toggle.mutate({ id: sid, enabled }),
    onRunNow: handleRunNow,
    runningId: runNow.isPending ? (runNow.variables as string) : null,
    t,
  };

  const groupsView = (
    <>
      {groups.attention.length > 0 && (
        <RailGroup label={t("list.groups.attention")} count={groups.attention.length} tone="alert">
          {groups.attention.map((s) => (
            <ScheduleRow key={s.id} schedule={s} {...rowProps} />
          ))}
        </RailGroup>
      )}
      {groups.active.length > 0 && (
        <RailGroup label={t("list.groups.active")} count={groups.active.length}>
          {groups.active.map((s) => (
            <ScheduleRow key={s.id} schedule={s} {...rowProps} />
          ))}
        </RailGroup>
      )}
      {groups.paused.length > 0 && (
        <RailGroup label={t("list.groups.paused")} count={groups.paused.length}>
          {groups.paused.map((s) => (
            <ScheduleRow key={s.id} schedule={s} {...rowProps} />
          ))}
        </RailGroup>
      )}
      {groups.continuations.length > 0 && (
        <div className="px-2">
          <button
            type="button"
            onClick={() => setShowContinuations((v) => !v)}
            className="text-muted-foreground hover:text-foreground mt-4 text-xs underline-offset-2 hover:underline"
          >
            {showContinuations
              ? t("list.hideContinuations", { count: groups.continuations.length })
              : t("list.showContinuations", { count: groups.continuations.length })}
          </button>
          {showContinuations && (
            <RailGroup label={t("list.groups.continuations")} count={groups.continuations.length}>
              {groups.continuations.map((s) => (
                <ScheduleRow key={s.id} schedule={s} {...rowProps} />
              ))}
            </RailGroup>
          )}
        </div>
      )}
    </>
  );

  // -------- Landing: nothing selected → the list is the whole view --------
  if (!panelActive) {
    return (
      <div className="flex flex-1 flex-col overflow-hidden">
        <NavPanelHeader
          left={<h1 className="text-sm font-semibold">{t("title")}</h1>}
          right={
            <>
              <div className="relative hidden sm:block">
                <Search className="text-muted-foreground/60 pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("list.searchPlaceholder")}
                  className="h-8 w-52 pl-8"
                />
              </div>
              <Button size="sm" onClick={() => openDraft()}>
                <Plus />
                {t("newSchedule")}
              </Button>
            </>
          }
        />

        <ScrollAreaShadow className="flex-1">
          <div className="px-6 py-6">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-8">
              <p className="text-muted-foreground -mt-1 text-sm">{t("intro.subtitle")}</p>

              {list.isLoading ? (
                <div className="flex flex-col gap-2 py-4">
                  <Skeleton className="h-14 w-full rounded-xl" />
                  <Skeleton className="h-14 w-full rounded-xl" />
                  <Skeleton className="h-14 w-full rounded-xl" />
                </div>
              ) : hasAny ? (
                <div>{groupsView}</div>
              ) : (
                <div className="flex flex-col items-center gap-4 py-10 text-center">
                  <AlarmClock className="text-muted-foreground/70 size-14" strokeWidth={1.25} />
                  <p className="text-muted-foreground text-sm">{t("intro.empty")}</p>
                </div>
              )}

              <WavyDivider />

              <div className="grid grid-cols-1 gap-x-8 gap-y-5 sm:grid-cols-2">
                {SCHEDULE_TEMPLATES.map(({ key, icon: Icon, cronPreset, cronPresetData }) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      openDraft({
                        name: t(`intro.templates.${key}.title`),
                        prompt: t(`intro.templates.${key}.prompt`),
                        cronPreset,
                        cronPresetData,
                      })
                    }
                    className="hover:bg-muted/50 flex items-start gap-3 rounded-lg p-2 text-left transition-colors"
                  >
                    <span className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-md">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{t(`intro.templates.${key}.title`)}</span>
                      <span className="text-muted-foreground mt-0.5 block text-xs leading-relaxed">
                        {t(`intro.templates.${key}.desc`)}
                      </span>
                      <span className="text-muted-foreground/70 mt-1.5 flex items-center gap-1 text-xs">
                        <Clock className="size-3" />
                        {getCronSummary(cronPreset, cronPresetData, t)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </ScrollAreaShadow>
      </div>
    );
  }

  // -------- Split view: a schedule is open (or being created) --------
  return (
    <div className="flex flex-1 overflow-hidden">
      <aside className="border-border/60 hidden min-h-0 w-full flex-col border-r lg:flex lg:w-2/5">
        <div className="flex flex-col gap-3 p-4">
          <div className="flex items-center justify-between">
            <h1 className="text-sm font-semibold">{t("title")}</h1>
            <Button size="sm" onClick={() => openDraft()}>
              <Plus />
              {t("newSchedule")}
            </Button>
          </div>
          <div className="relative">
            <Search className="text-muted-foreground/60 pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("list.searchPlaceholder")}
              className="pl-8"
            />
          </div>
          <SegmentedControl<Filter>
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t("list.filters.all") },
              { value: "enabled", label: t("list.filters.enabled") },
              { value: "paused", label: t("list.filters.paused") },
            ]}
          />
        </div>

        <ScrollAreaShadow className="flex-1">
          <div className="px-2 pb-4">
            {hasAny ? (
              groupsView
            ) : (
              <p className="text-muted-foreground px-3 py-8 text-center text-sm">{t("list.empty")}</p>
            )}
          </div>
        </ScrollAreaShadow>
      </aside>

      <section className="flex min-h-0 flex-1 flex-col">
        {isNew ? (
          <ScheduleDraftPanel draft={draft} />
        ) : selectedId ? (
          <SchedulePanel key={selectedId} id={selectedId} />
        ) : null}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------

/** Dashed wave rule — a soft section break between your schedules and the templates. */
function WavyDivider() {
  return (
    <svg aria-hidden className="text-border h-2.5 w-full" preserveAspectRatio="none">
      <defs>
        <pattern id="schedule-wave" width="16" height="10" patternUnits="userSpaceOnUse">
          <path d="M0 5 Q 4 0 8 5 T 16 5" fill="none" stroke="currentColor" strokeWidth="1" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#schedule-wave)" />
    </svg>
  );
}

function RailGroup({
  label,
  count,
  tone = "default",
  children,
}: {
  label: string;
  count: number;
  tone?: "default" | "alert";
  children: React.ReactNode;
}) {
  return (
    <section className="mt-3 first:mt-1">
      <div className="mb-1 flex items-center gap-2 px-3">
        <span
          className={cn(
            "text-xs font-semibold tracking-wider uppercase",
            tone === "alert" ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {label}
        </span>
        <span
          className={cn(
            "rounded-full px-1.5 text-xs font-semibold tabular-nums",
            tone === "alert" ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground",
          )}
        >
          {count}
        </span>
      </div>
      <ul>{children}</ul>
    </section>
  );
}

function ScheduleRow({
  schedule: s,
  lang,
  selectedId,
  onSelect,
  onToggle,
  onRunNow,
  runningId,
  t,
}: {
  schedule: Schedule;
  lang: string;
  selectedId: string | undefined;
  onSelect: (id: string) => void;
  onToggle: (id: string, enabled: boolean) => void;
  onRunNow: (id: string) => void;
  runningId: string | null;
  t: TFn;
}) {
  const selected = s.id === selectedId;
  return (
    <li
      className={cn(
        "group flex items-center gap-2.5 rounded-xl px-2.5 py-2 transition-colors",
        selected ? "bg-muted" : "hover:bg-muted/50",
      )}
    >
      <RowGlyph schedule={s} />
      <button type="button" className="min-w-0 flex-1 cursor-pointer text-left" onClick={() => onSelect(s.id)}>
        <div className={cn("truncate text-sm font-medium", !s.enabled && "text-muted-foreground")}>{s.name}</div>
        <div className="text-muted-foreground mt-0.5 flex items-center gap-1.5 truncate text-xs">
          {s.modelSlug ? (
            <>
              <ModelSelectorLogo className="size-3 shrink-0" provider={s.modelProvider ?? "platform"} />
              <span className="truncate">{getCronSummary(s.cronPreset, s.cronPresetData ?? {}, t)}</span>
            </>
          ) : (
            <span className="truncate">{getCronSummary(s.cronPreset, s.cronPresetData ?? {}, t)}</span>
          )}
        </div>
      </button>

      <div className="shrink-0 text-right">
        {s.enabled ? (
          <div className="text-muted-foreground text-xs tabular-nums group-hover:hidden">
            {formatRelativeTime(s.nextRunAt, lang)}
          </div>
        ) : (
          <div className="text-muted-foreground/50 text-xs group-hover:hidden">—</div>
        )}
        <div className="text-muted-foreground/50 hidden items-center gap-0.5 group-hover:flex">
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={runningId != null}
            onClick={() => onRunNow(s.id)}
            aria-label={t("list.runNow")}
          >
            {runningId === s.id ? <Loader2 className="animate-spin" /> : <Play />}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost">
                <EllipsisVertical />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={() => onToggle(s.id, !s.enabled)}>
                {s.enabled ? (
                  <>
                    <Pause /> {t("list.pause")}
                  </>
                ) : (
                  <>
                    <Play /> {t("list.enable")}
                  </>
                )}
              </DropdownMenuItem>
              {s.lastTaskId && (
                <DropdownMenuItem asChild>
                  <Link to={`/tasks/${s.lastTaskId}`}>
                    <Eye /> {t("list.openLastTask")}
                  </Link>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </li>
  );
}

/** Small status glyph on the row's left: alert / active / paused. */
function RowGlyph({ schedule: s }: { schedule: Schedule }) {
  const base = "flex size-6 shrink-0 items-center justify-center rounded-full";
  if (!s.enabled) {
    return (
      <span className={cn(base, "bg-muted text-muted-foreground")}>
        <Pause className="size-3" />
      </span>
    );
  }
  if (s.lastStatus === "failed") {
    return (
      <span className={cn(base, "bg-destructive/10 text-destructive")}>
        <CalendarClock className="size-3.5" />
      </span>
    );
  }
  return (
    <span className={cn(base, "bg-emerald-500/10 text-emerald-600")}>
      <Play className="size-3" />
    </span>
  );
}

// ---------------------------------------------------------------------------

/**
 * Reads `location.state.draft` when the user arrives from a `draft_schedule`
 * HITL card's "full edit" button — prefills the draft panel with the proposal.
 */
function readDraftFromState(state: unknown): DraftScheduleInput | null {
  if (!state || typeof state !== "object") return null;
  const d = (state as { draft?: unknown }).draft;
  if (!d || typeof d !== "object") return null;
  return d as DraftScheduleInput;
}
