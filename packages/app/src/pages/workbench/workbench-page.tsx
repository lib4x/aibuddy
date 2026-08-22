import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";
import { useCompanies, useOpportunities, useReviewQueue } from "@/hooks/queries/use-workbench";

import { OpportunityFeedCard } from "./components/opportunity-feed-card";
import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { ROLES, SIG, type Density, type Fresh, type SigKey } from "./data";
import { toMockCompanyMap, toMockOpp } from "./lib/from-backend";
import { filterOpps, oppVM, type OppVM } from "./lib/opportunity-vm";
import { useWorkbenchUIStore } from "./store/workbench-store";

// value = 过滤键（对齐 company.industry 数据，须保持原样）；labelKey = i18n 键。
const INDUSTRY_CHIPS: [string, string][] = [
  ["all", "all"], ["AI", "ai"], ["医疗", "medical"], ["创新药", "pharma"],
];
const FRESH_CHIPS: [Fresh | "all", string][] = [
  ["all", "all"], ["today", "today"], ["week", "week"], ["month", "month"],
];
const DENSITY_CHIPS: Density[] = ["compact", "comfy", "full"];

function segClass(active: boolean): string {
  return cn(
    "h-6.5 cursor-pointer rounded-md border-none px-3 text-xs font-medium",
    active ? "bg-card text-foreground shadow-sm" : "bg-transparent text-muted-foreground",
  );
}
function chipClass(active: boolean): string {
  return cn(
    "cursor-pointer rounded-full border px-[11px] py-1 text-xs",
    active ? "border-foreground bg-foreground text-background" : "border-border bg-card text-muted-foreground",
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

  const list = useMemo(
    () =>
      filterOpps(
        { q: s.q, industry: s.industry, sigs: s.sigs, minScore: s.minScore, fresh: s.fresh },
        mockOpps,
        companiesById,
      ).map((o) => oppVM(o, { density: s.density, claimedBy: s.claimed[o.id] })),
    [s.q, s.industry, s.sigs, s.minScore, s.fresh, s.density, s.claimed, mockOpps, companiesById],
  );

  const prioCols = useMemo(() => {
    const defs = [
      { key: "p0" as const, threshold: 85, dot: "bg-primary" },
      { key: "p1" as const, threshold: 70, dot: "bg-muted-foreground" },
      { key: "p2" as const, threshold: 0, dot: "bg-muted-foreground/50" },
    ];
    return defs.map((c, i) => {
      const upper = i === 0 ? 999 : defs[i - 1].threshold;
      const items = list.filter((o) => o.score >= c.threshold && o.score < upper);
      return { ...c, count: items.length, items };
    });
  }, [list]);

  // 设计稿：认领先弹确认框（费率、负责人、跟进备注），确认后才入库
  const onClaim = (vm: OppVM) => {
    if (vm.claimed) return;
    s.openModal({ type: "claim", oppId: vm.id, company: vm.company, title: vm.title, score: vm.score });
  };

  const strip = ROLES[s.role].strip;

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader title={t("common.headerTitle")} />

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
                <button type="button" onClick={() => s.setHomeMode("feed")} className={segClass(s.homeMode === "feed")}>
                  {t("radar.mode.feed")}
                </button>
                <button type="button" onClick={() => s.setHomeMode("board")} className={segClass(s.homeMode === "board")}>
                  {t("radar.mode.board")}
                </button>
              </div>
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

          {/* 三段筛选器：行业 / 信号类型 / 商机分 + 时效 */}
          <div className="bg-card border-border mb-4 flex flex-col gap-3 rounded-lg border px-4 py-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-muted-foreground w-14 shrink-0 text-xs">{t("filter.industry")}</span>
              {INDUSTRY_CHIPS.map(([value, labelKey]) => (
                <button key={value} type="button" onClick={() => s.setIndustry(value)} className={chipClass(s.industry === value)}>
                  {t(`industry.${labelKey}`)}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-muted-foreground w-14 shrink-0 text-xs">{t("filter.signalType")}</span>
              {(Object.keys(SIG) as SigKey[]).map((k) => (
                <button key={k} type="button" onClick={() => s.toggleSig(k)} className={chipClass(s.sigs.includes(k))}>
                  {t(`sig.${k}`)}
                </button>
              ))}
            </div>

            <div className="border-muted flex flex-wrap items-center gap-4 border-t pt-3">
              <span className="text-muted-foreground w-14 shrink-0 text-xs">{t("filter.score")}</span>
              <input
                type="range"
                min={40}
                max={95}
                step={1}
                value={s.minScore}
                onChange={(e) => s.setMinScore(Number(e.target.value))}
                className="accent-primary w-[180px]"
              />
              <span className="text-muted-foreground text-xs tabular-nums">≥ {s.minScore}</span>
              <span className="bg-border h-4 w-px" />
              <span className="text-muted-foreground text-xs">{t("filter.freshness")}</span>
              {FRESH_CHIPS.map(([k, labelKey]) => (
                <button key={k} type="button" onClick={() => s.setFresh(k)} className={chipClass(s.fresh === k)}>
                  {t(`fresh.${labelKey}`)}
                </button>
              ))}
              <div className="flex-1" />
              <button
                type="button"
                onClick={s.resetFilters}
                className="text-muted-foreground cursor-pointer border-none bg-transparent text-xs"
              >
                {t("filter.reset")}
              </button>
            </div>
          </div>

          {s.homeMode === "feed" ? (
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
          ) : (
            <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-3">
              {prioCols.map((col) => (
                <div key={col.key} className="bg-card border-border rounded-lg border p-3">
                  <div className="mb-3 flex items-center gap-2 px-0.5">
                    <span className={cn("h-1.5 w-1.5 rounded-full", col.dot)} />
                    <span className="text-sm font-semibold">{t(`radar.prio.${col.key}.title`)}</span>
                    <span className="text-muted-foreground text-xs">{col.count}</span>
                    <div className="flex-1" />
                    <span className="text-muted-foreground text-xs">{t(`radar.prio.${col.key}.hint`)}</span>
                  </div>
                  <div className="flex flex-col gap-2">
                    {col.items.map((vm) => (
                      <div
                        key={vm.id}
                        onClick={() => navigate(`/workbench/companies/${vm.coId}`)}
                        className="border-border bg-card cursor-pointer rounded-md border p-3"
                      >
                        <div className="mb-1.5 flex items-center gap-2">
                          <span className="flex-1 text-sm font-semibold">{vm.company}</span>
                          <span className={vm.scoreSmallClass}>{vm.score}</span>
                        </div>
                        <div className="text-muted-foreground mb-2 text-xs leading-normal text-pretty">{vm.title}</div>
                        <div className="flex items-center gap-1.5">
                          <span className={vm.sigBadgeClass}>{vm.sigLabel}</span>
                          <span className="text-muted-foreground text-xs">{vm.time}</span>
                          <div className="flex-1" />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onClaim(vm);
                            }}
                            className={vm.miniClaimClass}
                          >
                            {vm.claimed ? t("claim.claimed") : t("claim.action")}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}
