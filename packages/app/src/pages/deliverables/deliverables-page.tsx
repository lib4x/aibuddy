import { useMemo, useState } from "react";
import { LayoutGrid, List, Rows3, Search } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { DeliveryArtifactListItem } from "@aibuddy/common";

import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useDeliverables } from "@/hooks/queries/use-deliverables";

import { formatBytes, groupByTask, relativeTimeKey, toStorageFile } from "./data";
import { FileGrid } from "./file-grid";
import { FileList } from "./file-list";
import { DeliverablePreviewSheet } from "./preview-sheet";
import { TaskGroupView } from "./task-group-view";

type ViewMode = "task" | "type" | "list";
type SortMode = "recent" | "name" | "size";

export function DeliverablesPage() {
  const { t } = useTranslation("deliverables");
  const [viewMode, setViewMode] = useState<ViewMode>("task");
  const [sort, setSort] = useState<SortMode>("recent");
  const [taskFilter, setTaskFilter] = useState<string>("all");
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
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      result = result.filter((a) => a.path.toLowerCase().includes(q));
    }
    return sortArtifacts(result, sort);
  }, [artifacts, taskFilter, search, sort]);

  const stats = useMemo(() => {
    const deliveries = new Set(visible.map((a) => a.lastDeliveryId)).size;
    const size = visible.reduce((s, a) => s + a.size, 0);
    const latest = visible.reduce((m, a) => Math.max(m, a.lastDeliveredAt), 0);
    return { deliveries, files: visible.length, size, latest };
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
            <h1 className="text-sm font-semibold">{t("page.breadcrumbStorage")}</h1>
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
        <div className="space-y-5 p-6">
          {/* Stat line + toolbar — one tight row; the visual budget goes to the content below */}
          <div className="border-border/70 flex flex-wrap items-center justify-between gap-x-2 gap-y-3 border-b border-dashed pb-4">
            <div className="flex items-center">
              <Stat value={String(stats.deliveries)} label={t("kpi.deliveries")} first />
              <Stat value={String(stats.files)} label={t("kpi.files")} />
              <Stat value={formatBytes(stats.size)} label={t("kpi.size")} />
              <Stat value={lastDeliveryLabel} label={t("kpi.lastDelivery")} />
            </div>

            <div className="flex items-center gap-2">
              <InputGroup className="h-8 w-auto max-w-56 min-w-40">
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
              {taskOptions.length > 1 && (
                <Select value={taskFilter} onValueChange={setTaskFilter}>
                  <SelectTrigger size="sm" className="max-w-48 text-xs">
                    <SelectValue placeholder={t("page.allTasks")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">{t("page.allTasks")}</SelectItem>
                    {taskOptions.map((o) => (
                      <SelectItem key={o.hostId} value={o.hostId}>
                        {o.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <Select value={sort} onValueChange={(v) => setSort(v as SortMode)}>
                <SelectTrigger size="sm" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="recent">{t("page.sortRecent")}</SelectItem>
                  <SelectItem value="name">{t("page.sortName")}</SelectItem>
                  <SelectItem value="size">{t("page.sortSize")}</SelectItem>
                </SelectContent>
              </Select>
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

/** One inline metric in the header stat line; a hairline divider precedes all but the first. */
function Stat({ value, label, first = false }: { value: string; label: string; first?: boolean }) {
  return (
    <div className="flex items-baseline gap-1.5 px-3.5 first:pl-0.5">
      {!first && <span className="bg-border mr-3 h-3 w-px self-center" />}
      <span className="text-lg font-semibold tracking-tight tabular-nums">{value}</span>
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}
