import { useEffect, useMemo, useState } from "react";
import { Clock3, LayoutGrid, List, PackageCheck, RefreshCw, Rows3, Search, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DeliveryArtifactListItem } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { SaveButton } from "@/components/ui/save-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useDeliverables } from "@/hooks/queries/use-deliverables";

import { groupByTask, relativeTimeKey, sortArtifacts, toStorageFile } from "./data";
import type { SortMode } from "./data";
import { FileGrid } from "./file-grid";
import { FileList } from "./file-list";
import { DeliverablePreviewSheet } from "./preview-sheet";
import { TaskGroupView } from "./task-group-view";

type ViewMode = "task" | "type" | "list";
type TimeFilter = "all" | "day" | "week" | "month";
const EMPTY_ARTIFACTS: DeliveryArtifactListItem[] = [];
const VIEWS = [
  { value: "task", label: "page.viewSource", icon: Rows3 },
  { value: "type", label: "page.viewGallery", icon: LayoutGrid },
  { value: "list", label: "page.viewList", icon: List },
] as const;

export function DeliverablesPage() {
  const { t } = useTranslation("deliverables");
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [viewMode, setViewMode] = useState<ViewMode>("task");
  const [sort, setSort] = useState<SortMode>("recent");
  const [taskFilter, setTaskFilter] = useState("all");
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [search, setSearch] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const { data: artifacts = EMPTY_ARTIFACTS, isPending, isError, isFetching, refetch } = useDeliverables();

  const taskOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const artifact of artifacts) {
      if (!seen.has(artifact.hostId)) seen.set(artifact.hostId, artifact.hostTitle || t("group.badgeUnknown"));
    }
    return [...seen].map(([hostId, title]) => ({ hostId, title }));
  }, [artifacts, t]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    const cutoff = timeFilter === "all" ? 0 : now - timeFilterMs(timeFilter);
    return sortArtifacts(
      artifacts.filter(
        (artifact) =>
          (taskFilter === "all" || artifact.hostId === taskFilter) &&
          artifact.lastDeliveredAt >= cutoff &&
          (!query ||
            [artifact.path, artifact.hostTitle, artifact.lastDeliverySummary].some((value) =>
              value?.toLowerCase().includes(query),
            )),
      ),
      sort,
    );
  }, [artifacts, taskFilter, timeFilter, search, sort, now]);
  const groups = useMemo(() => groupByTask(visible, sort), [visible, sort]);
  const storageFiles = useMemo(() => visible.map(toStorageFile), [visible]);
  const navFiles = useMemo(
    () => (viewMode === "task" ? groups.flatMap((group) => group.files) : visible),
    [viewMode, groups, visible],
  );
  const latest = artifacts.reduce((value, artifact) => Math.max(value, artifact.lastDeliveredAt), 0);
  const relative = relativeTimeKey(latest, now);
  const filtered = Boolean(search.trim()) || taskFilter !== "all" || timeFilter !== "all";
  const clearFilters = () => {
    setSearch("");
    setTaskFilter("all");
    setTimeFilter("all");
  };

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col">
      <NavPanelHeader
        className="border-border/60 border-b"
        left={<h1 className="text-sm font-semibold">{t("page.title")}</h1>}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-7xl px-4 py-5 sm:px-6">
          <div className="mb-4">
            <h2 className="text-xl font-semibold tracking-tight">{t("page.heading")}</h2>
            <p className="text-muted-foreground mt-1 text-sm">{t("page.subtitle")}</p>
            {!isPending && !isError && (
              <div className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs tabular-nums">
                <span>{t("page.fileCount", { count: artifacts.length })}</span>
                <span>{t("page.sourceCount", { count: taskOptions.length })}</span>
                {latest > 0 && (
                  <span className="inline-flex items-center gap-1.5">
                    <Clock3 className="size-3.5" />
                    {t("page.latestDelivery", { time: t(`relativeTime.${relative.key}`, { count: relative.count }) })}
                  </span>
                )}
              </div>
            )}
          </div>

          <div className="border-border/60 flex flex-wrap items-center gap-2 border-b pb-3">
            <InputGroup className="h-9 min-w-40 flex-1 basis-full sm:basis-44">
              <InputGroupAddon>
                <Search className="size-4" />
              </InputGroupAddon>
              <InputGroupInput
                aria-label={t("page.filterPlaceholder")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("page.filterPlaceholder")}
                className="text-xs"
              />
              {search && (
                <InputGroupAddon align="inline-end">
                  <button
                    type="button"
                    aria-label={t("page.clearSearch")}
                    onClick={() => setSearch("")}
                    className="hover:text-foreground rounded-sm p-1"
                  >
                    <X className="size-3.5" />
                  </button>
                </InputGroupAddon>
              )}
            </InputGroup>
            <Select value={taskFilter} onValueChange={setTaskFilter}>
              <SelectTrigger aria-label={t("page.sourceFilter")} className="h-9 w-40 text-xs sm:w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start" matchTriggerWidth>
                <SelectItem value="all">{t("page.allTasks")}</SelectItem>
                {taskOptions.map((option) => (
                  <SelectItem key={option.hostId} value={option.hostId}>
                    {option.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={timeFilter} onValueChange={(value) => setTimeFilter(value as TimeFilter)}>
              <SelectTrigger aria-label={t("page.timeFilter")} className="h-9 w-36 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="start" matchTriggerWidth>
                <SelectItem value="all">{t("page.timeAll")}</SelectItem>
                <SelectItem value="day">{t("page.timeDay")}</SelectItem>
                <SelectItem value="week">{t("page.timeWeek")}</SelectItem>
                <SelectItem value="month">{t("page.timeMonth")}</SelectItem>
              </SelectContent>
            </Select>
            <div
              role="group"
              aria-label={t("page.viewMode")}
              className="bg-muted ml-auto flex shrink-0 items-center gap-0.5 rounded-lg p-1"
            >
              {VIEWS.map(({ value, label, icon: Icon }) => (
                <button
                  key={value}
                  type="button"
                  aria-label={t(label)}
                  title={t(label)}
                  aria-pressed={viewMode === value}
                  onClick={() => setViewMode(value)}
                  className={cn(
                    "text-muted-foreground hover:text-foreground inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md px-2 text-xs transition-colors",
                    viewMode === value && "bg-background text-foreground",
                  )}
                >
                  <Icon className="size-3.5" />
                  {value === "task" && <span>{t(label)}</span>}
                </button>
              ))}
            </div>
          </div>

          <div className="my-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span role="status">
                {t(filtered ? "page.results" : "page.allResults", {
                  count: viewMode === "task" ? groups.length : visible.length,
                  unit: t(viewMode === "task" ? "page.sourceUnit" : "page.fileUnit"),
                })}
              </span>
              {filtered && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground h-7 px-2 text-xs"
                  onClick={clearFilters}
                >
                  <X className="size-3" />
                  {t("page.clearFilters")}
                </Button>
              )}
            </div>
            <Select value={sort} onValueChange={(value) => setSort(value as SortMode)}>
              <SelectTrigger
                aria-label={t("page.sortFilter")}
                size="sm"
                className="h-7 w-28 border-transparent bg-transparent text-xs shadow-none"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end" matchTriggerWidth>
                <SelectItem value="recent">{t("page.sortRecent")}</SelectItem>
                <SelectItem value="name">{t("page.sortName")}</SelectItem>
                <SelectItem value="size">{t("page.sortSize")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {isPending ? (
            <div role="status" aria-label={t("page.loading")} className="space-y-3">
              {[0, 1, 2].map((key) => (
                <div key={key} className="card flex gap-4 rounded-xl p-4">
                  <Skeleton className="hidden h-32 w-32 shrink-0 sm:block" />
                  <div className="flex flex-1 flex-col gap-3">
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-4 w-2/3" />
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="mt-3 h-6 w-1/2" />
                  </div>
                </div>
              ))}
            </div>
          ) : isError ? (
            <div role="alert" className="flex flex-col items-center gap-3 py-16 text-center">
              <p className="text-sm font-medium">{t("page.loadFailed")}</p>
              <SaveButton
                variant="outline"
                size="sm"
                pending={isFetching}
                label={t("page.retry")}
                icon={RefreshCw}
                onClick={() => void refetch()}
              />
            </div>
          ) : visible.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-16 text-center">
              <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-md">
                {filtered ? <Search className="size-5" /> : <PackageCheck className="size-5" />}
              </div>
              <p className="text-sm font-medium">{t(filtered ? "page.noFilesFound" : "page.emptyTitle")}</p>
              <p className="text-muted-foreground max-w-sm text-sm">
                {t(filtered ? "page.noResultsHint" : "page.emptyHint")}
              </p>
              {filtered && (
                <Button variant="outline" size="sm" onClick={clearFilters}>
                  {t("page.clearFilters")}
                </Button>
              )}
            </div>
          ) : viewMode === "task" ? (
            <TaskGroupView now={now} groups={groups} selectedId={previewId} onOpen={setPreviewId} />
          ) : viewMode === "type" ? (
            <FileGrid
              now={now}
              files={storageFiles}
              selectedFileId={previewId}
              onSelectFile={(file) => setPreviewId(file.id)}
            />
          ) : (
            <FileList
              now={now}
              files={storageFiles}
              selectedFileId={previewId}
              onSelectFile={(file) => setPreviewId(file.id)}
            />
          )}
        </div>
      </div>
      <DeliverablePreviewSheet
        files={navFiles}
        activeId={previewId}
        onNavigate={setPreviewId}
        onClose={() => setPreviewId(null)}
      />
    </div>
  );
}

function timeFilterMs(filter: Exclude<TimeFilter, "all">): number {
  return (filter === "day" ? 1 : filter === "week" ? 7 : 30) * 24 * 60 * 60 * 1000;
}
