import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, Loader2, PencilLine, Radar, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useSearchParams } from "react-router-dom";

import { normalizeFacetValue, type Company, type JobPosting } from "@aibuddy/common";

import { formatRelativeTime } from "@/lib/relative-time";
import { cn } from "@/lib/utils";
import { CopilotHost, useCopilot } from "@/components/copilot/copilot-host";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useRouter } from "@/context/router-context";
import {
  useCompanies,
  useCompanyDetail,
  useCompanyJobs,
  useOpenIntel,
  useTalentFlow,
} from "@/hooks/queries/use-workbench";

import {
  HiringTab,
  InsiderTab,
  OrgTab,
  RelationsTab,
  RiskTab,
  SignalsTab,
  VerdictCard,
} from "./components/company/tabs";
import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { COMPANIES } from "./data";
import { companyVM } from "./lib/company-vm";
import { toMockCompany, toMockCompanyMap, toMockExtra } from "./lib/from-backend";
import { useWorkbenchUIStore } from "./store/workbench-store";

// 视图重构:总览毕业进左侧「作战面板」;右侧 tab 只留纯证据。
// relations 仅集团型企业(有母/子公司)出现;reg(工商)仅真实后端公司出现。
const ALL_TAB_IDS = ["insight", "signals", "org", "hiring", "relations", "insider", "risk", "reg"] as const;
type TabId = (typeof ALL_TAB_IDS)[number];

// 分区补齐 —— 按“这段采不采得到公开源”分档,feasibility 驱动 banner:
//   ai     = 有真实源路径(公网搜索 / 招聘站 curl / 库内派生)→ 弹「补齐这块」进情报官,发这条 section-scoped prompt;
//   manual = 无公开源(口碑/风险,登录墙站点不在范围)→ 只给手动导向提示,不弹 AI CTA(避免过度承诺)。
// playbook 按 prompt 路由到对应阶段;块级不再各自触发 AI(只留手动)。
type SectionFill = { kind: "ai"; prompt: string } | { kind: "manual" };
const SECTION_FILL: Partial<Record<TabId, SectionFill>> = {
  // insight/pitch 的补齐已移到左侧作战面板(verdict 空态的 FillSlot);tab 级只保留深度段。
  org: {
    kind: "ai",
    prompt: "补齐组织的部门构成(从企业招聘站按招聘口径聚合),这一块;人才流动由平台自动派生,不用你补。",
  },
  hiring: {
    kind: "ai",
    prompt: "深挖招聘与薪资:招聘节奏、岗位停留、薪酬带宽(薪酬读在招职位派生给我确认),这一块。",
  },
  risk: { kind: "manual" },
};

/** 工作台 · 企业 360 —— 设计稿 isCompany 分支 */
export function CompanyPage({ id }: { id: string }) {
  // 商机情报官对话停靠在右侧(CopilotHost),与求职教练同一套底层。
  return (
    <CopilotHost>
      <CompanyDetailView id={id} />
    </CopilotHost>
  );
}

