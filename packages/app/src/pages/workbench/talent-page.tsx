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
import { parseRange } from "./lib/match-profile";
import { factMetaFor, notesFor, RESUMES, type Note } from "./resumes-data";
import { TALENTS } from "./talents-data";
import { useWorkbenchUIStore } from "./store/workbench-store";
import { INTENT_FILL, INTENT_TONE, intentLabelKey, intentPct, NOTE_TONE, NOTE_TONE_FALLBACK } from "./styles";

const TAB_IDS = ["profile", "resume", "intel"] as const;
type TabId = (typeof TAB_IDS)[number];

/** 来源可信度 → 语义 tone（交叉验证=success / 未核实=muted / 其他=warning）。 */
function srcTone(src: string): string {
  if (src.startsWith("交叉验证")) return "text-success bg-success/10";
  if (src === "未核实") return "text-muted-foreground bg-muted";
  return "text-warning bg-warning/10";
}

function segClass(active: boolean): string {
  return cn(
    "h-6.5 cursor-pointer rounded-md border-none px-3 text-xs font-medium",
    active ? "bg-card text-foreground shadow-sm" : "bg-transparent text-muted-foreground",
  );
}

/** 工作台 · 人才 360 —— 设计稿 isTalent 分支（人才画像 / 简历详情 / 情报贡献） */
export function TalentPage({ id }: { id: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const fire = useWorkbenchUIStore((s) => s.fire);
  const openNoteEdit = useWorkbenchUIStore((s) => s.openNoteEdit);
  const openFactEdit = useWorkbenchUIStore((s) => s.openFactEdit);
  const userNotes = useWorkbenchUIStore((s) => s.userNotes);
  const facts = useWorkbenchUIStore((s) => s.facts);

  const [tab, setTab] = useState<TabId>("profile");
  const [clientView, setClientView] = useState(false);
  const [sel, setSel] = useState(0);
  const [notesOpen, setNotesOpen] = useState<Record<string, boolean>>({});

  const tid = TALENTS[id] ? id : "t1";
  const tal = TALENTS[tid];
  const rz = RESUMES[tid];

  const talentNotes = useMemo(
    () => [...(userNotes[tid + ":all"] || []), ...notesFor(tid, "all")],
    [userNotes, tid],
  );

  const notesOf = (idx: number) => [...(userNotes[tid + ":" + idx] || []), ...notesFor(tid, idx)];
  const localOf = (idx: number) => facts[tid + ":" + idx] || {};

  const contrib = useMemo(() => (rz ? rz.res.filter((e) => e.coId) : []), [rz]);
  const fitCo = tal.fit ? COMPANIES[tal.fit.co] : null;

  // 涨幅提示：由期望与当前包解析出的区间推算
  const raise = useMemo(() => {
    const want = parseRange(tal.want);
    const now = parseRange(tal.now);
    if (!want || !now) return { variant: "unknown" as const, pct: 0 };
    const pct = Math.round(((want[0] - now[1]) / now[1]) * 100);
    return { variant: pct >= 25 ? ("high" as const) : pct >= 10 ? ("mid" as const) : ("low" as const), pct };
  }, [tal.want, tal.now]);

  const contacts = [
    "电话 138****" + (2000 + parseInt(tid.slice(1), 10) * 7).toString().slice(-4),
    "邮箱 " + tid + "***@mail.com",
    "微信已授权查看",
  ];

  const basics: [string, string][] = [
    [t("talent.basics.city"), tal.city],
    [t("talent.basics.years"), tal.years + " 年"],
    [t("talent.basics.edu"), tal.edu!.length ? tal.edu![0][1] : t("talent.basics.pending")],
    [t("talent.basics.expectedPay"), tal.want],
    [t("talent.basics.status"), tal.status],
    [t("talent.basics.direction"), tal.func],
  ];

  const selEntry = rz ? rz.res[Math.min(sel, rz.res.length - 1)] : null;
  const selIdx = Math.min(sel, rz ? rz.res.length - 1 : 0);

  const intentBadge = (
    <span className={cn("rounded-full px-[9px] py-0.5 text-xs font-medium", INTENT_TONE[tal.intent])}>
      {t(`talent.intent.${intentLabelKey(tal.intent)}`)}
    </span>
  );

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader title={t("common.headerTitle")} />

      <ScrollArea className="h-full w-full">
        <div className="pb-18">
          {/* 头部 */}
          <div className="bg-card px-7 pt-6 pb-4">
            <div className="flex flex-wrap items-start gap-y-4 gap-4.5">
              <div className="bg-muted text-foreground flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-xl font-semibold">
                {tal.initial}
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight">{tal.name}</h1>
                  {intentBadge}
                  <span className="text-muted-foreground bg-muted rounded-full px-[9px] py-[3px] text-xs">{tal.status}</span>
                </div>
                <div className="text-foreground mb-1.5 text-sm">{tal.title} · {tal.company}</div>
                <div className="text-muted-foreground mb-2.5 text-xs">
                  {tal.city} · {tal.years} 年 · {tal.func} · {tal.updated} · {tal.source}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {tal.tags.map((g) => (
                    <span key={g} className="text-muted-foreground bg-muted rounded-full px-[9px] py-[3px] text-xs">{g}</span>
                  ))}
                </div>
              </div>
              <div className="flex shrink-0 gap-2">
                <button
                  type="button"
                  onClick={() => navigate(`/workbench/jobs/${tal.matches[0][0]}`)}
                  className="bg-primary text-primary-foreground h-9 cursor-pointer rounded-md border-none px-4 text-sm font-medium"
                >
                  {t("talent.actions.recommend")}
                </button>
                <button
                  type="button"
                  onClick={() => fire(t("talent.toast.touchLogged"))}
                  className="bg-card text-foreground border-border h-9 cursor-pointer rounded-md border px-4 text-sm font-medium"
                >
                  {t("talent.actions.logTouch")}
                </button>
              </div>
            </div>
          </div>

          {/* Tab 栏 —— 独立整行，承载分隔线；选中项下划线压在分隔线上 */}
          <div className="bg-card border-border border-b">
            <div className="flex gap-[26px] overflow-x-auto px-7">
              {TAB_IDS.map((tabId) => (
                <button
                  key={tabId}
                  type="button"
                  onClick={() => setTab(tabId)}
                  className={cn(
                    "shrink-0 cursor-pointer border-b-2 bg-transparent py-3 text-sm font-medium whitespace-nowrap",
                    tab === tabId ? "text-foreground border-foreground" : "text-muted-foreground border-transparent",
                  )}
                >
                  {t(`talent.tabs.${tabId}`)}
                </button>
              ))}
            </div>
          </div>

          <div className="px-7 pt-5">
            {/* ── 人才画像 ───────────────────────────── */}
            {tab === "profile" && (
              <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.7fr_1fr] 2xl:grid-cols-[2.3fr_1fr]">
                <div className="flex flex-col gap-4">
                  <Card pad="p-5">
                    <div className="mb-1 flex items-center gap-2">
                      <span className="text-sm font-semibold">{t("talent.profile.skills")}</span>
                      {tal.skillsInferred && (
                        <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-2xs">{t("talent.profile.inferred")}</span>
                      )}
                    </div>
                    <div className="text-muted-foreground mb-4 text-xs">
                      {tal.skillsInferred ? t("talent.profile.skillsInferredNote") : t("talent.profile.skillsAssessedNote")}
                    </div>
                    <div className="mb-4.5 grid grid-cols-2 gap-x-6 gap-y-3.5">
                      {tal.skills!.map(([label, v]) => (
                        <div key={label}>
                          <div className="mb-[5px] flex items-center gap-2">
                            <span className="text-foreground flex-1 text-xs">{label}</span>
                            <span className="text-muted-foreground text-xs tabular-nums">{v}</span>
                          </div>
                          <span className="bg-muted block h-[5px] overflow-hidden rounded-full">
                            <span
                              className={cn("block h-full rounded-full", tal.skillsInferred ? "bg-muted-foreground" : "bg-foreground")}
                              style={{ width: v + "%" }}
                            />
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="border-muted border-t pt-3.5">
                      <div className="mb-2 text-xs font-semibold">{t("talent.profile.highlights")}</div>
                      <div className="flex flex-col gap-1.5">
                        {tal.highlights!.map((h) => (
                          <div key={h} className="text-muted-foreground text-sm leading-[1.65] text-pretty">{h}</div>
                        ))}
                      </div>
                    </div>
                  </Card>

                  <Card pad="p-5">
                    <div className="mb-4.5 text-sm font-semibold">{t("talent.profile.experience")}</div>
                    {tal.exp!.map(([period, company, role, note], i) => (
                      <div key={period + company} className="grid grid-cols-[132px_20px_1fr]">
                        <div className="text-muted-foreground pt-0.5 text-xs">{period}</div>
                        <div className="flex flex-col items-center">
                          <span className="bg-muted-foreground mt-[5px] h-2 w-2 shrink-0 rounded-full" />
                          {i < tal.exp!.length - 1 && <span className="bg-border w-px flex-1" />}
                        </div>
                        <div className="pb-5 pl-3.5">
                          <div className="mb-0.5 text-sm font-semibold">{company}</div>
                          <div className="text-muted-foreground mb-1 text-xs">{role}</div>
                          <div className="text-muted-foreground text-xs leading-relaxed text-pretty">{note}</div>
                        </div>
                      </div>
                    ))}
                    {tal.shallow && (
                      <div className="text-muted-foreground pt-0.5 pb-3.5 pl-[152px] text-xs">{t("talent.profile.experienceShallow")}</div>
                    )}
                    <div className="border-muted border-t pt-3.5">
                      <div className="mb-2 text-xs font-semibold">{t("talent.profile.education")}</div>
                      {tal.edu!.map(([school, degree, year]) => (
                        <div key={school + year} className="text-foreground flex items-center gap-2.5 py-[3px] text-xs">
                          <span className="flex-1">{school}</span>
                          <span className="text-muted-foreground">{degree}</span>
                          <span className="text-muted-foreground w-11 text-right">{year}</span>
                        </div>
                      ))}
                      {tal.edu!.length === 0 && <div className="text-muted-foreground text-xs">{t("talent.profile.educationEmpty")}</div>}
                    </div>
                  </Card>

                  {fitCo && tal.fit && (
                    <Card pad="p-5">
                      <div className="mb-1.5 flex items-baseline gap-2.5">
                        <span className="text-sm font-semibold">{t("talent.profile.culture")}</span>
                        <span className="text-muted-foreground text-xs">{t("talent.profile.cultureBenchmark", { name: fitCo.name })}</span>
                        <div className="flex-1" />
                        {tal.fit.score != null ? (
                          <span className="text-[22px] font-semibold tracking-tight">{tal.fit.score}</span>
                        ) : (
                          <span className="text-muted-foreground bg-muted rounded-full px-[9px] py-[3px] text-xs">{t("talent.profile.pendingDeep")}</span>
                        )}
                      </div>
                      <div className="text-muted-foreground mb-4 text-xs">{t("talent.profile.cultureNote")}</div>
                      <div className="flex flex-col gap-3">
                        {tal.fit.rows.map(([dim, pref, coTag, verdict]) => (
                          <div key={dim} className="border-muted grid grid-cols-[64px_1fr_1fr_64px] items-center gap-3 border-b pb-2.5">
                            <span className="text-muted-foreground text-xs">{dim}</span>
                            <span className="text-foreground text-xs leading-snug">{pref}</span>
                            <span className="text-muted-foreground text-xs leading-snug">{coTag}</span>
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-2xs font-medium",
                                verdict === "契合"
                                  ? "text-success bg-success/10"
                                  : verdict === "需确认"
                                    ? "text-warning bg-warning/10"
                                    : "text-muted-foreground bg-muted",
                              )}
                            >
                              {verdict}
                            </span>
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}
                </div>

                <div className="flex flex-col gap-4">
                  <Card>
                    <div className="mb-2.5 flex items-center gap-2">
                      <span className="flex-1 text-sm font-semibold">{t("talent.profile.intent")}</span>
                      {intentBadge}
                    </div>
                    <span className="bg-muted mb-2.5 block h-[5px] overflow-hidden rounded-full">
                      <span className={cn("block h-full rounded-full", INTENT_FILL[tal.intent])} style={{ width: intentPct(tal.intent) + "%" }} />
                    </span>
                    <div className="text-muted-foreground mb-3.5 text-xs leading-relaxed text-pretty">{tal.intentNote}</div>
                    <div className="flex flex-col gap-2.5">
                      {tal.signals!.map(([date, text, kind]) => (
                        <div key={date + text} className="flex items-start gap-2.5">
                          <span className="text-muted-foreground w-11 shrink-0 pt-0.5 text-xs">{date}</span>
                          <span className="text-foreground flex-1 text-xs leading-snug text-pretty">{text}</span>
                          <span
                            className={cn(
                              "shrink-0 rounded-full px-[7px] py-0.5 text-2xs",
                              kind === "强" ? "text-primary bg-primary/10" : "text-muted-foreground bg-muted",
                            )}
                          >
                            {kind}
                          </span>
                        </div>
                      ))}
                    </div>
                  </Card>

                  <Card>
                    <div className="mb-3.5 text-sm font-semibold">{t("talent.profile.pay")}</div>
                    <div className="mb-3 flex flex-col gap-2.5">
                      <PayRow label={t("talent.pay.expected")} value={tal.want} pct={tal.wantPct} strong />
                      <PayRow label={t("talent.pay.current")} value={tal.now} pct={Math.max(20, tal.wantPct - 12)} />
                      <PayRow label={t("talent.pay.market")} value={t("talent.pay.marketValue")} pct={tal.marketPct} faint />
                    </div>
                    <div className="text-warning bg-warning/10 rounded-md px-3 py-2 text-xs">
                      {raise.variant === "unknown" ? t("talent.raise.unknown") : t(`talent.raise.${raise.variant}`, { pct: raise.pct })}
                    </div>
                  </Card>

                  <Card>
                    <div className="mb-3.5 text-sm font-semibold">{t("talent.profile.matches")}</div>
                    <div className="flex flex-col gap-2.5">
                      {tal.matches.map(([jid, score, reason]) => (
                        <button
                          key={jid}
                          type="button"
                          onClick={() => navigate(`/workbench/jobs/${jid}`)}
                          className="bg-card border-border w-full cursor-pointer rounded-md border p-3 text-left"
                        >
                          <div className="mb-1 flex items-baseline gap-2">
                            <span className={cn("text-[22px] font-semibold tracking-tight", score >= 85 ? "text-foreground" : "text-muted-foreground")}>
                              {score}
                            </span>
                            <span className="flex-1 text-sm font-medium">{JOBS[jid].title}</span>
                          </div>
                          <div className="text-muted-foreground mb-1.5 text-xs">{COMPANIES[JOBS[jid].co].name}</div>
                          <div className="text-muted-foreground text-xs leading-snug text-pretty">{reason}</div>
                        </button>
                      ))}
                    </div>
                  </Card>

                  <Card>
                    <div className="mb-1 flex items-center gap-2">
                      <span className="text-sm font-semibold">{t("talent.notes.title")}</span>
                      <span className="text-muted-foreground text-xs">{t("talent.notes.count", { count: talentNotes.length })}</span>
                      <div className="flex-1" />
                      <button
                        type="button"
                        onClick={() => openNoteEdit(tid, "all")}
                        className="text-primary cursor-pointer border-none bg-transparent p-0 text-xs"
                      >
                        {t("talent.notes.add")}
                      </button>
                    </div>
                    <div className="text-muted-foreground mb-3.5 text-xs">{t("talent.notes.talentScope")}</div>
                    {talentNotes.length > 0 ? (
                      <div className="flex flex-col gap-3">
                        {talentNotes.map((n, i) => (
                          <NoteRow key={n.date + n.type + i} note={n} />
                        ))}
                      </div>
                    ) : (
                      <div className="text-muted-foreground text-xs">{t("talent.notes.emptyTalent")}</div>
                    )}
                  </Card>

                  <Card>
                    <div className="mb-1 text-sm font-semibold">{t("talent.touches.title")}</div>
                    <div className="text-muted-foreground mb-3.5 text-xs">{t("talent.touches.subtitle")}</div>
                    <div className="flex flex-col gap-3">
                      {tal.touches!.map(([date, who, text, result]) => (
                        <div key={date}>
                          <div className="mb-[3px] flex items-center gap-2">
                            <span className="text-muted-foreground text-xs">{date}</span>
                            <span className="text-foreground text-xs">{who}</span>
                            <div className="flex-1" />
                            <span
                              className={cn(
                                "rounded-full px-2 py-0.5 text-2xs font-medium",
                                result === "正向" ? "text-success bg-success/10" : "text-muted-foreground bg-muted",
                              )}
                            >
                              {result}
                            </span>
                          </div>
                          <div className="text-foreground text-xs leading-snug text-pretty">{text}</div>
                        </div>
                      ))}
                      {tal.touches!.length === 0 && <div className="text-muted-foreground text-xs">{t("talent.touches.empty")}</div>}
                    </div>
                  </Card>

                  <Card>
                    <div className="mb-3 text-sm font-semibold">{t("talent.risks.title")}</div>
                    <div className="flex flex-col gap-2">
                      {tal.risks!.map((r) => (
                        <div key={r} className="text-warning text-xs leading-relaxed text-pretty">{r}</div>
                      ))}
                    </div>
                  </Card>

                  {tal.similar!.length > 0 && (
                    <Card>
                      <div className="mb-3 text-sm font-semibold">{t("talent.similar.title")}</div>
                      <div className="flex flex-col gap-2">
                        {tal.similar!.map((sid) => (
                          <button
                            key={sid}
                            type="button"
                            onClick={() => navigate(`/workbench/talents/${sid}`)}
                            className="flex w-full cursor-pointer items-center gap-2 border-none bg-transparent py-1.5 text-left"
                          >
                            <span className="text-foreground flex-1 text-xs">{TALENTS[sid].name}</span>
                            <span className="text-muted-foreground text-xs">{TALENTS[sid].title} · {TALENTS[sid].years} 年</span>
                          </button>
                        ))}
                      </div>
                    </Card>
                  )}
                </div>
              </div>
            )}

            {/* ── 简历详情：左侧是一张真正的简历纸 ───────────────────────────── */}
            {tab === "resume" && rz && (
              <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[2.2fr_1fr] 2xl:grid-cols-[3fr_1fr]">
                <div className="bg-card border-border min-w-0 rounded-[4px] border px-10 pt-10 pb-11 shadow-sm">
                  <div className="border-foreground flex items-start gap-8 border-b-2 pb-4.5">
                    <div className="min-w-0 flex-1">
                      <div className="mb-2 text-[28px] leading-[1.15] font-semibold tracking-tight whitespace-nowrap">{tal.name}</div>
                      <div className="text-foreground text-sm leading-normal text-pretty">{tal.title} · {tal.company}</div>
                    </div>
                    {!clientView && (
                      <div className="flex shrink-0 flex-col gap-1 pt-1 text-right">
                        {contacts.map((c) => (
                          <span key={c} className="text-muted-foreground text-xs">{c}</span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="border-muted grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-x-6 gap-y-3.5 border-b pt-4.5 pb-6">
                    {basics.map(([label, value]) => (
                      <div key={label} className="flex items-baseline gap-2">
                        <span className="text-muted-foreground w-14 shrink-0 text-xs">{label}</span>
                        <span className="text-foreground text-sm">{value}</span>
                      </div>
                    ))}
                  </div>

                  <SectionRule title={t("talent.resume.advantages")} className="mt-[26px] mb-3" />
                  <div className="text-foreground text-sm leading-[1.85] text-pretty">{rz.summary}</div>

                  <SectionRule title={t("talent.resume.experience")} className="mt-[30px] mb-4.5" />
                  {rz.res.map((e, idx) => {
                    const local = localOf(idx);
                    const noteCount = notesOf(idx).length;
                    return (
                      <div key={e.p} className="pb-6">
                        <div className="mb-[3px] flex items-baseline gap-3">
                          <button
                            type="button"
                            onClick={() => e.coId && navigate(`/workbench/companies/${e.coId}?tab=insider`)}
                            className={cn(
                              "text-foreground border-none bg-transparent p-0 text-base font-semibold text-left",
                              e.coId ? "cursor-pointer" : "cursor-default",
                            )}
                          >
                            {e.co}
                          </button>
                          {!clientView && (
                            <button
                              type="button"
                              onClick={() => setSel(idx)}
                              className={cn(
                                "cursor-pointer rounded-full border-none px-2 py-0.5 text-2xs font-medium",
                                selIdx === idx
                                  ? "bg-primary text-primary-foreground"
                                  : noteCount
                                    ? "bg-primary/10 text-primary"
                                    : "bg-muted text-muted-foreground",
                              )}
                            >
                              {noteCount ? t("talent.resume.annotated", { count: noteCount }) : t("talent.resume.noAnnotation")}
                            </button>
                          )}
                          <div className="flex-1" />
                          <span className="text-muted-foreground text-xs tabular-nums">{e.p}</span>
                        </div>
                        <div className="mb-3 flex items-baseline gap-2.5">
                          <span className="text-foreground text-sm font-medium">{e.role}</span>
                          <span className="text-muted-foreground text-xs">{e.dept || "—"} · 团队 {local.team || e.team || "—"}</span>
                        </div>
                        <div className="mb-3 flex flex-col gap-[7px]">
                          {(e.projects || []).map((p) => (
                            <div key={p} className="flex items-start gap-2.5">
                              <span className="bg-muted-foreground mt-2 h-1 w-1 shrink-0 rounded-full" />
                              <span className="text-muted-foreground flex-1 text-sm leading-[1.75] text-pretty">{p}</span>
                            </div>
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {(e.stack || []).map((sk) => (
                            <span key={sk} className="text-muted-foreground bg-muted rounded-[4px] px-[9px] py-0.5 text-xs">{sk}</span>
                          ))}
                        </div>
                      </div>
                    );
                  })}

                  <SectionRule title={t("talent.resume.education")} className="mt-2 mb-4" />
                  <div className="mb-[30px] flex flex-col gap-2">
                    {tal.edu!.map(([school, degree, year]) => (
                      <div key={school + year} className="flex items-baseline gap-3">
                        <span className="text-foreground text-sm font-medium">{school}</span>
                        <span className="text-muted-foreground flex-1 text-sm">{degree}</span>
                        <span className="text-muted-foreground text-xs tabular-nums">{year}</span>
                      </div>
                    ))}
                    {tal.edu!.length === 0 && <div className="text-muted-foreground text-xs">{t("talent.profile.educationEmpty")}</div>}
                  </div>

                  <div className="grid grid-cols-2 gap-8">
                    {rz.certs.length > 0 && (
                      <div>
                        <SectionRule title={t("talent.resume.certs")} className="mb-3.5" />
                        <div className="flex flex-col gap-1.5">
                          {rz.certs.map((c) => (
                            <div key={c} className="text-foreground text-sm">{c}</div>
                          ))}
                        </div>
                      </div>
                    )}
                    <div>
                      <SectionRule title={t("talent.resume.langs")} className="mb-3.5" />
                      <div className="flex flex-col gap-1.5">
                        {rz.langs.map((l) => (
                          <div key={l} className="text-foreground text-sm">{l}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* 右侧栏：视图切换 + 选中经历的批注面板 + 附件 + 情报入口 */}
                <div className="flex flex-col gap-4">
                  <div className="bg-muted flex gap-0.5 rounded-md p-[3px]">
                    <button type="button" onClick={() => setClientView(false)} className={segClass(!clientView)}>{t("talent.view.advisor")}</button>
                    <button type="button" onClick={() => setClientView(true)} className={segClass(clientView)}>{t("talent.view.client")}</button>
                  </div>

                  {!clientView && selEntry && (
                    <Card>
                      <div className="text-muted-foreground mb-1.5 text-xs">{t("talent.resume.selectedNotes")}</div>
                      <div className="mb-0.5 text-sm font-semibold">{selEntry.co}</div>
                      <div className="text-muted-foreground mb-3.5 text-xs">
                        {selEntry.role} · {selEntry.p} · {t("talent.notes.count", { count: notesOf(selIdx).length })}
                      </div>

                      <div className="border-muted mb-3.5 flex flex-col gap-2.5 border-b pb-3.5">
                        {(() => {
                          const local = localOf(selIdx);
                          const meta = factMetaFor(tid, selIdx);
                          const rows: [string, string | undefined, string][] = [
                            [t("talent.fact.report"), local.report || selEntry.report, "report"],
                            [t("talent.fact.team"), local.team || selEntry.team, "team"],
                            [t("talent.fact.comp"), local.comp || selEntry.comp, "comp"],
                            [t("talent.fact.leave"), local.leave || selEntry.leave, "leave"],
                          ];
                          return rows.map(([label, value, key]) => {
                            const m = (local as Record<string, string>)[key]
                              ? ([t("talent.attr.selfReported"), t("talent.attr.byMe"), t("talent.attr.today")] as [string, string, string])
                              : meta[key] || ["未核实", "—", "—"];
                            return (
                              <div key={label}>
                                <div className="text-muted-foreground mb-0.5 text-2xs">{label}</div>
                                <div className="text-foreground mb-[3px] text-xs leading-relaxed text-pretty">{value || "—"}</div>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className={cn("rounded-full px-[7px] py-px text-2xs font-medium", srcTone(m[0]))}>{m[0]}</span>
                                  <span className="text-muted-foreground text-2xs">{m[1]} · {m[2]}</span>
                                </div>
                              </div>
                            );
                          });
                        })()}

                        {(selEntry.interview || localOf(selIdx).note) && (
                          <div>
                            <div className="text-muted-foreground mb-0.5 text-2xs">{t("talent.fact.interview")}</div>
                            <div className="text-foreground mb-[3px] text-xs leading-relaxed text-pretty">
                              {selEntry.interview
                                ? selEntry.interview.rounds + "，" + selEntry.interview.days + "。" + (localOf(selIdx).note || selEntry.interview.note)
                                : localOf(selIdx).note}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-primary bg-primary/10 rounded-full px-[7px] py-px text-2xs font-medium">
                                {localOf(selIdx).note ? t("talent.attr.selfReported") : t("talent.attr.candidateReview")}
                              </span>
                              <span className="text-muted-foreground text-2xs">
                                {localOf(selIdx).note ? t("talent.attr.byMe") + " · " + t("talent.attr.today") : "—"}
                              </span>
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            const local = localOf(selIdx);
                            openFactEdit({
                              talentId: tid, idx: selIdx,
                              report: local.report || selEntry.report || "",
                              team: local.team || selEntry.team || "",
                              comp: local.comp || selEntry.comp || "",
                              leave: local.leave || selEntry.leave || "",
                              note: local.note || (selEntry.interview ? selEntry.interview.note : ""),
                            });
                          }}
                          className="text-muted-foreground cursor-pointer border-none bg-transparent p-0 text-left text-xs"
                        >
                          {t("talent.fact.update")}
                        </button>
                      </div>

                      {(() => {
                        const all = notesOf(selIdx);
                        const key = tid + ":" + selIdx;
                        const shown = notesOpen[key] ? all : all.slice(0, 2);
                        if (!all.length) {
                          return <div className="text-muted-foreground mb-3 text-2xs">{t("talent.notes.emptyEntry")}</div>;
                        }
                        return (
                          <div className="mb-3 flex flex-col gap-3">
                            {shown.map((n, i) => (
                              <div key={n.date + n.type + i}>
                                <div className="mb-[3px] flex flex-wrap items-center gap-1.5">
                                  <span className="text-foreground text-xs font-medium">{n.who}</span>
                                  <span className="text-muted-foreground text-2xs">{n.date}</span>
                                  <span className={cn("rounded-full px-2 py-0.5 text-2xs font-medium", NOTE_TONE[n.type] || NOTE_TONE_FALLBACK)}>{n.type}</span>
                                </div>
                                <div className="text-foreground text-xs leading-[1.65] text-pretty">{n.text}</div>
                              </div>
                            ))}
                            {all.length > 2 && !notesOpen[key] && (
                              <button
                                type="button"
                                onClick={() => setNotesOpen((s) => ({ ...s, [key]: true }))}
                                className="text-primary cursor-pointer border-none bg-transparent p-0 text-left text-xs"
                              >
                                {t("talent.notes.expandAll", { count: all.length })}
                              </button>
                            )}
                          </div>
                        );
                      })()}

                      <button
                        type="button"
                        onClick={() => openNoteEdit(tid, selIdx)}
                        className="bg-card text-foreground border-border h-8 w-full cursor-pointer rounded-md border text-xs font-medium"
                      >
                        {t("talent.notes.addEntry")}
                      </button>
                    </Card>
                  )}

                  {clientView && (
                    <div className="bg-card border-border rounded-lg border border-dashed p-4.5">
                      <div className="mb-1.5 text-sm font-semibold">{t("talent.client.enabled")}</div>
                      <div className="text-muted-foreground text-xs leading-relaxed text-pretty">{t("talent.client.enabledNote")}</div>
                    </div>
                  )}

                  <Card>
                    <div className="mb-3 text-sm font-semibold">{t("talent.resume.attachments")}</div>
                    <div className="flex flex-col gap-2">
                      {rz.attach.map((a) => (
                        <div key={a} className="text-foreground border-border flex items-center gap-2 rounded-md border px-3 py-2 text-xs">
                          <svg className="text-muted-foreground" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                            <path d="M14 3v5h5" />
                            <path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" />
                          </svg>
                          <span>{a}</span>
                        </div>
                      ))}
                    </div>
                  </Card>

                  <Card>
                    <div className="mb-2 text-sm font-semibold">{t("talent.resume.contributionTitle")}</div>
                    <div className="text-muted-foreground mb-3 text-xs leading-relaxed text-pretty">{t("talent.resume.contributionNote")}</div>
                    <button
                      type="button"
                      onClick={() => setTab("intel")}
                      className="bg-card text-foreground border-border h-8 w-full cursor-pointer rounded-md border text-xs font-medium"
                    >
                      {t("talent.resume.viewContribution")}
                    </button>
                  </Card>
                </div>
              </div>
            )}

            {/* ── 情报贡献 ───────────────────────────── */}
            {tab === "intel" && rz && (
              <>
                <Card pad="px-5 py-4.5" className="mb-4">
                  <div className="mb-1.5 text-sm font-semibold">{t("talent.intel.title")}</div>
                  <div className="text-muted-foreground text-sm leading-relaxed text-pretty">{t("talent.intel.subtitle")}</div>
                </Card>

                <div className="flex flex-col gap-4">
                  {contrib.map((e) => {
                    const items = [
                      t("talent.intel.org") + (e.dept || "—") + "，汇报给 " + (e.report || "—") + "，团队 " + (e.team || "—"),
                      t("talent.intel.pay") + e.role + " " + (e.comp || "—"),
                      t("talent.intel.stack") + (e.stack || []).join("、"),
                      t("talent.intel.leave") + (e.leave || "—"),
                      ...(e.interview ? [t("talent.intel.interview") + e.interview.rounds + "，" + e.interview.days] : []),
                    ];
                    return (
                      <Card key={e.coId} pad="p-5">
                        <div className="mb-3.5 flex items-center gap-2.5">
                          <span className="text-sm font-semibold">{COMPANIES[e.coId!].name}</span>
                          <span className="text-muted-foreground text-xs">{e.role} · {e.p}</span>
                          <div className="flex-1" />
                          <button
                            type="button"
                            onClick={() => navigate(`/workbench/companies/${e.coId}?tab=insider`)}
                            className="text-foreground bg-card border-border cursor-pointer rounded-md border px-3 py-[5px] text-xs font-medium"
                          >
                            {t("talent.intel.openCompany")}
                          </button>
                        </div>
                        <div className="flex flex-col gap-2">
                          {items.map((i) => (
                            <div key={i} className="flex items-start gap-2.5">
                              <span className="bg-primary mt-2 h-[5px] w-[5px] shrink-0 rounded-full" />
                              <span className="text-foreground text-sm leading-[1.65] text-pretty">{i}</span>
                            </div>
                          ))}
                        </div>
                      </Card>
                    );
                  })}

                  {contrib.length === 0 && (
                    <Card pad="p-[22px]">
                      <div className="mb-1.5 text-sm font-semibold">{t("talent.intel.emptyTitle")}</div>
                      <div className="text-muted-foreground mb-4.5 text-xs leading-relaxed text-pretty">{t("talent.intel.emptyNote")}</div>
                      <div className="mb-4.5 flex flex-col gap-2.5">
                        {rz.res.map((e) => (
                          <div key={e.p} className="border-muted flex items-center gap-3 border-b pb-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium">{e.co}</div>
                              <div className="text-muted-foreground text-xs">{e.role} · {e.p}</div>
                            </div>
                            <span className="text-muted-foreground bg-muted rounded-full px-[9px] py-0.5 text-xs font-medium">{t("talent.intel.notInPool")}</span>
                            <button
                              type="button"
                              onClick={() => fire(t("talent.intel.addWatch", { name: e.co }))}
                              className="text-foreground bg-card border-border shrink-0 cursor-pointer rounded-md border px-3 py-[5px] text-xs font-medium"
                            >
                              {t("talent.intel.evaluate")}
                            </button>
                          </div>
                        ))}
                      </div>
                      <div className="bg-background border-muted rounded-md border px-4 py-3.5">
                        <div className="text-muted-foreground mb-2.5 text-xs leading-relaxed text-pretty">{t("talent.intel.demoNote")}</div>
                        <button
                          type="button"
                          onClick={() => navigate("/workbench/talents/t2")}
                          className="text-foreground bg-card border-border cursor-pointer rounded-md border px-3.5 py-1.5 text-xs font-medium"
                        >
                          {t("talent.intel.demoLink")}
                        </button>
                      </div>
                    </Card>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}

function Card({ children, pad = "p-[18px]", className }: { children: React.ReactNode; pad?: string; className?: string }) {
  return <div className={cn("bg-card border-border rounded-lg border", pad, className)}>{children}</div>;
}

/** 简历纸上的分节标题：文字 + 一条延伸的细线 */
function SectionRule({ title, className }: { title: string; className?: string }) {
  return (
    <div className={cn("flex items-center gap-3", className)}>
      <span className="text-sm font-semibold tracking-[0.06em]">{title}</span>
      <span className="bg-border h-px flex-1" />
    </div>
  );
}

function PayRow({ label, value, pct, strong, faint }: { label: string; value: string; pct: number; strong?: boolean; faint?: boolean }) {
  return (
    <div>
      <div className="mb-1 flex items-center gap-2">
        <span className="text-foreground flex-1 text-xs">{label}</span>
        <span className={cn("text-xs", strong ? "text-foreground font-semibold" : faint ? "text-muted-foreground" : "text-muted-foreground")}>
          {value}
        </span>
      </div>
      <span className="bg-muted block h-1.5 overflow-hidden rounded-full">
        <span
          className={cn("block h-full rounded-full", strong ? "bg-foreground" : faint ? "bg-muted-foreground/50" : "bg-muted-foreground")}
          style={{ width: pct + "%" }}
        />
      </span>
    </div>
  );
}

function NoteRow({ note }: { note: Note }) {
  const { t } = useTranslation("workbench");
  return (
    <div className="flex items-start gap-2.5">
      <span className="bg-muted text-muted-foreground text-2xs mt-px flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full font-semibold">
        {note.who.slice(0, 1)}
      </span>
      <div className="min-w-0 flex-1">
        <div className="mb-[3px] flex items-center gap-2">
          <span className="text-foreground text-xs font-medium">{note.who}</span>
          <span className="text-muted-foreground text-2xs">{note.date}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-2xs font-medium", NOTE_TONE[note.type] || NOTE_TONE_FALLBACK)}>{note.type}</span>
        </div>
        <div className="text-foreground text-xs leading-[1.65] text-pretty">{note.text}</div>
      </div>
    </div>
  );
}
