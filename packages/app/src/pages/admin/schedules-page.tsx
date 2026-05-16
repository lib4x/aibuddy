import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import type { TFunction } from "i18next";
import { ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollAreaShadow } from "@/components/ui/scroll-area-shadow";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { AdminScheduleListItem, AdminSchedulesQuery, AdminScheduleStats } from "@/contracts/admin.contract";
import { useAdminForceDisableSchedule, useAdminSchedules, useAdminScheduleStats } from "@/hooks/queries/use-admin";

import { RunsByDayChart } from "./components/runs-by-day-chart";

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const DEFAULT_PAGE_SIZE = 20;

/**
 * Page numbers with ellipsis around current. Mirrors DataTablePagination's
 * `getPageRange` so the visual is identical to the rest of admin.
 */
function getPageRange(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "...")[] = [];
  const siblings = 1;
  const start = Math.max(2, current - siblings);
  const end = Math.min(total - 1, current + siblings);
  pages.push(1);
  if (start > 2) pages.push("...");
  for (let i = start; i <= end; i++) pages.push(i);
  if (end < total - 1) pages.push("...");
  pages.push(total);
  return pages;
}

interface PaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (p: number) => void;
  onPageSizeChange: (s: number) => void;
}

function ServerPagination({ page, pageSize, total, onPageChange, onPageSizeChange }: PaginationProps) {
  const { t } = useTranslation("admin");
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(page * pageSize, total);
  const pages = useMemo(() => getPageRange(page, pageCount), [page, pageCount]);

  return (
    <div className="flex items-center justify-between gap-4">
      {/* Page size selector */}
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground text-xs">{t("schedules.pagination.show")}</span>
        <Select value={`${pageSize}`} onValueChange={(v) => onPageSizeChange(Number(v))}>
          <SelectTrigger size="sm" className="w-20">
            <SelectValue />
          </SelectTrigger>
          <SelectContent matchTriggerWidth side="top" align="center">
            {PAGE_SIZE_OPTIONS.map((s) => (
              <SelectItem key={s} value={`${s}`}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span className="text-muted-foreground text-xs">{t("schedules.pagination.entries")}</span>
      </div>

      {/* Page numbers */}
      {pageCount > 1 && (
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon-sm" onClick={() => onPageChange(page - 1)} disabled={page <= 1}>
            <ChevronLeft className="size-4" />
          </Button>
          {pages.map((p, i) =>
            p === "..." ? (
              <span key={`dots-${i}`} className="text-muted-foreground px-1 text-xs">
                ...
              </span>
            ) : (
              <Button
                key={p}
                variant={p === page ? "default" : "ghost"}
                size="icon-sm"
                className={cn("tabular-nums", p === page && "pointer-events-none")}
                onClick={() => onPageChange(p as number)}
              >
                {p}
              </Button>
            ),
          )}
          <Button variant="ghost" size="icon-sm" onClick={() => onPageChange(page + 1)} disabled={page >= pageCount}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}

      {/* Range counter */}
      <p className="text-muted-foreground text-xs tabular-nums">
        {t("schedules.paginationSummary", { start: from, end: to, total })}
      </p>
    </div>
  );
}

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
            <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-lg", c.bg)}>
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
// (defined in @/pages/schedule/components/cron-summary.ts) by parsing the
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
        <div className="space-y-5 p-6 pb-8">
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
                      <span className="bg-muted-foreground/20 rounded px-1 text-[10px] tabular-nums">{v}</span>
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
          <div className="border-border overflow-hidden rounded-lg border">
            <Table>
              <TableHeader className="bg-muted/40">
                <TableRow>
                  <TableHead>{t("schedules.col.name")}</TableHead>
                  <TableHead>{t("schedules.col.user")}</TableHead>
                  <TableHead>{t("schedules.col.agent")}</TableHead>
                  <TableHead>{t("schedules.col.trigger")}</TableHead>
                  <TableHead>{t("schedules.col.lastStatus")}</TableHead>
                  <TableHead>{t("schedules.col.failures")}</TableHead>
                  <TableHead>{t("schedules.col.nextRun")}</TableHead>
                  <TableHead className="w-24" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.isLoading ? (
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
                              <span className="text-muted-foreground truncate text-[10px]">{s.user.name}</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-xs">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">{s.agent?.name ?? "—"}</TableCell>
                      <TableCell className="text-xs">
                        <div className="flex flex-col">
                          <span>{formatCron(s, t)}</span>
                          <span className="text-muted-foreground text-[10px]">{s.timezone}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <StatusBadge status={s.lastStatus} />
                          {s.lastError && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="text-destructive cursor-help text-[10px] underline">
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
          </div>

          {/* Pagination */}
          {list.data && (
            <ServerPagination
              page={page}
              pageSize={pageSize}
              total={list.data.total}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
            />
          )}
        </div>
      </ScrollAreaShadow>

      <ForceDisableDialog target={forceTarget} onClose={() => setForceTarget(null)} />
    </div>
  );
}
