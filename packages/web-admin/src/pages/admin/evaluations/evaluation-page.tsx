import { useMemo, useState } from "react";
import { AlertCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import type { ConfigVersionBreakdown, EvaluationSignal, EvaluationSource } from "@aibuddy/common";
import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Skeleton } from "@aibuddy/app/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { FilterBar, FilterBarLabel } from "@aibuddy/web-admin/components/filter-bar";
import { useAdminEvaluationOverview } from "@aibuddy/web-admin/hooks/use-admin";

import type { DrillTarget } from "./evaluation-task-sheet";
import { EvaluationTaskSheet } from "./evaluation-task-sheet";
import { OverviewView } from "./overview-view";
import { RunTaskPicker } from "./run-task-picker";
import { RunView } from "./run-view";

type ViewMode = "overview" | "run";
type RangeValue = "7" | "30" | "90";

const SOURCES: EvaluationSource[] = ["all", "manual", "scheduled"];

/**
 * Agent 评估页 —— 两个视图：
 *  overview  线上聚合（规则口径，按任务创建日归集）—— 真实数据
 *  run       单个长程任务的轮/步轨迹与里程碑判定 —— 真实评估（on-demand LLM judge）
 */
export function EvaluationPage() {
  const { t } = useTranslation("evaluation");
  const [searchParams, setSearchParams] = useSearchParams();
  const view: ViewMode = searchParams.get("view") === "run" ? "run" : "overview";
  const selectedTaskId = searchParams.get("taskId");
  function setView(value: ViewMode) {
    setSearchParams((prev) => {
      prev.set("view", value);
      return prev;
    });
  }
  function setSelectedTaskId(id: string) {
    setSearchParams((prev) => {
      prev.set("view", "run");
      prev.set("taskId", id);
      return prev;
    });
  }
  const [range, setRange] = useState<RangeValue>("30");
  const [source, setSource] = useState<EvaluationSource>("all");
  const [drill, setDrill] = useState<DrillTarget | null>(null);

  const handleDrillSignal = (signal: EvaluationSignal) => setDrill({ kind: "signal", signal });
  const handleDrillVersion = (v: ConfigVersionBreakdown) =>
    setDrill({ kind: "version", configHash: v.hash, modelSlug: v.modelSlug, label: v.label });
  const overview = useAdminEvaluationOverview(Number(range), source);

  const rangeOptions = useMemo(
    () => (["7", "30", "90"] as RangeValue[]).map((days) => ({ value: days, label: t("page.rangeDays", { days }) })),
    [t],
  );

  const sourceOptions = useMemo(() => SOURCES.map((id) => ({ value: id, label: t(`page.source.${id}`) })), [t]);

  const summary =
    view === "overview"
      ? overview.data
        ? t("page.sampleSummary", { count: overview.data.current.tasks, days: overview.data.days })
        : null
      : null;

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h1 className="shrink-0 text-sm font-semibold">{t("page.title")}</h1>
            {summary && (
              <span className="text-muted-foreground hidden truncate text-xs tabular-nums lg:inline">{summary}</span>
            )}
          </div>
        }
        right={
          <div className="flex items-center gap-2">
            {view === "overview" && (
              <SegmentedControl
                size="default"
                value={range}
                onChange={setRange}
                options={rangeOptions}
                className="hidden sm:flex"
              />
            )}
            <Tabs value={view} onValueChange={(v) => setView(v as ViewMode)}>
              <TabsList className="gap-1">
                <TabsTrigger value="overview" className="px-2.5">
                  {t("page.viewOverview")}
                </TabsTrigger>
                <TabsTrigger value="run" className="px-2.5">
                  {t("page.viewRun")}
                </TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
        }
      />
      <ScrollAreaShadow className="flex-1">
        <div className="mx-auto flex max-w-[1400px] flex-col gap-4 px-4 pt-1 pb-10 sm:px-5">
          {view === "overview" && (
            <FilterBar className="px-0 pt-0 pb-4">
              <FilterBarLabel>{t("page.sourceLabel")}</FilterBarLabel>
              <SegmentedControl
                size="default"
                value={source}
                onChange={setSource}
                options={sourceOptions}
                className="flex-wrap"
              />
              <SegmentedControl
                size="default"
                value={range}
                onChange={setRange}
                options={rangeOptions}
                className="ml-auto sm:hidden"
              />
            </FilterBar>
          )}
          {view === "run" ? (
            <div className="flex flex-col gap-4 pt-2">
              <RunTaskPicker selectedTaskId={selectedTaskId} onSelect={setSelectedTaskId} />
              {selectedTaskId && <RunView taskId={selectedTaskId} />}
            </div>
          ) : overview.data ? (
            <OverviewView overview={overview.data} onDrill={handleDrillSignal} onDrillVersion={handleDrillVersion} />
          ) : overview.isError ? (
            <div className="text-destructive flex items-center gap-2 py-16 text-sm">
              <AlertCircle className="size-4" />
              {t("page.loadError")}
            </div>
          ) : (
            <div className="flex flex-col gap-5">
              <Skeleton className="h-28 w-full rounded-lg" />
              <Skeleton className="h-72 w-full rounded-lg" />
              <Skeleton className="h-72 w-full rounded-lg" />
            </div>
          )}
        </div>
      </ScrollAreaShadow>
      <EvaluationTaskSheet days={Number(range)} source={source} target={drill} onClose={() => setDrill(null)} />
    </div>
  );
}