function CompanyDetailView({ id }: { id: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const fire = useWorkbenchUIStore((s) => s.fire);
  const copilot = useCopilot();
  const queryClient = useQueryClient();
  const openIntel = useOpenIntel();

  const { data: detail, isLoading } = useCompanyDetail(id);
  const { data: companies = [] } = useCompanies();
  const { data: openJobs = [] } = useCompanyJobs(id);
  const { data: talentFlow } = useTalentFlow(id);
  // 情报官:开(find-or-create)这家的交互式富化对话,停靠右侧;`seed` = 分区/块级「AI 补齐」的聚焦
  // prompt(整家入口省略)。新建 task 时 seed 就是 kickoff(自动发);已存在则把 seed 作为新一轮发进去。
  // 关闭后刷新 360 反映 agent 的改动。
  const launchIntel = (seed?: string) => {
    openIntel.mutate(
      { id, seed },
      {
        onSuccess: ({ taskId, created }) => {
          copilot.open({
            taskId,
            title: t("company.intel.panelTitle", { defaultValue: "商机情报官" }),
            subtitle: detail?.company.name,
            icon: <Radar className="size-3.5" />,
            placeholder: t("company.intel.composer", { defaultValue: "顺着建议点,或直接说要补什么…" }),
            // Fresh task → auto-run its kickoff; reopen → never auto-continue a stopped/aborted turn.
            autoStart: created,
            // Refetch the 360 each time a turn settles → tool-filled sections show live (not only on close).
            onTurnSettled: () => void queryClient.invalidateQueries({ queryKey: ["workbench", "company", id] }),
            onClose: () => void queryClient.invalidateQueries({ queryKey: ["workbench", "company", id] }),
          });
          // A fresh task's own seed already carries the kickoff; for an existing task, push the scoped
          // section prompt into the conversation as a new turn.
          if (!created && seed) copilot.send(seed);
        },
      },
    );
  };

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
    () =>
      co ? ALL_TAB_IDS.filter((x) => (x !== "relations" || co.hasRelations) && (x !== "reg" || Boolean(detail))) : [],
    [co, detail],
  );

  // 支持 ?tab=insider 深链 —— 用 react-router 的 useSearchParams 读 location,
  // 桌面 HashRouter 下也能取到(window.location.search 在 hash 路由下恒为空)。
  const [searchParams] = useSearchParams();
  const [tab, setTab] = useState<TabId>(() => {
    const wanted = searchParams.get("tab");
    return ALL_TAB_IDS.some((x) => x === wanted) ? (wanted as TabId) : "insight";
  });
  // Keep the active tab in sync with ?tab= so in-page deep links (信号时间轴 / 商机的
  // 「可交付职位」→ ?tab=hiring) switch the tab even when already on this company.
  const tabParam = searchParams.get("tab");
  useEffect(() => {
    if (tabParam && ALL_TAB_IDS.some((x) => x === tabParam)) setTab(tabParam as TabId);
  }, [tabParam]);
  // 深链到当前不可用的 tab(relations 无集团 / reg 无后端 / 旧 overview 链接)时回退到洞察
  const activeTab: TabId = tabIds.includes(tab) ? tab : "insight";
  // 分区补齐入口只在真实后端公司(有 detail)上出现;kind 决定弹 AI CTA 还是手动提示。
  const sectionFill = detail ? SECTION_FILL[activeTab] : undefined;

  if (!co) {
    return (
      <div className="bg-background relative flex h-full min-w-0 flex-1 flex-col">
        <WorkbenchHeader crumbs={[{ label: t("nav.radar"), to: "/workbench" }]} />
        <div className="text-muted-foreground flex flex-1 items-center justify-center text-sm">
          {isLoading ? t("common.loading") : t("company.notFound")}
        </div>
      </div>
    );
  }

  // 顶栏只放 BD 主动作(认领/关注)—— "对这家公司做什么"。数据补全(情报补全)不在这里,
  // 它跟着身份卡第一行右侧的「情报补全」CTA。
  const headerActions = (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => fire(t("company.toast.claimed", { name: co.name }))}
        className="bg-primary text-primary-foreground h-8 cursor-pointer rounded-md border-none px-3 text-xs font-medium"
      >
        {t("company.actions.claim")}
      </button>
      <button
        type="button"
        onClick={() => fire(t("company.toast.watched"))}
        className="bg-card text-foreground border-border h-8 cursor-pointer rounded-md border px-3 text-xs font-medium"
      >
        {t("company.actions.watch")}
      </button>
    </div>
  );

  return (
    <div className="bg-background relative flex h-full min-w-0 flex-1 flex-col">
      <WorkbenchHeader
        crumbs={[{ label: t("nav.radar"), to: "/workbench" }, { label: co.name }]}
        right={headerActions}
      />

      <ScrollArea className="min-h-0 w-full flex-1">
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
                  <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs" title={co.industry}>
                    {normalizeFacetValue(co.industry)}
                  </span>
                  <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs" title={co.stage}>
                    {normalizeFacetValue(co.stage)}
                  </span>
                  {co.hasParent && co.scope && (
                    <span className="text-primary border-primary/30 bg-primary/5 rounded-full border px-2 py-0.5 text-xs">
                      {t("company.scopeTag", { scope: co.scope })}
                    </span>
                  )}

                  {/* 资料补全 —— 数据维护动作与富化状态同框,贴第一行右侧(不入全局顶栏,那里只放 BD 动作) */}
                  {detail && (
                    <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
                      <button
                        type="button"
                        onClick={() => launchIntel()}
                        disabled={openIntel.isPending || copilot.busy}
                        className="text-primary inline-flex items-center gap-1 text-xs font-medium disabled:opacity-50"
                      >
                        {openIntel.isPending ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Radar className="h-3.5 w-3.5" />
                        )}
                        {detail.company.intelTaskId
                          ? t("company.intel.resume", { defaultValue: "继续情报" })
                          : t("company.intel.action", { defaultValue: "情报补全" })}
                      </button>
                    </div>
                  )}
                </div>
                <div className="text-muted-foreground mb-2.5 text-sm leading-relaxed text-pretty">{co.desc}</div>
                <div className="text-muted-foreground flex flex-wrap gap-4.5 text-xs">
                  <span>{co.city}</span>
                  <span>{co.size}</span>
                  <span>{co.founded}</span>
                  <span>{co.investors}</span>
                </div>
                {co.hasParent && (
                  <div className="text-muted-foreground/70 mt-2 text-xs leading-relaxed text-pretty">
                    {t("company.scopeNote")}
                  </div>
                )}
              </div>
            </div>
            {/* 商机分等 KPI 独立成行(不与结论拼接);商机分未评时显示"待评分" */}
            <div className="mt-5 flex flex-wrap gap-8 gap-y-3">
              {co.kpis.map((k) => (
                <div key={k.label}>
                  <div className="text-muted-foreground mb-1 text-xs">{k.label}</div>
                  <div className="text-lg font-semibold tracking-tight">{k.value}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Tab 栏 —— 整行,承载分隔线;选中项下划线压在线上。「洞察」为首(承接毕业的总览)。 */}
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

          {/* 内容全宽 —— 情报官(CopilotHost)按需右滑时,内容只让位一次,不再左右双栏夹击 */}
          <div className="px-7 pt-5">
            {/* 分区补齐入口 —— AI 档弹「补齐这块」进情报官;manual 档(无公开源)只给手动导向提示 */}
            {sectionFill?.kind === "manual" ? (
              <div className="border-border/70 mb-5 flex items-center gap-3 rounded-lg border border-dashed px-4 py-3">
                <span className="bg-muted text-muted-foreground flex h-8 w-8 shrink-0 items-center justify-center rounded-md">
                  <PencilLine className="h-4 w-4" />
                </span>
                <p className="text-muted-foreground min-w-0 flex-1 text-xs leading-relaxed text-pretty">
                  {t("company.intel.sectionManual")}
                </p>
              </div>
            ) : sectionFill?.kind === "ai" ? (
              <div className="border-border/70 mb-5 flex items-center gap-3 rounded-lg border border-dashed px-4 py-3">
                <span className="bg-primary/10 text-primary flex h-8 w-8 shrink-0 items-center justify-center rounded-md">
                  <Radar className="h-4 w-4" />
                </span>
                <p className="text-muted-foreground min-w-0 flex-1 text-xs leading-relaxed text-pretty">
                  {t("company.intel.sectionHint")}
                </p>
                <Button
                  size="sm"
                  onClick={() => launchIntel(sectionFill.prompt)}
                  disabled={openIntel.isPending || copilot.busy}
                  className="h-8 shrink-0 gap-1.5"
                >
                  {openIntel.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5" />
                  )}
                  {t("company.intel.section", { defaultValue: "补齐这块" })}
                </Button>
              </div>
            ) : null}

            {/* 洞察 = BD 作战简报(承接毕业的总览):结论/理由/动作/开场白(可复制)/卖点·风险/该打的人/费率基数 */}
            {activeTab === "insight" && (
              <VerdictCard
                co={co}
                companyId={detail ? co.id : undefined}
                provenance={detail?.dossier?.sectionProvenance?.insight}
              />
            )}
            {activeTab === "signals" && <SignalsTab co={co} />}
            {activeTab === "relations" && <RelationsTab co={co} />}
            {activeTab === "org" && (
              <OrgTab
                co={co}
                flow={detail ? talentFlow : undefined}
                companyId={detail ? co.id : undefined}
                provenance={detail?.dossier?.sectionProvenance?.org}
              />
            )}
            {/* 招聘与薪酬 = 真实在招职位(job_posting) + 富化派生的招聘节奏/薪酬带宽(待富化空态) */}
            {activeTab === "hiring" && (
              <>
                <OpenJobsCard jobs={openJobs} />
                <HiringTab
                  co={co}
                  companyId={detail ? co.id : undefined}
                  provenance={detail?.dossier?.sectionProvenance?.hiring}
                />
              </>
            )}
            {activeTab === "insider" && <InsiderTab coId={co.id} coName={co.name} />}
            {activeTab === "risk" && (
              <RiskTab
                co={co}
                companyId={detail ? co.id : undefined}
                provenance={detail?.dossier?.sectionProvenance?.reputation}
              />
            )}
            {activeTab === "reg" && detail ? <RegistrationCard company={detail.company} /> : null}
          </div>
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}

