import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { Clock3, Files, FolderKanban, LayoutGrid, List, PackageCheck, Rows3, Search } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DeliveryArtifactListItem } from "@aibuddy/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDeliverables } from "@/hooks/queries/use-deliverables";

import { groupByTask, relativeTimeKey, toStorageFile } from "./data";
import { FileGrid } from "./file-grid";
import { FileList } from "./file-list";
import { DeliverablePreviewSheet } from "./preview-sheet";
import { TaskGroupView } from "./task-group-view";

type ViewMode = "task" | "type" | "list";
type SortMode = "recent" | "name" | "size";
type TimeFilter = "all" | "day" | "week" | "month";

export function DeliverablesPage() {
  const { t } = useTranslation("deliverables");
  const [viewMode, setViewMode] = useState<ViewMode>("task");
  const [sort, setSort] = useState<SortMode>("recent");
  const [taskFilter, setTaskFilter] = useState<string>("all");
  const [timeFilter, setTimeFilter] = useState<TimeFilter>("all");
  const [search, setSearch] = useState("");
  const [previewId, setPreviewId] = useState<string | null>(null);

  const { data: artifacts = [] } = useDeliverables();

  // Distinct hosts for the task filter — only those with a resolved title (real tasks).
  const taskOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const a of artifacts) if (a.hostTitle && !seen.has(a.hostId)) seen.set(a.hostId, a.hostTitle);
    return [...seen].map(([hostId, title]) => ({ hostId, title }));
  }, [artifacts]);

  // Filter (task + search) → sort. One visible set feeds every view and the KPI strip.
  const visible = useMemo(() => {
    let result = artifacts;
    if (taskFilter !== "all") result = result.filter((a) => a.hostId === taskFilter);
    if (timeFilter !== "all") {
      const minDeliveredAt = Date.now() - timeFilterMs(timeFilter);
      result = result.filter((a) => a.lastDeliveredAt >= minDeliveredAt);
    }
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter((a) => a.path.toLowerCase().includes(q));
    }
    return sortArtifacts(result, sort);
  }, [artifacts, taskFilter, timeFilter, search, sort]);

  const stats = useMemo(() => {
    const deliveries = new Set(visible.map((a) => a.lastDeliveryId)).size;
    const sources = new Set(visible.map((a) => a.hostId)).size;
    const latest = visible.reduce((m, a) => Math.max(m, a.lastDeliveredAt), 0);
    return { deliveries, files: visible.length, sources, latest };
  }, [visible]);

  const lastDeliveryLabel = useMemo(() => {
    if (!stats.latest) return t("kpi.none");
    const { key, count } = relativeTimeKey(stats.latest, Date.now());
    return t(`relativeTime.${key}`, { count });
  }, [stats.latest, t]);

  // Files in display order — drives the preview sheet's prev/next traversal.
  const navFiles = useMemo(
    () => (viewMode === "task" ? groupByTask(visible).flatMap((g) => g.files) : visible),
    [viewMode, visible],
  );

  const storageFiles = useMemo(() => visible.map(toStorageFile), [visible]);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <NavPanelHeader
        left={
          <div className="flex items-baseline gap-2.5">
            <h1 className="text-sm font-semibold">{t("page.title")}</h1>
            {artifacts.length > 0 && (
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("page.countSummary", { files: stats.files, deliveries: stats.deliveries })}
              </span>
            )}
          </div>
        }
        right={
          <Tabs value={viewMode} onValueChange={(v) => setViewMode(v as ViewMode)}>
            <TabsList className="gap-1">
              <TabsTrigger value="task" className="gap-1.5 px-2.5">
                <Rows3 className="size-3.5" />
                {t("page.viewSource")}
              </TabsTrigger>
              <TabsTrigger value="type" className="gap-1.5 px-2.5">
                <LayoutGrid className="size-3.5" />
                {t("page.viewGallery")}
              </TabsTrigger>
              <TabsTrigger value="list" className="gap-1.5 px-2.5">
                <List className="size-3.5" />
                {t("page.viewList")}
              </TabsTrigger>
            </TabsList>
          </Tabs>
        }
      />

      <ScrollArea className="h-full w-full">
        <div className="space-y-6 p-6">
          <div className="space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-foreground text-lg font-semibold tracking-tight">{t("page.heading")}</p>
                <p className="text-muted-foreground mt-1 text-sm">{t("page.subtitle")}</p>
              </div>

              <div className="flex flex-wrap items-end justify-end gap-2">
                <InputGroup className="h-8 w-auto max-w-60 min-w-44">
                  <InputGroupAddon>
                    <Search className="size-4" />
                  </InputGroupAddon>
                  <InputGroupInput
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t("page.filterPlaceholder")}
                    className="h-8 text-xs"
                  />
                </InputGroup>
                <FilterSelect label={t("page.sourceFilter")} className="w-64">
                  <Select value={taskFilter} onValueChange={setTaskFilter}>
                    <SelectTrigger size="sm" className="w-full text-xs">
                      <SelectValue placeholder={t("page.allTasks")} />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start" matchTriggerWidth>
                      <SelectItem value="all">{t("page.allTasks")}</SelectItem>
                      {taskOptions.map((o) => (
                        <SelectItem key={o.hostId} value={o.hostId}>
                          {o.title}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </FilterSelect>
                <FilterSelect label={t("page.timeFilter")} className="w-32 shrink-0">
                  <Select value={timeFilter} onValueChange={(v) => setTimeFilter(v as TimeFilter)}>
                    <SelectTrigger size="sm" className="w-full text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start" matchTriggerWidth>
                      <SelectItem value="all" className="whitespace-nowrap">
                        {t("page.timeAll")}
                      </SelectItem>
                      <SelectItem value="day" className="whitespace-nowrap">
                        {t("page.timeDay")}
                      </SelectItem>
                      <SelectItem value="week" className="whitespace-nowrap">
                        {t("page.timeWeek")}
                      </SelectItem>
                      <SelectItem value="month" className="whitespace-nowrap">
                        {t("page.timeMonth")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </FilterSelect>
                <div className="flex items-center gap-1.5">
                  <span className="text-muted-foreground text-xs">{t("page.sortFilter")}</span>
                  <Select value={sort} onValueChange={(v) => setSort(v as SortMode)}>
                    <SelectTrigger size="sm" className="w-20 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="start" matchTriggerWidth>
                      <SelectItem value="recent" className="whitespace-nowrap">
                        {t("page.sortRecent")}
                      </SelectItem>
                      <SelectItem value="name" className="whitespace-nowrap">
                        {t("page.sortName")}
                      </SelectItem>
                      <SelectItem value="size" className="whitespace-nowrap">
                        {t("page.sortSize")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <StatCard icon={PackageCheck} value={String(stats.deliveries)} label={t("kpi.deliveries")} />
              <StatCard icon={Files} value={String(stats.files)} label={t("kpi.files")} />
              <StatCard icon={FolderKanban} value={String(stats.sources)} label={t("kpi.sources")} />
              <StatCard icon={Clock3} value={lastDeliveryLabel} label={t("kpi.lastDelivery")} />
            </div>
          </div>

          {/* View */}
          {viewMode === "task" ? (
            <TaskGroupView items={visible} selectedId={previewId} onOpen={setPreviewId} />
          ) : viewMode === "type" ? (
            <FileGrid files={storageFiles} selectedFileId={previewId} onSelectFile={(f) => setPreviewId(f.id)} />
          ) : (
            <FileList files={storageFiles} selectedFileId={previewId} onSelectFile={(f) => setPreviewId(f.id)} />
          )}
        </div>
      </ScrollArea>

      <DeliverablePreviewSheet
        files={navFiles}
        activeId={previewId}
        onNavigate={setPreviewId}
        onClose={() => setPreviewId(null)}
      />
    </div>
  );
}

function FilterSelect({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <div className="text-muted-foreground mb-1 text-xs">{label}</div>
      {children}
    </div>
  );
}

// -- helpers -----------------------------------------------------------------

function sortArtifacts(items: DeliveryArtifactListItem[], sort: SortMode): DeliveryArtifactListItem[] {
  const arr = [...items];
  if (sort === "name") return arr.sort((a, b) => basename(a.path).localeCompare(basename(b.path)));
  if (sort === "size") return arr.sort((a, b) => b.size - a.size);
  return arr.sort((a, b) => b.lastDeliveredAt - a.lastDeliveredAt);
}

function basename(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || path;
}

function timeFilterMs(filter: Exclude<TimeFilter, "all">): number {
  if (filter === "day") return 24 * 60 * 60 * 1000;
  if (filter === "week") return 7 * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

/** One inline metric in the header stat line; a hairline divider precedes all but the first. */
function StatCard({ icon: Icon, value, label }: { icon: LucideIcon; value: string; label: string }) {
  return (
    <div className="border-border/60 bg-card flex min-h-20 items-center gap-3 rounded-lg border px-4">
      <div className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-md">
        <Icon className="size-4" />
      </div>
      <div className="min-w-0">
        <div className="truncate text-xl font-semibold tracking-tight tabular-nums">{value}</div>
        <div className="text-muted-foreground mt-0.5 truncate text-xs">{label}</div>
      </div>
    </div>
  );
}
