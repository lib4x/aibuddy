import { useMemo, useState } from "react";
import { Icon } from "@iconify/react";
import { BookmarkCheck, CalendarClock, Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@aibuddy/app/components/layout/page-breadcrumb";
import { DEFAULT_PAGE_SIZE, Pagination, TablePaginationFooter } from "@aibuddy/app/components/pagination";
import { Badge } from "@aibuddy/app/components/ui/badge";
import { Button } from "@aibuddy/app/components/ui/button";
import { Input } from "@aibuddy/app/components/ui/input";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@aibuddy/app/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { useRouter } from "@aibuddy/app/context/router-context";
import { cn } from "@aibuddy/app/lib/utils";
import type { AdminTasksQuery, AdminTaskStats } from "@aibuddy/web-admin/contracts/admin.contract";
import { useAdminTasks, useAdminTaskStats } from "@aibuddy/web-admin/hooks/use-admin";
import { useAdminAction } from "@aibuddy/web-admin/hooks/use-admin-action";

import { ForceAbortTaskDialog, type ForceAbortTarget } from "./components/force-abort-task-dialog";
import { formatDateTime, formatTokens } from "./components/task-format";
import { TaskStatusBadge } from "./components/task-status";
import { TaskUsageCharts } from "./components/task-usage-charts";
import { TasksByDayChart } from "./components/tasks-by-day-chart";

// ---------------------------------------------------------------------------
// Filter tabs
// ---------------------------------------------------------------------------

type FilterId = "all" | "running" | "awaiting" | "failed" | "scheduled" | "benchmark";

interface FilterDef {
  id: FilterId;
  i18nKey: string;
  toQuery: (q: AdminTasksQuery) => AdminTasksQuery;
  statKey?: keyof AdminTaskStats;
}

const FILTERS: FilterDef[] = [
  { id: "all", i18nKey: "tasks.filter.all", toQuery: (q) => q, statKey: "total" },
  { id: "running", i18nKey: "tasks.filter.running", toQuery: (q) => ({ ...q, status: "running" }), statKey: "running" },
  {
    id: "awaiting",
    i18nKey: "tasks.filter.awaiting",
    toQuery: (q) => ({ ...q, status: "awaiting_input" }),
    statKey: "awaitingInput",
  },
  { id: "failed", i18nKey: "tasks.filter.failed", toQuery: (q) => ({ ...q, status: "failed" }), statKey: "failed24h" },
  {
    id: "scheduled",
    i18nKey: "tasks.filter.scheduled",
    toQuery: (q) => ({ ...q, scheduled: true }),
    statKey: "scheduled",
  },
  {
    id: "benchmark",
    i18nKey: "tasks.filter.benchmark",
    toQuery: (q) => ({ ...q, benchmark: true }),
  },
];

// ---------------------------------------------------------------------------
// Stat cards
// ---------------------------------------------------------------------------

const STAT_CARDS: Array<{
  key: keyof AdminTaskStats;
  i18nKey: string;
  icon: string;
  color: string;
  bg: string;
  emphasizeWhen?: (v: number) => boolean;
  format?: (v: number) => string;
}> = [
  {
    key: "total",
    i18nKey: "tasks.stats.total",
    icon: "mdi:format-list-checks",
    color: "text-blue-500",
    bg: "bg-blue-500/10",
  },
  {
    key: "running",
    i18nKey: "tasks.stats.running",
    icon: "mdi:play-circle-outline",
    color: "text-sky-500",
    bg: "bg-sky-500/10",
  },
  {
    key: "awaitingInput",
    i18nKey: "tasks.stats.awaitingInput",
    icon: "mdi:account-clock-outline",
    color: "text-amber-500",
    bg: "bg-amber-500/10",
    emphasizeWhen: (v) => v > 0,
  },
  {
    key: "failed24h",
    i18nKey: "tasks.stats.failed24h",
    icon: "mdi:alert-circle-outline",
    color: "text-rose-500",
    bg: "bg-rose-500/10",
    emphasizeWhen: (v) => v > 0,
  },
  {
    key: "scheduled",
    i18nKey: "tasks.stats.scheduled",
    icon: "mdi:calendar-clock-outline",
    color: "text-violet-500",
    bg: "bg-violet-500/10",
  },
  {
    key: "tokens24h",
    i18nKey: "tasks.stats.tokens24h",
    icon: "lucide:coins",
    color: "text-emerald-500",
    bg: "bg-emerald-500/10",
    format: formatTokens,
  },
];

function StatsGrid({ stats, loading }: { stats: AdminTaskStats | undefined; loading: boolean }) {
  const { t } = useTranslation("admin");
  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
      {STAT_CARDS.map((c) => {
        const v = stats?.[c.key] ?? 0;
        const emphasize = !loading && c.emphasizeWhen?.(v);
        return (
          <div
            key={c.key}
            className={cn("card flex items-center gap-3 rounded-xl p-3", emphasize && "ring-1 ring-current/50")}
          >
            <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-md", c.bg)}>
              <Icon icon={c.icon} className={cn("size-5", c.color)} />
            </div>
            <div className="min-w-0">
              <p className="text-foreground text-lg leading-tight font-semibold tabular-nums">
                {loading ? <Skeleton className="h-5 w-10" /> : c.format ? c.format(v) : v}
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
// Main page
// ---------------------------------------------------------------------------

export function AdminTasksPage() {
  const { t, i18n } = useTranslation("admin");
  const { navigate } = useRouter();

  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get("view") === "list" ? "list" : "overview";
  function changeView(nextView: string) {
    setSearchParams((previous) => {
      const next = new URLSearchParams(previous);
      if (nextView === "list") next.set("view", "list");
      else next.delete("view");
      return next;
    });
  }

  const [overviewDays, setOverviewDays] = useState(7);
  const [filterId, setFilterId] = useState<FilterId>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [search, setSearch] = useState("");
  const [abortTarget, setAbortTarget] = useState<ForceAbortTarget | null>(null);
  const canAbort = useAdminAction("tasks.abort");

  // Memoize so React Query's queryKey stays stable across unrelated re-renders.
  const query = useMemo(() => {
    const filter = FILTERS.find((f) => f.id === filterId)!;
    return filter.toQuery({ page, pageSize, search: search.trim() || undefined });
  }, [filterId, page, pageSize, search]);

  const stats = useAdminTaskStats();
  const list = useAdminTasks(query);

  return (
    <Tabs value={view} onValueChange={changeView} className="min-h-0 flex-1 gap-0 overflow-hidden">
      <NavPanelHeader
        left={
          <PageBreadcrumb
            items={[{ label: t("sidebar.title"), href: "/admin/users" }, { label: t("sidebar.tasks") }]}
          />
        }
        right={
          <TabsList aria-label={t("tasks.view.label")}>
            <TabsTrigger value="overview">{t("tasks.view.overview")}</TabsTrigger>
            <TabsTrigger value="list">{t("tasks.view.list")}</TabsTrigger>
          </TabsList>
        }
      />
      <TabsContent value="overview" forceMount className="min-h-0 data-[state=inactive]:hidden">
        <ScrollAreaShadow className="h-full">
          <div className="space-y-3 px-4 py-3">
            <StatsGrid stats={stats.data} loading={stats.isLoading} />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-muted-foreground text-xs">{t("tasks.usage.scope", { days: overviewDays })}</p>
              <SegmentedControl
                value={String(overviewDays)}
                onChange={(value) => setOverviewDays(Number(value))}
                options={[7, 14, 30].map((days) => ({ value: String(days), label: t("tasks.chart.range", { days }) }))}
              />
            </div>
            <div className="grid items-start gap-3 lg:grid-cols-2">
              <TasksByDayChart active={view === "overview"} days={overviewDays} />
              <TaskUsageCharts active={view === "overview"} days={overviewDays} />
            </div>
          </div>
        </ScrollAreaShadow>
      </TabsContent>
      <TabsContent value="list" forceMount className="min-h-0 data-[state=inactive]:hidden">
        <ScrollAreaShadow className="h-full">
          <div className="space-y-3 px-4 py-3">
            {/* Filter tabs + search */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SegmentedControl
                value={filterId}
                onChange={(id) => {
                  setFilterId(id);
                  setPage(1);
                }}
                options={FILTERS.map((f) => ({
                  value: f.id,
                  label: t(f.i18nKey),
                  badge: f.statKey && stats.data ? stats.data[f.statKey] : undefined,
                }))}
              />
              <div className="relative">
                <Search className="text-muted-foreground absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
                <Input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder={t("tasks.searchPlaceholder")}
                  className="h-8 w-64 pl-8"
                />
              </div>
            </div>

            {/* Table */}
            <div className="card overflow-hidden rounded-xl">
              <Table className="table-fixed">
                <TableHeader className="[&_th]:bg-muted [&_th]:text-xs [&_th]:font-medium [&_th]:tracking-normal">
                  <TableRow>
                    <TableHead>{t("tasks.col.title")}</TableHead>
                    <TableHead className="w-[18%]">{t("tasks.col.user")}</TableHead>
                    <TableHead className="w-32">{t("tasks.col.status")}</TableHead>
                    <TableHead className="w-36">{t("tasks.col.model")}</TableHead>
                    <TableHead className="w-24 text-right">{t("tasks.col.tokens")}</TableHead>
                    <TableHead className="w-24 text-right">{t("tasks.col.messages")}</TableHead>
                    <TableHead className="w-40">{t("tasks.col.updated")}</TableHead>
                    <TableHead className="w-20" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.isLoading || list.isPlaceholderData ? (
                    Array.from({ length: Math.max(1, Math.min(list.data?.items.length ?? 6, pageSize)) }).map(
                      (_, i) => (
                        <TableRow key={i} className="h-14">
                          {Array.from({ length: 8 }, (_, column) => (
                            <TableCell key={column}>
                              <Skeleton className="h-4 w-full" />
                            </TableCell>
                          ))}
                        </TableRow>
                      ),
                    )
                  ) : !list.data || list.data.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="text-muted-foreground py-8 text-center">
                        {t("tasks.empty")}
                      </TableCell>
                    </TableRow>
                  ) : (
                    list.data.items.map((task) => (
                      <TableRow
                        key={task.id}
                        className="h-14 cursor-pointer"
                        onClick={() => navigate(`/admin/tasks/${task.id}`)}
                      >
                        <TableCell>
                          <div className="flex min-w-0 items-center gap-1.5">
                            {task.scheduleId && <CalendarClock className="size-3.5 shrink-0 text-violet-500" />}
                            {task.isBenchmark && <BookmarkCheck className="size-3.5 shrink-0 text-amber-500" />}
                            <span className={cn("truncate font-medium", !task.title && "text-muted-foreground italic")}>
                              {task.title || t("tasks.untitled")}
                            </span>
                            {task.evalVerdict && (
                              <Badge
                                variant="outline"
                                className={cn(
                                  "text-2xs shrink-0",
                                  task.evalVerdict === "passed" &&
                                    "border-emerald-500/30 text-emerald-600 dark:text-emerald-400",
                                  task.evalVerdict === "partial" &&
                                    "border-amber-500/30 text-amber-600 dark:text-amber-400",
                                  task.evalVerdict === "failed" && "border-rose-500/30 text-rose-500",
                                )}
                              >
                                {t(`tasks.verdict.${task.evalVerdict}`, { defaultValue: task.evalVerdict })}
                              </Badge>
                            )}
                          </div>
                        </TableCell>
                        <TableCell>
                          {task.user ? (
                            <div className="flex flex-col">
                              <span className="truncate text-xs">{task.user.email}</span>
                              {task.user.name && (
                                <span className="text-muted-foreground text-2xs truncate">{task.user.name}</span>
                              )}
                            </div>
                          ) : (
                            <span className="text-muted-foreground text-xs">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <TaskStatusBadge status={task.status} />
                        </TableCell>
                        <TableCell className="text-muted-foreground text-xs">{task.modelSlug ?? "—"}</TableCell>
                        <TableCell className="text-right text-xs tabular-nums">
                          {formatTokens(task.totalTokens)}
                        </TableCell>
                        <TableCell className="text-right text-xs tabular-nums">{task.messageCount}</TableCell>
                        <TableCell className="text-xs">{formatDateTime(task.updatedAt, i18n.language)}</TableCell>
                        <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                          {task.isActive && canAbort && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive hover:text-destructive h-7 text-xs"
                              onClick={() =>
                                setAbortTarget({ id: task.id, title: task.title, ownerEmail: task.user?.email ?? null })
                              }
                            >
                              {t("tasks.forceAbortShort")}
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
      </TabsContent>

      <ForceAbortTaskDialog target={abortTarget} onClose={() => setAbortTarget(null)} />
    </Tabs>
  );
}
