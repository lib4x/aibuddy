import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";

import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { COMPANIES } from "./data";
import { JOBS } from "./jobs-data";
import { insiderFor, RESUMES } from "./resumes-data";
import { TALENTS } from "./talents-data";
import { useWorkbenchUIStore } from "./store/workbench-store";
import { INTENT_FILL, INTENT_TONE, intentLabelKey, intentPct } from "./styles";

// value = 过滤键（对齐 talent 数据，须保持原样）；labelKey = i18n 键。
const FUNC_CHIPS: [string, string][] = [
  ["all", "all"], ["AI 基础设施", "aiInfra"], ["多模态算法", "multimodal"],
  ["医疗注册", "medReg"], ["ToB 销售", "tobSales"],
];
const INTENT_CHIPS: [string, string][] = [["all", "all"], ["高", "high"], ["中", "mid"], ["低", "low"]];
const CITY_CHIPS: [string, string][] = [["all", "all"], ["上海", "sh"], ["苏州", "sz"], ["北京", "bj"], ["广州", "gz"]];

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

/** 工作台 · 人才库 —— 设计稿 isTalents 分支（按人才 / 按企业内线双视图） */
export function TalentsPage() {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const q = useWorkbenchUIStore((s) => s.q);
  const [view, setView] = useState<"people" | "company">("people");
  const [func, setFunc] = useState("all");
  const [intent, setIntent] = useState("all");
  const [city, setCity] = useState("all");

  const list = useMemo(() => {
    const kw = q.trim();
    return Object.values(TALENTS)
      .filter((c) => {
        if (func !== "all" && c.func !== func) return false;
        if (intent !== "all" && c.intent !== intent) return false;
        if (city !== "all" && c.city !== city) return false;
        if (kw && !(c.name + c.title + c.company + c.tags.join("")).includes(kw)) return false;
        return true;
      })
      .sort((a, b) => b.matches[0][1] - a.matches[0][1]);
  }, [q, func, intent, city]);

  const coverage = useMemo(
    () =>
      Object.keys(COMPANIES)
        .map((id) => ({ id, ins: insiderFor(id) }))
        .filter((x) => x.ins)
        .map((x) => {
          const ins = x.ins!;
          return {
            id: x.id,
            name: COMPANIES[x.id].name,
            industry: COMPANIES[x.id].industry,
            samples: t("talents.samples", { count: ins.samples }),
            confidence: t("talents.confidence", { level: ins.confidence }),
            intelCount: t("talents.intelCount", {
              count: ins.org.length + ins.comp.length + ins.stack.length + ins.interviews.length,
            }),
            people: ins.contributors.map((c) => c.name).join("、"),
            interviewNote: ins.interviews.length ? ins.interviews[0].note : t("talents.noInterview"),
          };
        }),
    [t],
  );

  const uncovered = useMemo(() => Object.keys(COMPANIES).filter((id) => !insiderFor(id)), []);

  const stats: [string, string, string][] = [
    [t("talents.stats.total"), String(Object.keys(TALENTS).length), "+3"],
    [t("talents.stats.active"), String(Object.values(TALENTS).filter((c) => c.intent === "高").length), "+2"],
    [t("talents.stats.withInsider"), t("talents.companiesCount", { count: coverage.length }), "—"],
    [t("talents.stats.monthTouch"), "18", "+5"],
  ];

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader title={t("common.headerTitle")} />

      <ScrollArea className="h-full w-full">
        <div className="px-7 pt-6 pb-18">
          <div className="mb-4.5 flex items-end gap-4">
            <div className="flex-1">
              <h1 className="mb-1.5 text-2xl font-semibold tracking-tight">{t("talents.title")}</h1>
              <div className="text-muted-foreground text-sm">
                {t("talents.summary", { people: list.length, companies: coverage.length })}
              </div>
            </div>
            <div className="bg-muted flex gap-0.5 rounded-md p-[3px]">
              <button type="button" onClick={() => setView("people")} className={segClass(view === "people")}>
                {t("talents.view.people")}
              </button>
              <button type="button" onClick={() => setView("company")} className={segClass(view === "company")}>
                {t("talents.view.company")}
              </button>
            </div>
          </div>

          <div className="mb-4.5 grid grid-cols-2 gap-3 xl:grid-cols-4">
            {stats.map(([label, value, delta]) => (
              <div key={label} className="bg-card border-border rounded-lg border px-4 py-3.5">
                <div className="text-muted-foreground mb-1.5 text-xs">{label}</div>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-2xl font-semibold tracking-tight">{value}</span>
                  <span className={cn("text-xs", delta === "—" ? "text-muted-foreground/60" : "text-success")}>{delta}</span>
                </div>
              </div>
            ))}
          </div>

          {view === "people" ? (
            <>
              <div className="bg-card border-border mb-4 flex flex-col gap-3 rounded-lg border px-4 py-3.5">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="text-muted-foreground w-14 shrink-0 text-xs">{t("talents.filter.func")}</span>
                  {FUNC_CHIPS.map(([k, labelKey]) => (
                    <button key={k} type="button" onClick={() => setFunc(k)} className={chipClass(func === k)}>
                      {t(`talents.func.${labelKey}`)}
                    </button>
                  ))}
                </div>
                <div className="border-muted flex flex-wrap items-center gap-4 border-t pt-3">
                  <span className="text-muted-foreground w-14 shrink-0 text-xs">{t("talents.filter.intent")}</span>
                  {INTENT_CHIPS.map(([k, labelKey]) => (
                    <button key={k} type="button" onClick={() => setIntent(k)} className={chipClass(intent === k)}>
                      {t(`talents.intentFilter.${labelKey}`)}
                    </button>
                  ))}
                  <span className="bg-border h-4 w-px" />
                  <span className="text-muted-foreground text-xs">{t("talents.filter.city")}</span>
                  {CITY_CHIPS.map(([k, labelKey]) => (
                    <button key={k} type="button" onClick={() => setCity(k)} className={chipClass(city === k)}>
                      {t(`talents.city.${labelKey}`)}
                    </button>
                  ))}
                  <div className="flex-1" />
                  <button
                    type="button"
                    onClick={() => { setFunc("all"); setIntent("all"); setCity("all"); }}
                    className="text-muted-foreground cursor-pointer border-none bg-transparent text-xs"
                  >
                    {t("filter.reset")}
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-3">
                {list.map((c) => {
                  const topJob = JOBS[c.matches[0][0]];
                  const insiders = (RESUMES[c.id!]?.res || []).filter((r) => r.coId);
                  const risk = c.risks && c.risks.length && !c.risks[0].includes("尚未深访") ? c.risks[0] : "";
                  const lastTouch = c.touches!.length
                    ? t("talents.lastTouch", { date: c.touches![0][0], who: c.touches![0][1], count: c.touches!.length })
                    : t("talents.neverTouched");

                  return (
                    <div
                      key={c.id}
                      className="bg-card border-border grid grid-cols-[1fr_196px_212px] items-stretch rounded-[12px] border p-5"
                    >
                      <div className="flex min-w-0 gap-3.5 pr-5">
                        <div className="bg-muted text-foreground flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-sm font-semibold">
                          {c.initial}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="mb-1 flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => navigate(`/workbench/talents/${c.id}`)}
                              className="text-foreground cursor-pointer border-none bg-transparent p-0 text-sm font-semibold"
                            >
                              {c.name}
                            </button>
                            <span className={cn("rounded-full px-[9px] py-0.5 text-xs font-medium", INTENT_TONE[c.intent])}>
                              {t(`talent.intent.${intentLabelKey(c.intent)}`)}
                            </span>
                            <span className="text-muted-foreground text-xs">{c.updated}</span>
                          </div>
                          <div className="text-foreground mb-1 text-sm">{c.title} · {c.company}</div>
                          <div className="text-muted-foreground mb-2.5 text-xs">
                            {c.city} · {c.years} 年 · {c.func} · {t("talents.expect")} {c.want}
                          </div>
                          <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                            {c.tags.slice(0, 3).map((g) => (
                              <span key={g} className="text-muted-foreground bg-muted rounded-full px-[9px] py-0.5 text-xs">{g}</span>
                            ))}
                          </div>
                          <div className="mb-2 flex items-start gap-2">
                            <span className="text-muted-foreground w-13 shrink-0 pt-px text-xs">{t("talents.field.lastSignal")}</span>
                            <span className="text-foreground flex-1 text-xs leading-snug text-pretty">{c.signals![0][1]}</span>
                            <span className="text-muted-foreground shrink-0 text-xs">{c.signals![0][0]}</span>
                          </div>
                          <div className="mb-2 flex items-center gap-2">
                            <span className="text-muted-foreground w-13 shrink-0 text-xs">{t("talents.field.touch")}</span>
                            <span className={cn("text-xs", c.touches!.length ? "text-muted-foreground" : "text-muted-foreground/60")}>{lastTouch}</span>
                          </div>
                          {insiders.length > 0 && (
                            <div className="mb-2 flex flex-wrap items-center gap-2">
                              <span className="text-muted-foreground w-13 shrink-0 text-xs">{t("talents.field.insider")}</span>
                              {insiders.map((r) => (
                                <button
                                  key={r.coId}
                                  type="button"
                                  onClick={() => navigate(`/workbench/companies/${r.coId}?tab=insider`)}
                                  className="text-primary bg-primary/10 cursor-pointer rounded-full border-none px-[9px] py-0.5 text-xs"
                                >
                                  {COMPANIES[r.coId!].name} · {t("talents.canInfer")}
                                </button>
                              ))}
                            </div>
                          )}
                          {risk && (
                            <div className="flex items-start gap-2">
                              <span className="text-muted-foreground w-13 shrink-0 pt-px text-xs">{t("talents.field.caution")}</span>
                              <span className="text-warning flex-1 text-xs leading-snug text-pretty">{risk}</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="border-muted border-t px-0 pt-4 lg:border-t-0 lg:border-l lg:px-5 lg:pt-0">
                        <div className="text-muted-foreground mb-2.5 text-xs">
                          {c.skillsInferred ? t("talents.skillInferred") : t("talents.skillAssessed")}
                        </div>
                        <div className="flex flex-col gap-2">
                          {c.skills!.slice(0, 3).map(([label, v]) => (
                            <div key={label}>
                              <div className="mb-1 flex items-center gap-1.5">
                                <span className="text-muted-foreground flex-1 truncate text-xs">{label}</span>
                                <span className="text-muted-foreground text-2xs tabular-nums">{v}</span>
                              </div>
                              <span className="bg-muted block h-1 overflow-hidden rounded-full">
                                <span
                                  className={cn("block h-full rounded-full", c.skillsInferred ? "bg-muted-foreground" : "bg-foreground")}
                                  style={{ width: v + "%" }}
                                />
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="border-muted flex flex-col border-t pt-4 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-5">
                        <div className="text-muted-foreground mb-1.5 text-xs">{t("talents.bestMatch")}</div>
                        <button
                          type="button"
                          onClick={() => navigate(`/workbench/jobs/${c.matches[0][0]}`)}
                          className="mb-1 flex cursor-pointer items-baseline gap-2 border-none bg-transparent p-0 text-left"
                        >
                          <span className={cn("text-[22px] font-semibold tracking-tight", c.matches[0][1] >= 85 ? "text-foreground" : "text-muted-foreground")}>
                            {c.matches[0][1]}
                          </span>
                          <span className="text-foreground text-xs">{topJob.title}</span>
                        </button>
                        <div className="text-muted-foreground mb-2.5 text-xs">{COMPANIES[topJob.co].name}</div>
                        <span className="bg-muted mb-2.5 block h-1 overflow-hidden rounded-full">
                          <span className={cn("block h-full rounded-full", INTENT_FILL[c.intent])} style={{ width: intentPct(c.intent) + "%" }} />
                        </span>
                        <div className="flex-1" />
                        <button
                          type="button"
                          onClick={() => navigate(`/workbench/talents/${c.id}`)}
                          className="bg-card text-foreground border-border h-[30px] w-full cursor-pointer rounded-md border text-xs font-medium"
                        >
                          {t("talents.viewProfile")}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {list.length === 0 && (
                  <div className="bg-card border-border text-muted-foreground rounded-lg border border-dashed p-12 text-center text-sm">
                    {t("talents.empty")}
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="bg-card border-border mb-4 rounded-lg border px-5 py-4.5">
                <div className="mb-1.5 text-sm font-semibold">{t("talents.view.company")}</div>
                <div className="text-muted-foreground text-sm leading-relaxed text-pretty">{t("talents.insiderIntro")}</div>
              </div>

              <div className="mb-5 grid grid-cols-1 gap-3 lg:grid-cols-2">
                {coverage.map((c) => (
                  <div key={c.id} className="bg-card border-border rounded-[12px] border px-5 py-4.5">
                    <div className="mb-2 flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold">{c.name}</span>
                      <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs">{c.industry}</span>
                      <div className="flex-1" />
                      <span className="text-primary bg-primary/10 rounded-full px-[9px] py-0.5 text-xs">{c.samples}</span>
                    </div>
                    <div className="text-muted-foreground mb-2.5 text-xs">
                      {t("talents.insiderLine", { people: c.people })} · {c.intelCount} · {c.confidence}
                    </div>
                    <div className="text-foreground mb-3.5 text-xs leading-relaxed text-pretty">{c.interviewNote}</div>
                    <button
                      type="button"
                      onClick={() => navigate(`/workbench/companies/${c.id}?tab=insider`)}
                      className="bg-card text-foreground border-border h-[30px] cursor-pointer rounded-md border px-3.5 text-xs font-medium"
                    >
                      {t("talents.viewInferred")}
                    </button>
                  </div>
                ))}
              </div>

              <div className="bg-card border-border rounded-lg border px-5 py-4.5">
                <div className="mb-1 text-sm font-semibold">{t("talents.uncoveredTitle")}</div>
                <div className="text-muted-foreground mb-3.5 text-xs">{t("talents.uncoveredNote")}</div>
                <div className="flex flex-wrap gap-2">
                  {uncovered.map((id) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => navigate(`/workbench/companies/${id}`)}
                      className="text-foreground bg-background border-border cursor-pointer rounded-full border px-3 py-1.5 text-xs"
                    >
                      {COMPANIES[id].name} · {COMPANIES[id].industry} · {t("score.label")}{" "}
                      {COMPANIES[id].score ?? t("score.pending")}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}
