import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useRouter } from "@/context/router-context";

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

  const co = useMemo(() => companyVM(id), [id]);
  const tabIds = useMemo(() => ALL_TAB_IDS.filter((x) => x !== "relations" || co.hasRelations), [co.hasRelations]);

  // 支持 ?tab=insider 深链 —— 人才库与人才 360 会直接跳到「简历反推」
  const [tab, setTab] = useState<TabId>(() => {
    if (typeof window === "undefined") return "overview";
    const wanted = new URLSearchParams(window.location.search).get("tab");
    return ALL_TAB_IDS.some((x) => x === wanted) ? (wanted as TabId) : "overview";
  });
  const [c360, setC360] = useState<"timeline" | "module">("timeline");
  // relations 深链到无集团结构的企业时回退
  const activeTab: TabId = tab === "relations" && !co.hasRelations ? "overview" : tab;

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
