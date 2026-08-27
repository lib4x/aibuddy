import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { FilterState, FilterValue } from "@/lib/filter";
import { cn } from "@/lib/utils";
import { FilterBar } from "@/components/filter/filter-bar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useRouter } from "@/context/router-context";
import { useCompanies, useOpportunities, useReviewQueue } from "@/hooks/queries/use-workbench";

import { OpportunityFeedCard } from "./components/opportunity-feed-card";
import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { ROLES, type Density, type Fresh, type SigKey } from "./data";
import { toMockCompanyMap, toMockOpp } from "./lib/from-backend";
import { filterOpps, OPP_FILTERS, oppVM, type OppVM } from "./lib/opportunity-vm";
import { useWorkbenchUIStore } from "./store/workbench-store";

const DENSITY_CHIPS: Density[] = ["comfy", "full"];

function segClass(active: boolean): string {
  return cn(
    "h-6.5 cursor-pointer rounded-md border-none px-3 text-xs font-medium",
    active ? "bg-card text-foreground shadow-sm" : "bg-transparent text-muted-foreground",
  );
}

/** 工作台 · 商机雷达 —— 设计稿 isRadar 分支 */
export function WorkbenchPage() {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const s = useWorkbenchUIStore();

  const { data: companies = [] } = useCompanies();
  const { data: opps = [] } = useOpportunities();
  const { data: reviewItems = [] } = useReviewQueue();
  const companiesById = useMemo(() => toMockCompanyMap(companies), [companies]);
  const mockOpps = useMemo(() => opps.map(toMockOpp), [opps]);

  const filterState: FilterState = { industry: s.industry, sigs: s.sigs, minScore: s.minScore, fresh: s.fresh };
  const onFilterChange = (id: string, value: FilterValue) => {
    if (id === "industry" && typeof value === "string") s.setIndustry(value);
    else if (id === "sigs" && Array.isArray(value)) s.setSigs(value as SigKey[]);
    else if (id === "minScore" && typeof value === "number") s.setMinScore(value);
    else if (id === "fresh" && typeof value === "string") s.setFresh(value as Fresh | "all");
  };

  const list = useMemo(
    () =>
      filterOpps(
        { q: s.q, industry: s.industry, sigs: s.sigs, minScore: s.minScore, fresh: s.fresh },
        mockOpps,
        companiesById,
      ).map((o) => oppVM(o, { density: s.density, claimedBy: s.claimed[o.id] })),
    [s.q, s.industry, s.sigs, s.minScore, s.fresh, s.density, s.claimed, mockOpps, companiesById],
  );

  // 设计稿：认领先弹确认框（费率、负责人、跟进备注），确认后才入库
  const onClaim = (vm: OppVM) => {
    if (vm.claimed) return;
    s.openModal({ type: "claim", oppId: vm.id, company: vm.company, title: vm.title, score: vm.score });
  };

  const strip = ROLES[s.role].strip;

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: t("nav.radar") }]} />

      <ScrollArea className="h-full w-full">
        <div className="px-7 pt-6 pb-18">
          <div className="mb-4.5 flex items-end gap-4">
            <div className="flex-1">
              <h1 className="mb-1.5 text-2xl font-semibold tracking-tight">{t("radar.title")}</h1>
              <div className="text-muted-foreground text-sm">{t("radar.summary", { count: list.length })}</div>
            </div>
            <div className="flex gap-2">
              {reviewItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => navigate("/workbench/review")}
                  className="border-warning/40 bg-warning/10 text-warning inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border px-3 text-xs font-medium"
                >
                  {t("review.badge", { count: reviewItems.length })}
                </button>
              )}
              <div className="bg-muted flex gap-0.5 rounded-md p-[3px]">
                {DENSITY_CHIPS.map((k) => (
                  <button key={k} type="button" onClick={() => s.setDensity(k)} className={segClass(s.density === k)}>
                    {t(`density.${k}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 角色 KPI 条 —— 四个角色各有一套指标 */}
          <div className="mb-4.5 grid grid-cols-2 gap-3 xl:grid-cols-4">
            {strip.map(([label, value, delta]) => (
              <div key={label} className="bg-card border-border rounded-lg border px-4 py-3.5">
                <div className="text-muted-foreground mb-1.5 text-xs">{label}</div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-semibold tracking-tight">{value}</span>
                  <span
                    className={cn(
                      "text-xs",
                      delta.startsWith("逾期")
                        ? "text-destructive"
                        : delta === "—"
                          ? "text-muted-foreground/60"
                          : "text-success",
                    )}
                  >
                    {delta}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <FilterBar
            defs={OPP_FILTERS}
            state={filterState}
            onChange={onFilterChange}
            onReset={s.resetFilters}
            t={t}
            className="mb-4"
          />

          <div className="flex flex-col gap-3">
            {list.map((vm) => (
              <OpportunityFeedCard key={vm.id} vm={vm} onClaim={onClaim} />
            ))}
            {list.length === 0 && (
              <div className="bg-card border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
                {t("radar.empty")}
              </div>
            )}
          </div>
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}