/** 工商信息 — rendered straight from the real company row (registration + benefits + values). */
function RegistrationCard({ company }: { company: Company }) {
  const { t } = useTranslation("workbench");
  const r = company.registration;
  const rows: [string, string][] = r
    ? ([
        [t("company.reg.legalRep"), r.legalRepresentative ?? ""],
        [t("company.reg.capital"), r.registeredCapital ?? ""],
        [t("company.reg.founded"), r.foundedDate ?? (company.foundedYear ? String(company.foundedYear) : "")],
        [t("company.reg.regStatus"), r.status ?? ""],
        [t("company.reg.authority"), r.registrationAuthority ?? ""],
        [t("company.reg.stock"), r.stockCode ?? ""],
      ].filter(([, v]) => Boolean(v)) as [string, string][])
    : [];
  if (!rows.length && !company.benefits.length && !company.values.length && !r?.businessScope) return null;

  return (
    <div className="bg-card border-border mb-4 rounded-[12px] border p-5">
      <div className="mb-3.5 text-sm font-semibold">{t("company.reg.title")}</div>
      {rows.length > 0 ? (
        <dl className="grid grid-cols-1 gap-x-10 gap-y-2.5 sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex items-baseline gap-3 text-sm">
              <dt className="text-muted-foreground w-20 shrink-0 text-xs">{k}</dt>
              <dd className="text-foreground min-w-0">{v}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {r?.businessScope ? (
        <div className="mt-3.5">
          <div className="text-muted-foreground mb-1 text-xs">{t("company.reg.scope")}</div>
          <p className="text-foreground/85 text-xs leading-relaxed text-pretty">{r.businessScope}</p>
        </div>
      ) : null}
      {company.benefits.length > 0 ? (
        <div className="mt-3.5">
          <div className="text-muted-foreground mb-1.5 text-xs">{t("company.reg.benefits")}</div>
          <div className="flex flex-wrap gap-1.5">
            {company.benefits.map((b, i) => (
              <span key={i} className="text-muted-foreground bg-muted rounded-md px-2 py-0.5 text-xs">
                {b}
              </span>
            ))}
          </div>
        </div>
      ) : null}
      {company.values.length > 0 ? (
        <div className="mt-3">
          <div className="text-muted-foreground mb-1.5 text-xs">{t("company.reg.values")}</div>
          <div className="flex flex-wrap gap-1.5">
            {company.values.map((v, i) => (
              <span key={i} className="text-primary bg-primary/10 rounded-full px-2.5 py-0.5 text-xs">
                {v}
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** 在招职位 — the company's real job postings (job_posting), not dossier-derived hiring. Each row opens the job's 交付详情. */
function OpenJobsCard({ jobs }: { jobs: JobPosting[] }) {
  const { t } = useTranslation("workbench");
  return (
    <div className="bg-card border-border mb-4 rounded-[12px] border p-5">
      <div className="mb-3.5 flex items-center gap-2">
        <span className="text-sm font-semibold">{t("company.jobs.title")}</span>
        {jobs.length > 0 ? (
          <span className="text-muted-foreground text-xs">{t("company.jobs.count", { count: jobs.length })}</span>
        ) : null}
      </div>
      {jobs.length === 0 ? (
        <div className="text-muted-foreground/70 text-sm">{t("company.jobs.empty")}</div>
      ) : (
        <div className="flex flex-col gap-2">
          {jobs.map((job) => (
            <JobRow key={job.id} job={job} />
          ))}
        </div>
      )}
    </div>
  );
}

/** 单个在招职位行 —— 标题 + 薪资醒目一行,地点/经验/级别/部门为浅色 meta,右侧更新时间。 */
function JobRow({ job }: { job: JobPosting }) {
  const { t, i18n } = useTranslation("workbench");
  const { navigate } = useRouter();
  const meta = [
    job.district ? `${job.city}·${job.district}` : job.city,
    job.experience,
    job.seniority,
    job.department,
  ].filter(Boolean) as string[];
  const updatedTs = Date.parse(job.discoveredAt);

  return (
    <button
      type="button"
      onClick={() => navigate(`/workbench/jobs/${job.id}`)}
      className="border-border hover:border-primary/40 hover:bg-muted/30 group w-full rounded-md border p-3.5 text-left transition-colors"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          {/* line 1 — 标题 + 薪资 */}
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <span className="group-hover:text-primary text-[15px] font-semibold tracking-tight">{job.title}</span>
            {job.salary ? (
              <span className="text-primary text-[13px] font-semibold tabular-nums">
                {t("company.jobs.salary", { min: job.salary.min, max: job.salary.max })}
              </span>
            ) : null}
          </div>
          {/* line 2 — 地点 · 经验 · 级别 · 部门 */}
          {meta.length > 0 ? (
            <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 text-xs">
              {meta.map((m, i) => (
                <span key={i} className="flex items-center gap-x-2">
                  {i > 0 ? <span className="text-border">|</span> : null}
                  {m}
                </span>
              ))}
            </div>
          ) : null}
        </div>
        {/* right — 更新时间 + HC */}
        <div className="text-muted-foreground/80 shrink-0 text-right text-xs">
          {!Number.isNaN(updatedTs) ? (
            <div>{t("company.jobs.updated", { time: formatRelativeTime(updatedTs, i18n.language) })}</div>
          ) : null}
          {job.openings > 1 ? <div className="mt-1">{t("company.jobs.hc", { count: job.openings })}</div> : null}
        </div>
      </div>
    </button>
  );
}
