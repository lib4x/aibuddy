import { useMemo, useState } from "react";
import { ChevronRight, Layers, Loader2, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useRouter } from "@/context/router-context";
import { useCompanies, useCompanyDetail, useDeepEnrichCompany, useEnrichCompany } from "@/hooks/queries/use-workbench";

import {
  HiringTab,
  InsiderTab,
  OrgTab,
  OverviewModules,
  OverviewTimeline,
  RelationsTab,
  RiskTab,
  SignalsTab,
  VerdictCard,
} from "./components/company/tabs";
import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { COMPANIES } from "./data";
import { toMockCompany, toMockCompanyMap, toMockExtra } from "./lib/from-backend";
import { companyVM } from "./lib/company-vm";
import { useWorkbenchUIStore } from "./store/workbench-store";

// relations 是条件 tab —— 仅集团型企业（有母/子公司）出现
const ALL_TAB_IDS = ["overview", "relations", "signals", "org", "hiring", "insider", "risk"] as const;
type TabId = (typeof ALL_TAB_IDS)[number];

function segClass(active: boolean): string {
  return cn(
    "h-6.5 cursor-pointer rounded-md border-none px-3 text-xs font-medium",
    active ? "bg-card text-foreground shadow-sm" : "bg-transparent text-muted-foreground",
  );
}

