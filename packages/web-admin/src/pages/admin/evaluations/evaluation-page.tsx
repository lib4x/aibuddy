import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { NavPanelHeader } from "@aibuddy/app/components/layout/nav-panel-header";
import { ScrollAreaShadow } from "@aibuddy/app/components/ui/scroll-area-shadow";
import { SegmentedControl } from "@aibuddy/app/components/ui/segmented-control";
import { Tabs, TabsList, TabsTrigger } from "@aibuddy/app/components/ui/tabs";
import { FilterBar, FilterBarLabel } from "@aibuddy/web-admin/components/filter-bar";

import { SCOPE_FACTORS, type ScopeId } from "./data";
import { OverviewView } from "./overview-view";
import { RunView } from "./run-view";

type ViewMode = "overview" | "run";
type RangeValue = "7" | "30" | "90";

/**
 * Agent 评估页 —— 两个视图：
 *  overview  线上聚合（按天）+ 离线版本演进对比
 *  run       单个长程任务的轮/步轨迹与里程碑判定
 */
export function EvaluationPage() {
  const { t } = useTranslation("evaluation");
  const [view, setView] = useState<ViewMode>("overview");
  const [range, setRange] = useState<RangeValue>("30");
  const [scope, setScope] = useState<ScopeId>("all");

  const rangeOptions = useMemo(
    () => (["7", "30", "90"] as RangeValue[]).map((days) => ({ value: days, label: t("page.rangeDays", { days }) })),
    [t],
  );

  const scopeOptions = useMemo(
    () => (Object.keys(SCOPE_FACTORS) as ScopeId[]).map((id) => ({ value: id, label: t(`page.scope.${id}`) })),
    [t],
  );

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <NavPanelHeader
        left={
          <div className="flex min-w-0 items-baseline gap-2.5">
            <h1 className="shrink-0 text-sm font-semibold">{t("page.title")}</h1>
            <span className="text-muted-foreground hidden truncate text-xs tabular-nums lg:inline">
              {t("page.sampleSummary")}
            </span>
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
              <FilterBarLabel>{t("page.scopeLabel")}</FilterBarLabel>
              <SegmentedControl
                size="default"
                value={scope}
                onChange={setScope}
                options={scopeOptions}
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
          {view === "overview" ? <OverviewView rangeDays={Number(range)} scope={scope} /> : <RunView />}
        </div>
      </ScrollAreaShadow>
    </div>
  );
}
