import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import type { TFunction } from "i18next";
import { Loader2, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { DEFAULT_PAGE_SIZE, Pagination, TablePaginationFooter } from "@aibuddy/app/components/pagination";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@aibuddy/app/components/ui/dialog";
import { Input } from "@aibuddy/app/components/ui/input";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { Textarea } from "@aibuddy/app/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@aibuddy/app/components/ui/tooltip";
import { cn } from "@aibuddy/app/lib/utils";
import type {
  AdminScheduleListItem,
  AdminSchedulesQuery,
  AdminScheduleStats,
} from "@aibuddy/web-admin/contracts/admin.contract";
import {
  useAdminForceDisableSchedule,
  useAdminSchedules,
  useAdminScheduleStats,
} from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { RunsByDayChart } from "./components/runs-by-day-chart";

// ---------------------------------------------------------------------------
// Filter tabs
// ---------------------------------------------------------------------------

type FilterId = "all" | "enabled" | "failing" | "stuck" | "continuation";

interface FilterDef {
  id: FilterId;
  i18nKey: string;
  toQuery: (q: AdminSchedulesQuery) => AdminSchedulesQuery;
  statKey?: keyof AdminScheduleStats;
}

const FILTERS: FilterDef[] = [
  { id: "all", i18nKey: "schedules.filter.all", toQuery: (q) => q, statKey: "total" },
  { id: "enabled", i18nKey: "schedules.filter.enabled", toQuery: (q) => ({ ...q, enabled: true }), statKey: "enabled" },
  {
    id: "failing",
    i18nKey: "schedules.filter.failing",
    toQuery: (q) => ({ ...q, status: "failed" }),
    statKey: "failing",
  },
  {
    id: "stuck",
    i18nKey: "schedules.filter.stuck",
    toQuery: (q) => ({ ...q, stuck: true }),
    statKey: "stuck",
  },
  {
    id: "continuation",
    i18nKey: "schedules.filter.continuation",
    toQuery: (q) => ({ ...q, kind: "continuation" }),
    statKey: "continuation",
  },
];

// ---------------------------------------------------------------------------
// Stat cards
// ---------------------------------------------------------------------------

const STAT_CARDS: Array<{
  key: keyof AdminScheduleStats;
  i18nKey: string;
  icon: string;
  color: string;
  bg: string;
  emphasizeWhen?: (v: number) => boolean;
}> = [
  {
    key: "total",
    i18nKey: "schedules.stats.total",
    icon: "mdi:calendar-clock-outline",
    color: "text-blue-500",
    bg: "bg-blue-500/10",
  },
  {
    key: "enabled",
    i18nKey: "schedules.stats.enabled",
    icon: "mdi:play-circle-outline",
    color: "text-emerald-500",
    bg: "bg-emerald-500/10",
  },
  {
    key: "disabled",
    i18nKey: "schedules.stats.disabled",
    icon: "mdi:pause-circle-outline",
    color: "text-muted-foreground",
    bg: "bg-muted",
  },
  {
    key: "failing",
    i18nKey: "schedules.stats.failing",
    icon: "mdi:alert-circle-outline",
    color: "text-amber-500",
    bg: "bg-amber-500/10",
    emphasizeWhen: (v) => v > 0,
  },
  {
    key: "stuck",
    i18nKey: "schedules.stats.stuck",
    icon: "mdi:clock-alert-outline",
    color: "text-rose-500",
    bg: "bg-rose-500/10",
    emphasizeWhen: (v) => v > 0,
  },
  {
    key: "continuation",
    i18nKey: "schedules.stats.continuation",
    icon: "mdi:debug-step-over",
    color: "text-violet-500",
    bg: "bg-violet-500/10",
  },
];

function StatsGrid({ stats, loading }: { stats: AdminScheduleStats | undefined; loading: boolean }) {
  const { t } = useTranslation("admin");
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
      {STAT_CARDS.map((c) => {
        const v = stats?.[c.key] ?? 0;
        const emphasize = !loading && c.emphasizeWhen?.(v);
        return (
          <div
            key={c.key}
            className={cn(
              "border-border flex items-center gap-3 rounded-xl border p-4",
              emphasize && "ring-1 ring-current/50",
            )}
          >
            <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-md", c.bg)}>
              <Icon icon={c.icon} className={cn("size-5", c.color)} />
            </div>
            <div className="min-w-0">
              <p className="text-foreground text-lg leading-tight font-semibold">
                {loading ? <Skeleton className="h-5 w-10" /> : v}
              </p>
              <p className="text-muted-foreground text-xs">{t(c.i18nKey)}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status badge
// ---------------------------------------------------------------------------

function StatusBadge({ status }: { status: AdminScheduleListItem["lastStatus"] }) {
  const { t } = useTranslation("admin");
  if (!status) return <span className="text-muted-foreground text-xs">—</span>;
  const variant: "default" | "destructive" | "secondary" =
    status === "success" ? "default" : status === "failed" ? "destructive" : "secondary";
  return (
    <Badge variant={variant} className="text-xs">
      {t(`schedules.status.${status}`)}
    </Badge>
  );
}

// ---------------------------------------------------------------------------
// Cron preview helper — reuses the localized phrases from `schedule` namespace
// (defined in @aibuddy/app/pages/schedule/components/cron-summary.ts) by parsing the
// raw cron expression and dispatching to the same i18n keys. Falls back to
// the raw expression when fields don't fit a recognized preset shape.
// ---------------------------------------------------------------------------

function formatCron(item: AdminScheduleListItem, t: TFunction): string {
  const parts = item.cronExpr.trim().split(/\s+/);
  if (parts.length !== 5) return item.cronExpr;
  const [m, h, dom, , dow] = parts;
  if (item.cronPreset === "interval" && /^\*\/\d+$/.test(m)) {
    return t("schedule:cron.summary.interval", { n: Number(m.slice(2)) });
  }
  if (item.cronPreset === "hourly" && /^\d+$/.test(m)) {
    return t("schedule:cron.summary.hourly", { minute: Number(m) });
  }
  if (/^\d+$/.test(m) && /^\d+$/.test(h)) {
    const time = `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
    if (item.cronPreset === "daily") return t("schedule:cron.summary.daily", { time });
    if (item.cronPreset === "weekly" && /^\d+$/.test(dow)) {
      return t("schedule:cron.summary.weekly", {
        day: t(`schedule:weekday.${Number(dow)}`),
        time,
      });
    }
    if (item.cronPreset === "monthly" && /^\d+$/.test(dom)) {
      return t("schedule:cron.summary.monthly", { day: Number(dom), time });
    }
  }
  return item.cronExpr;
}

function formatTime(ms: number, lang: string, tz: string): string {
  return new Intl.DateTimeFormat(lang, { dateStyle: "short", timeStyle: "short", timeZone: tz }).format(new Date(ms));
}

// ---------------------------------------------------------------------------
// Force-disable confirmation dialog
// ---------------------------------------------------------------------------

function ForceDisableDialog({ target, onClose }: { target: AdminScheduleListItem | null; onClose: () => void }) {
  const { t } = useTranslation("admin");
  const force = useAdminForceDisableSchedule();
  const [reason, setReason] = useState("");

  if (!target) return null;

  function submit() {
    if (!target) return;
    force.mutate({ id: target.id, reason: reason.trim() || undefined }, { onSuccess: () => onClose() });
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("schedules.forceDisable.title")}</DialogTitle>
          <DialogDescription>{t("schedules.forceDisable.description", { name: target.name })}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">
            {t("schedules.forceDisable.owner")}: {target.user?.email ?? "—"}
          </p>
          <Textarea
            placeholder={t("schedules.forceDisable.reasonPlaceholder")}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={3}
            maxLength={500}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={force.isPending}>
            {t("schedules.forceDisable.cancel")}
          </Button>
          <Button variant="destructive" onClick={submit} disabled={force.isPending}>
            {force.isPending ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("schedules.forceDisable.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------

export function AdminSchedulesPage() {
  const { t, i18n } = useTranslation("admin");

  const [filterId, setFilterId] = useState<FilterId>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = useState("");
  const canManage = useAdminAction("schedules.disable");
  const [forceTarget, setForceTarget] = useState<AdminScheduleListItem | null>(null);

  // Memoize so React Query's queryKey identity is stable across unrelated
  // re-renders — without this, every keystroke / focus change recreates `query`
  // and the list refetches on every parent render even when filters are unchanged.
  const query = useMemo(() => {
    const filter = FILTERS.find((f) => f.id === filterId)!;
    return filter.toQuery({ page, pageSize, search: search.trim() || undefined });
  }, [filterId, page, pageSize, search]);

  const stats = useAdminScheduleStats();
  const list = useAdminSchedules(query);

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.schedules") }]}
          />
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="space-y-5 px-4 pt-0 pb-2">
          <StatsGrid stats={stats.data} loading={stats.isLoading} />

          <RunsByDayChart />

          {/* Filter tabs + search */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="bg-secondary inline-flex rounded-lg p-1">
              {FILTERS.map((f) => {
                const v = f.statKey && stats.data ? stats.data[f.statKey] : undefined;
                return (
                  <button
                    key={f.id}
                    onClick={() => {
                      setFilterId(f.id);
                      setPage(1);
                    }}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all",
                      filterId === f.id
                        ? "bg-popover text-popover-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <span>{t(f.i18nKey)}</span>
                    {v !== undefined && (
                      <span className="bg-muted-foreground/20 text-2xs rounded px-1 tabular-nums">{v}</span>
                    )}
                  </button>
                );
              })}
            </div>
            <div className="relative">
              <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={t("schedules.searchPlaceholder")}
                className="h-8 w-64 pl-8"
              />
            </div>
          </div>

          {/* Table */}
          <div className="card overflow-hidden rounded-xl">
            <Table>
              <TableHeader className="[&_th]:bg-muted [&_th]:text-xs [&_th]:font-medium [&_th]:tracking-normal">
                <TableRow>
                  <TableHead>{t("schedules.col.name")}</TableHead>
                  <TableHead>{t("schedules.col.user")}</TableHead>
                  <TableHead>{t("schedules.col.model")}</TableHead>
                  <TableHead>{t("schedules.col.trigger")}</TableHead>
                  <TableHead>{t("schedules.col.lastStatus")}</TableHead>
                  <TableHead>{t("schedules.col.failures")}</TableHead>
                  <TableHead>{t("schedules.col.nextRun")}</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.isLoading || list.isPlaceholderData ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i}>
                      <TableCell colSpan={8}>
                        <Skeleton className="h-5 w-full" />
                      </TableCell>
                    </TableRow>
                  ))
                ) : !list.data || list.data.items.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-muted-foreground py-8 text-center">
                      {t("schedules.empty")}
                    </TableCell>
                  </TableRow>
                ) : (
                  list.data.items.map((s) => (
                    <TableRow key={s.id} className={cn(!s.enabled && "opacity-60")}>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          {s.kind === "continuation" && (
                            <Tooltip>
                              <TooltipTrigger>
                                <Icon icon="mdi:debug-step-over" className="size-3.5 text-violet-500" />
                              </TooltipTrigger>
                              <TooltipContent>{t("schedules.kindContinuation")}</TooltipContent>
                            </Tooltip>
                          )}
                          <span className="truncate font-medium">{s.name}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        {s.user ? (
                          <div className="flex flex-col">
                            <span className="truncate text-xs">{s.user.email}</span>
                            {s.user.name && (
                              <span className="text-muted-foreground text-2xs truncate">{s.user.name}</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-xs">—</span>
                        )}
                      </TableCell>
                      <TableCell className="font-mono text-xs">{s.modelSlug ?? "—"}</TableCell>
                      <TableCell className="text-xs">
                        <div className="flex flex-col">
                          <span>{formatCron(s, t)}</span>
                          <span className="text-muted-foreground text-2xs">{s.timezone}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <StatusBadge status={s.lastStatus} />
                          {s.lastError && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="text-destructive text-2xs cursor-help underline">
                                  {t("schedules.viewError")}
                                </span>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-md break-words">{s.lastError}</TooltipContent>
                            </Tooltip>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-xs tabular-nums">
                        {s.failureCount}
                        {s.failureThreshold != null && (
                          <span className="text-muted-foreground"> / {s.failureThreshold}</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">{formatTime(s.nextRunAt, i18n.language, s.timezone)}</TableCell>
                      <TableCell className="text-right">
                        {s.enabled && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-destructive hover:text-destructive h-7 text-xs"
                            disabled={!canManage}
                            onClick={() => setForceTarget(s)}
                          >
                            {t("schedules.forceDisableShort")}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>

            {/* Pagination */}
            <TablePaginationFooter>
              <Pagination
                page={page}
                pageSize={pageSize}
                total={list.data?.total ?? 0}
                disabled={list.isFetching}
                onPageChange={setPage}
                onPageSizeChange={(s) => {
                  setPageSize(s);
                  setPage(1);
                }}
              />
            </TablePaginationFooter>
          </div>
        </div>
      </ScrollAreaShadow>

      <ForceDisableDialog target={forceTarget} onClose={() => setForceTarget(null)} />
    </div>
  );
}