/** 工作台 · 企业 360 —— 设计稿 isCompany 分支 */
export function CompanyPage({ id }: { id: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const fire = useWorkbenchUIStore((s) => s.fire);

  const { data: detail, isLoading } = useCompanyDetail(id);
  const { data: companies = [] } = useCompanies();
  const enrich = useEnrichCompany();
  const deepEnrich = useDeepEnrichCompany();

  // Enrichment state drives the header badge + trigger. Only real backend companies
  // (detail present) can be enriched; mock-link fallbacks have no dossier to deepen.
  const dossier = detail?.dossier ?? null;
  const enriching = dossier?.status === "enriching" || enrich.isPending || deepEnrich.isPending;
  const hasEnrichment = Boolean(
    dossier &&
      dossier.status !== "enriching" &&
      (dossier.insight.verdict !== "" ||
        dossier.pitch.opener !== "" ||
        Object.keys(dossier.sectionStatus ?? {}).length > 0),
  );
  // A `public_exhausted` deep section (org / hiring / reputation) is the work order
  // for the private (desktop browser MCP) pass — surface a 「私域深挖」trigger when any is flagged.
  const hasExhausted = Boolean(
    (["org", "hiring", "reputation"] as const).some((s) => dossier?.sectionStatus?.[s] === "public_exhausted"),
  );

  // 后端命中：拉取 360 + 全部公司（供关系/相似查找），适配为 VM 输入；
  // 未命中（旧 mock 链接）回退到 mock 常量。
  const co = useMemo(() => {
    if (detail) {
      const byId = toMockCompanyMap(companies);
      byId[detail.company.id] = toMockCompany(detail.company, detail.signals);
      return companyVM(detail.company.id, byId, toMockExtra(detail.dossier), detail.dossier?.sectionStatus);
    }
    if (COMPANIES[id]) return companyVM(id);
    return null;
  }, [detail, companies, id]);

  const tabIds = useMemo(
    () => (co ? ALL_TAB_IDS.filter((x) => x !== "relations" || co.hasRelations) : []),
    [co],
  );

  // 支持 ?tab=insider 深链 —— 用 react-router 的 useSearchParams 读 location,
  // 桌面 HashRouter 下也能取到(window.location.search 在 hash 路由下恒为空)。
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<TabId>(() => {
    const wanted = searchParams.get("tab");
    return ALL_TAB_IDS.some((x) => x === wanted) ? (wanted as TabId) : "overview";
  });
  const [c360, setC360] = useState<"timeline" | "module">("timeline");
  // relations 深链到无集团结构的企业时回退
  const activeTab: TabId = tab === "relations" && !co?.hasRelations ? "overview" : tab;

  if (!co) {
    return (
      <div className="bg-background relative flex min-w-0 flex-1 flex-col">
        <WorkbenchHeader title={t("common.headerTitle")} />
        <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">
          {isLoading ? t("common.loading") : t("company.notFound")}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader title={t("common.headerTitle")} />

      <ScrollArea className="h-full w-full">
        <div className="pb-18">
          {/* 企业头部 —— 卡片底，横跨整宽 */}
          <div className="bg-card px-7 pt-6 pb-4">
            <div className="flex flex-wrap items-start gap-4.5 gap-y-4">
              <div className="bg-foreground text-background flex h-14 w-14 shrink-0 items-center justify-center rounded-[12px] text-xl font-semibold">
                {co.initial}
              </div>
              <div className="min-w-0 flex-1">
                {co.parent && (
                  <div className="text-muted-foreground mb-1 flex flex-wrap items-center gap-1 text-xs">
                    {co.parent.id ? (
                      <button
                        type="button"
                        onClick={() => navigate(`/workbench/companies/${co.parent!.id}`)}
                        className="hover:text-foreground cursor-pointer border-none bg-transparent p-0 text-xs underline-offset-2 hover:underline"
                      >
                        {co.parent.name}
                      </button>
                    ) : (
                      <span>{co.parent.name}</span>
                    )}
                    <ChevronRight className="h-3 w-3 shrink-0" />
                    <span className="text-foreground/70">{co.relationToParent}</span>
                    {co.parent.meta && <span className="text-muted-foreground/70">· {co.parent.meta}</span>}
                  </div>
                )}
                <div className="mb-1.5 flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight">{co.name}</h1>
                  <span className="text-muted-foreground bg-muted rounded-full px-[9px] py-[3px] text-xs">
                    {co.industry}
                  </span>
                  <span className="text-muted-foreground bg-muted rounded-full px-[9px] py-[3px] text-xs">
                    {co.stage}
                  </span>
                  {co.hasParent && co.scope && (
                    <span className="text-primary border-primary/30 bg-primary/5 rounded-full border px-[9px] py-[3px] text-xs">
                      {t("company.scopeTag", { scope: co.scope })}
                    </span>
                  )}
                  {detail && enriching && (
                    <span className="text-primary border-primary/30 bg-primary/5 inline-flex items-center gap-1 rounded-full border px-[9px] py-[3px] text-xs">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      {t("company.enrich.enriching")}
                    </span>
                  )}
                  {detail && !enriching && hasEnrichment && (
                    <span className="text-muted-foreground bg-muted inline-flex items-center gap-1 rounded-full px-[9px] py-[3px] text-xs">
                      <Sparkles className="h-3 w-3" />
                      {t("company.enrich.enriched")}
                    </span>
                  )}
                </div>
                <div className="text-muted-foreground mb-2.5 max-w-[720px] text-sm leading-relaxed text-pretty">
                  {co.desc}
                </div>
                <div className="text-muted-foreground flex flex-wrap gap-4.5 text-xs">
                  <span>{co.city}</span>
                  <span>{co.size}</span>
                  <span>{co.founded}</span>
                  <span>{co.investors}</span>
                </div>
                {co.hasParent && (
                  <div className="text-muted-foreground/70 mt-2 max-w-[720px] text-xs leading-relaxed text-pretty">
                    {t("company.scopeNote")}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                {detail && (
                  <button
                    type="button"
                    disabled={enriching}
                    onClick={() => enrich.mutate(id)}
                    className="bg-card text-foreground border-border inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-4 text-sm font-medium disabled:cursor-default disabled:opacity-50"
                  >
                    {enriching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                    {hasEnrichment ? t("company.enrich.reenrich") : t("company.enrich.action")}
                  </button>
                )}
                {detail && hasExhausted && (
                  <button
                    type="button"
                    disabled={enriching}
                    onClick={() => deepEnrich.mutate(id)}
                    className="bg-card text-foreground border-border inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-md border px-4 text-sm font-medium disabled:cursor-default disabled:opacity-50"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    {t("company.enrich.deepAction")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => fire(t("company.toast.claimed", { name: co.name }))}
                  className="bg-primary text-primary-foreground h-9 cursor-pointer rounded-md border-none px-4 text-sm font-medium"
                >
                  {t("company.actions.claim")}
                </button>
                <button
                  type="button"
                  onClick={() => fire(t("company.toast.watched"))}
                  className="bg-card text-foreground border-border h-9 cursor-pointer rounded-md border px-4 text-sm font-medium"
                >
                  {t("company.actions.watch")}
                </button>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-8 gap-y-3">
              {co.kpis.map((k) => (
                <div key={k.label}>
                  <div className="text-muted-foreground mb-1 text-xs">{k.label}</div>
                  <div className="text-lg font-semibold tracking-tight">{k.value}</div>
                </div>
              ))}
              <div className="flex-1" />
              {activeTab === "overview" && (
                <div className="bg-muted mb-0.5 flex gap-0.5 self-end rounded-md p-[3px]">
                  <button type="button" onClick={() => setC360("timeline")} className={segClass(c360 === "timeline")}>
                    {t("company.view.timeline")}
                  </button>
                  <button type="button" onClick={() => setC360("module")} className={segClass(c360 === "module")}>
                    {t("company.view.module")}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Tab 栏 —— 独立整行，承载分隔线；选中项下划线压在分隔线上 */}
          <div className="bg-card border-border border-b">
            <div className="flex gap-[26px] overflow-x-auto px-7">
              {tabIds.map((id2) => (
                <button
                  key={id2}
                  type="button"
                  onClick={() => setTab(id2)}
                  className={cn(
                    "shrink-0 cursor-pointer border-b-2 bg-transparent py-3 text-sm font-medium whitespace-nowrap",
                    activeTab === id2
                      ? "text-foreground border-foreground"
                      : "text-muted-foreground border-transparent",
                  )}
                >
                  {t(`company.tab.${id2}`)}
                </button>
              ))}
            </div>
          </div>

          <div className="px-7 pt-5">
            {activeTab === "overview" && (
              <>
                <VerdictCard co={co} />
                {c360 === "timeline" ? <OverviewTimeline co={co} /> : <OverviewModules co={co} />}
              </>
            )}
            {activeTab === "relations" && <RelationsTab co={co} />}
            {activeTab === "signals" && <SignalsTab co={co} />}
            {activeTab === "org" && <OrgTab co={co} />}
            {activeTab === "hiring" && <HiringTab co={co} />}
            {activeTab === "insider" && <InsiderTab coId={co.id} coName={co.name} />}
            {activeTab === "risk" && <RiskTab co={co} />}
          </div>
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}
