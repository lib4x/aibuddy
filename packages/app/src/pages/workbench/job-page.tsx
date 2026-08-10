import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";
import { useRouter } from "@/context/router-context";

import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { briefFor } from "./briefs-data";
import { COMPANIES } from "./data";
import { JOBS, jobsOfCompany } from "./jobs-data";
import { talentIdByName } from "./lib/match-profile";
import { personOfJob } from "./people-data";
import { useWorkbenchUIStore } from "./store/workbench-store";

const TAB_IDS = ["main", "brief"] as const;
type TabId = (typeof TAB_IDS)[number];

/** 工作台 · 职位交付 —— 设计稿 isJob 分支（职位与人选 / 面试攻略两个标签页） */
export function JobPage({ id }: { id: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const fire = useWorkbenchUIStore((s) => s.fire);
  const openModal = useWorkbenchUIStore((s) => s.openModal);
  const openMatch = useWorkbenchUIStore((s) => s.openMatch);
  const [tab, setTab] = useState<TabId>("main");

  const jid = JOBS[id] ? id : "j1";
  const job = JOBS[jid];
  const co = COMPANIES[job.co];
  const mgr = personOfJob(jid);
  const { b, inferred } = useMemo(() => briefFor(jid), [jid]);

  const flowMax = Math.max(1, ...job.flows.map((f) => f[1]));
  const talentMax = 100;
  const siblings = jobsOfCompany(job.co).filter((k) => k !== jid).slice(0, 4);

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader title={t("common.headerTitle")} />

      <ScrollArea className="h-full w-full">
        <div className="px-7 pt-6 pb-18">
          <div className="text-muted-foreground mb-3.5 flex items-center gap-2 text-xs">
            <button type="button" onClick={() => navigate("/workbench")} className="text-muted-foreground cursor-pointer border-none bg-transparent p-0 text-xs">
              {t("nav.radar")}
            </button>
            <span>/</span>
            <button type="button" onClick={() => navigate(`/workbench/companies/${job.co}`)} className="text-muted-foreground cursor-pointer border-none bg-transparent p-0 text-xs">
              {co.name}
            </button>
            <span>/</span>
            <span className="text-foreground">{job.title}</span>
          </div>

          <div className="border-border mb-4.5 border-b">
            <div className="flex gap-6 overflow-x-auto">
              {TAB_IDS.map((tid) => (
                <button
                  key={tid}
                  type="button"
                  onClick={() => setTab(tid)}
                  className={cn(
                    "shrink-0 cursor-pointer border-b-2 bg-transparent py-3 text-sm font-medium whitespace-nowrap",
                    tab === tid ? "text-foreground border-foreground" : "text-muted-foreground border-transparent",
                  )}
                >
                  {t(`job.tab.${tid}`)}
                </button>
              ))}
            </div>
          </div>

          {tab === "main" ? (
            <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.7fr_1fr] 2xl:grid-cols-[2.3fr_1fr]">
              <div className="flex flex-col gap-4">
                <Card pad="p-[22px]">
                  <div className="mb-3.5 flex items-start gap-3">
                    <div className="flex-1">
                      <h1 className="mb-1.5 text-[22px] font-semibold tracking-tight">{job.title}</h1>
                      <div className="text-muted-foreground text-sm">{co.name} · {job.dept} · {job.loc}</div>
                    </div>
                    <span className="text-foreground bg-muted rounded-full px-2.5 py-1 text-xs">{job.source}</span>
                  </div>

                  <div className="border-muted mb-4 flex gap-7 border-y py-3.5">
                    {[
                      [t("job.field.salary"), job.salary],
                      [t("job.field.hc"), job.hc + " 人"],
                      [t("job.field.pool"), job.pool + " 人"],
                      [t("job.field.fit"), job.fit],
                    ].map(([label, value]) => (
                      <div key={label}>
                        <div className="text-muted-foreground mb-1 text-xs">{label}</div>
                        <div className="text-sm font-semibold">{value}</div>
                      </div>
                    ))}
                  </div>

                  <div className="mb-2 text-sm font-semibold">{t("job.duties")}</div>
                  <ul className="mb-4 flex list-disc flex-col gap-1.5 pl-4.5">
                    {job.duties.map((d) => (
                      <li key={d} className="text-muted-foreground text-sm leading-[1.7]">{d}</li>
                    ))}
                  </ul>

                  <div className="mb-2 text-sm font-semibold">{t("job.reqs")}</div>
                  <ul className="mb-4 flex list-disc flex-col gap-1.5 pl-4.5">
                    {job.reqs.map((d) => (
                      <li key={d} className="text-muted-foreground text-sm leading-[1.7]">{d}</li>
                    ))}
                  </ul>

                  <div className="bg-background border-muted rounded-md border p-3.5">
                    <div className="mb-1.5 text-xs font-semibold">{t("job.trace")}</div>
                    <div className="text-muted-foreground text-xs leading-[1.7] text-pretty">{job.trace}</div>
                  </div>
                </Card>

                <Card pad="p-[22px]">
                  <div className="mb-4 flex items-center gap-2.5">
                    <span className="text-sm font-semibold">{t("job.talentMatch")}</span>
                    <span className="text-muted-foreground text-xs">{t("job.talentMatchMeta", { pool: job.pool, matched: job.talents.length })}</span>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {job.talents.map((tal) => {
                      const tid = talentIdByName(tal.name);
                      return (
                        <div
                          key={tal.name}
                          onClick={() => tid && openMatch(jid, tid)}
                          className={cn("border-border flex items-center gap-3.5 rounded-md border p-3.5", tid ? "cursor-pointer" : "cursor-default")}
                        >
                          <span className="bg-muted text-muted-foreground flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                            {tal.initial}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="mb-0.5 flex items-center gap-2">
                              <span className="text-sm font-semibold">{tal.name}</span>
                              <span className={cn("rounded-full px-[7px] py-0.5 text-2xs", tal.source === "人才库" ? "text-primary bg-primary/10" : "text-muted-foreground bg-muted")}>
                                {tal.source}
                              </span>
                            </div>
                            <div className="text-muted-foreground text-xs">{tal.current}</div>
                          </div>
                          <div className="w-50 shrink-0">
                            {tal.bars.map(([label, v]) => (
                              <div key={label} className="mb-1 flex items-center gap-1.5">
                                <span className="text-muted-foreground w-11 shrink-0 text-2xs">{label}</span>
                                <span className="bg-muted h-[3px] flex-1 overflow-hidden rounded-full">
                                  <span className="bg-foreground block h-full rounded-full" style={{ width: (v / talentMax) * 100 + "%" }} />
                                </span>
                              </div>
                            ))}
                          </div>
                          <div className="w-19 shrink-0 text-right">
                            <div className="text-xl font-semibold tracking-tight">{tal.score}</div>
                            <div className="text-muted-foreground text-2xs">{tid ? t("job.clickMatch") : t("job.matchScore")}</div>
                          </div>
                        </div>
                      );
                    })}
                    {job.talents.length === 0 && (
                      <div className="border-border rounded-md border border-dashed p-8 text-center">
                        <div className="text-muted-foreground mb-1.5 text-sm">{t("job.noTalentTitle")}</div>
                        <div className="text-muted-foreground text-xs">{t("job.noTalentNote")}</div>
                      </div>
                    )}
                  </div>
                </Card>
              </div>

              <div className="flex flex-col gap-4">
                <Card>
                  <div className="mb-3.5 text-sm font-semibold">{t("job.deliverability")}</div>
                  <div className="mb-3.5 flex items-baseline gap-2">
                    <span className="text-4xl font-semibold tracking-tight">{job.dScore}</span>
                    <span className="text-muted-foreground text-xs">{job.dLabel}</span>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {job.bars.map(([label, note, v]) => (
                      <div key={label}>
                        <div className="mb-1 flex items-center gap-2">
                          <span className="text-muted-foreground flex-1 text-xs">{label}</span>
                          <span className="text-muted-foreground text-xs">{note}</span>
                        </div>
                        <span className="bg-muted block h-1 overflow-hidden rounded-full">
                          <span className="bg-foreground block h-full rounded-full" style={{ width: v + "%" }} />
                        </span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => openModal({ type: "order", jobId: jid })}
                    className="bg-primary text-primary-foreground mt-4.5 h-9.5 w-full cursor-pointer rounded-md border-none text-sm font-medium"
                  >
                    {t("overlay.order.title")}
                  </button>
                  <button
                    type="button"
                    onClick={() => fire(t("job.toast.bdGenerated"))}
                    className="bg-card text-foreground border-border mt-2 h-9 w-full cursor-pointer rounded-md border text-sm font-medium"
                  >
                    {t("job.genBd")}
                  </button>
                </Card>

                {mgr && (
                  <Card>
                    <div className="mb-3.5 text-sm font-semibold">{t("job.hiringMgr")}</div>
                    <div className="mb-3 flex items-center gap-2.5">
                      <span className="bg-muted text-foreground flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-full text-sm font-semibold">
                        {mgr.initial}
                      </span>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => navigate(`/workbench/people/${mgr.id}`)}
                          className="text-foreground cursor-pointer border-none bg-transparent p-0 text-sm font-semibold"
                        >
                          {mgr.name}
                        </button>
                        <div className="text-muted-foreground text-xs">{mgr.role} · {mgr.lineage}</div>
                      </div>
                    </div>
                    <div className="text-muted-foreground mb-3 text-xs leading-relaxed">{mgr.style.rounds} · {mgr.style.speed}</div>

                    <div className="mb-2 text-xs font-semibold">{t("person.tips.title")}</div>
                    <div className="mb-3 flex flex-col gap-1.5">
                      {mgr.tips.map((p) => (
                        <div key={p} className="text-foreground text-xs leading-relaxed text-pretty">{p}</div>
                      ))}
                    </div>

                    <div className="mb-2 text-xs font-semibold">{t("person.tips.redlines")}</div>
                    <div className="flex flex-col gap-1.5">
                      {mgr.redlines.map((p) => (
                        <div key={p} className="text-destructive text-xs leading-relaxed text-pretty">{p}</div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate(`/workbench/people/${mgr.id}`)}
                      className="bg-card text-foreground border-border mt-3.5 h-8 w-full cursor-pointer rounded-md border text-xs font-medium"
                    >
                      {t("job.viewPerson")}
                    </button>
                  </Card>
                )}

                <Card>
                  <div className="mb-3 text-sm font-semibold">{t("job.flows")}</div>
                  <div className="flex flex-col gap-2.5">
                    {job.flows.map(([name, v]) => (
                      <div key={name} className="flex items-center gap-2.5">
                        <span className="text-foreground w-26 shrink-0 truncate text-xs">{name}</span>
                        <span className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
                          <span className="bg-foreground block h-full rounded-full" style={{ width: (v / flowMax) * 100 + "%" }} />
                        </span>
                        <span className="text-muted-foreground w-7 text-right text-xs tabular-nums">{v}</span>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card>
                  <div className="mb-3 text-sm font-semibold">{t("job.siblings")}</div>
                  <div className="flex flex-col gap-2">
                    {siblings.map((k) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => navigate(`/workbench/jobs/${k}`)}
                        className="flex w-full cursor-pointer items-center gap-2 border-none bg-transparent py-1.5 text-left"
                      >
                        <span className="text-foreground flex-1 text-xs">{JOBS[k].title}</span>
                        <span className="text-muted-foreground text-xs">{JOBS[k].salary}</span>
                      </button>
                    ))}
                  </div>
                </Card>
              </div>
            </div>
          ) : (
            <>
              <Card pad="px-6 py-[22px]" radius="rounded-[12px]" className="mb-4">
                <div className="mb-2.5 flex items-center gap-2">
                  <span className="text-primary text-xs font-semibold">{t("job.brief.whatScreens")}</span>
                  {inferred && <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-2xs">{t("talent.profile.inferred")}</span>}
                  <div className="flex-1" />
                  <span className="text-muted-foreground text-xs">{inferred ? t("job.brief.inferredNote") : t("job.brief.sourcedNote")}</span>
                </div>
                <div className="text-base font-semibold leading-relaxed tracking-tight text-pretty">{b.verdict}</div>
              </Card>

              <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.7fr_1fr] 2xl:grid-cols-[2.3fr_1fr]">
                <div className="flex flex-col gap-4">
                  <Card pad="p-[22px]" radius="rounded-[12px]">
                    <div className="mb-1 text-sm font-semibold">{t("job.brief.competencies")}</div>
                    <div className="text-muted-foreground mb-4.5 text-xs">{t("job.brief.competenciesSub")}</div>
                    <div className="flex flex-col gap-4.5">
                      {b.competencies.map((c) => (
                        <div key={c.name} className="border-muted rounded-lg border px-4.5 py-4">
                          <div className="mb-2 flex items-center gap-2">
                            <span className="text-sm font-semibold">{c.name}</span>
                            <span className={cn("rounded-full px-2 py-0.5 text-2xs font-medium", c.w >= 90 ? "text-primary bg-primary/10" : "text-muted-foreground bg-muted")}>
                              {c.w >= 90 ? t("job.brief.decisive") : c.w >= 80 ? t("job.brief.key") : t("job.brief.plus")}
                            </span>
                            <div className="flex-1" />
                            <span className="text-muted-foreground text-xs tabular-nums">{t("job.brief.weight", { w: c.w })}</span>
                          </div>
                          <span className="bg-muted mb-2 block h-1 overflow-hidden rounded-full">
                            <span className="bg-foreground block h-full rounded-full" style={{ width: c.w + "%" }} />
                          </span>
                          <div className="text-muted-foreground mb-3.5 text-xs">{c.src}</div>
                          <div className="flex flex-col gap-2.5">
                            <ProbeRow label={t("job.brief.probe")} tone="text-primary" text={c.probe} strong />
                            <ProbeRow label={t("job.brief.good")} tone="text-success" text={c.good} />
                            <ProbeRow label={t("job.brief.bad")} tone="text-destructive" text={c.bad} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </Card>

                  {b.rounds.length > 0 && (
                    <Card pad="p-[22px]" radius="rounded-[12px]">
                      <div className="mb-1 text-sm font-semibold">{t("job.brief.rounds")}</div>
                      <div className="text-muted-foreground mb-4.5 text-xs">{t("job.brief.roundsSub")}</div>
                      {b.rounds.map((r) => (
                        <div key={r.n} className="grid grid-cols-[72px_20px_1fr]">
                          <div className="pt-px text-xs font-semibold">{r.n}</div>
                          <div className="flex flex-col items-center">
                            <span className="bg-primary mt-[5px] h-2 w-2 shrink-0 rounded-full" />
                            <span className="bg-border w-px flex-1" />
                          </div>
                          <div className="pb-5.5 pl-3.5">
                            <div className="mb-0.5 text-sm font-medium">{r.who}</div>
                            <div className="text-muted-foreground mb-2.5 text-xs">{t("job.brief.roundFocus", { focus: r.focus })}</div>
                            <div className="mb-2.5 flex flex-col gap-1.5">
                              {r.qs.map((q) => (
                                <div key={q} className="text-foreground text-sm leading-relaxed text-pretty">{q}</div>
                              ))}
                            </div>
                            <div className="text-muted-foreground bg-background border-muted rounded-md border px-3 py-2 text-xs text-pretty">
                              <span className="text-muted-foreground/70">{t("job.brief.passLine")} · </span>
                              {r.bar}
                            </div>
                          </div>
                        </div>
                      ))}
                    </Card>
                  )}

                  {b.traps.length > 0 && (
                    <Card pad="p-[22px]" radius="rounded-[12px]">
                      <div className="mb-1 text-sm font-semibold">{t("job.brief.traps")}</div>
                      <div className="text-muted-foreground mb-4 text-xs">{t("job.brief.trapsSub")}</div>
                      <div className="flex flex-col gap-3">
                        {b.traps.map((x) => (
                          <div key={x.trap} className="bg-background border-muted rounded-md border px-3.5 py-3">
                            <div className="text-warning mb-1 text-sm font-medium leading-snug text-pretty">{x.trap}</div>
                            <div className="text-muted-foreground text-xs leading-relaxed text-pretty">{x.prevent}</div>
                          </div>
                        ))}
                      </div>
                    </Card>
                  )}
                </div>

                <div className="flex flex-col gap-4">
                  <Card pad="p-5" radius="rounded-[12px]">
                    <div className="mb-3.5 text-sm font-semibold">{t("job.brief.screen")}</div>
                    <div className="text-success mb-2 text-xs font-semibold">{t("job.brief.mustHave")}</div>
                    <div className="mb-4 flex flex-col gap-1.5">
                      {b.screenIn.map((x) => (
                        <div key={x} className="text-foreground text-xs leading-relaxed text-pretty">{x}</div>
                      ))}
                    </div>
                    <div className="text-destructive mb-2 text-xs font-semibold">{t("job.brief.eliminate")}</div>
                    <div className="flex flex-col gap-1.5">
                      {b.screenOut.map((x) => (
                        <div key={x} className="text-muted-foreground text-xs leading-relaxed text-pretty">{x}</div>
                      ))}
                    </div>
                  </Card>

                  <Card pad="p-5" radius="rounded-[12px]">
                    <div className="mb-3 text-sm font-semibold">{t("job.brief.keywords")}</div>
                    <div className="mb-3.5 flex flex-wrap gap-1.5">
                      {b.keywords.map((k) => (
                        <span key={k} className="text-foreground border-border bg-background rounded-full border px-2.5 py-[3px] text-xs">{k}</span>
                      ))}
                    </div>
                    <div className="text-foreground bg-background border-muted rounded-md border px-3.5 py-3 font-mono text-xs leading-[1.7] break-all">
                      {b.boolean}
                    </div>
                    <button
                      type="button"
                      onClick={() => { void navigator.clipboard?.writeText(b.boolean); fire(t("job.toast.booleanCopied")); }}
                      className="bg-card text-foreground border-border mt-2.5 h-8 w-full cursor-pointer rounded-md border text-xs font-medium"
                    >
                      {t("job.brief.copyBoolean")}
                    </button>
                  </Card>

                  <Card pad="p-5" radius="rounded-[12px]">
                    <div className="mb-3.5 text-sm font-semibold">{t("job.brief.personas")}</div>
                    <div className="flex flex-col gap-3">
                      <Persona label={t("job.brief.ideal")} tone="text-success" text={b.personas.ideal} />
                      <Persona label={t("job.brief.ok")} tone="text-warning" text={b.personas.ok} />
                      <Persona label={t("job.brief.no")} tone="text-destructive" text={b.personas.no} />
                    </div>
                  </Card>

                  <Card pad="p-5" radius="rounded-[12px]">
                    <div className="mb-1 text-sm font-semibold">{t("job.brief.sourcing")}</div>
                    <div className="text-muted-foreground mb-3.5 text-xs">{t("job.brief.sourcingSub")}</div>
                    <div className="flex flex-col gap-2">
                      {b.sourcing.map((s) => (
                        <div key={s} className="text-foreground text-xs leading-relaxed text-pretty">{s}</div>
                      ))}
                    </div>
                  </Card>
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

function Card({
  children, pad = "p-[18px]", radius = "rounded-lg", className,
}: {
  children: React.ReactNode;
  pad?: string;
  radius?: string;
  className?: string;
}) {
  return <div className={cn("bg-card border-border border", pad, radius, className)}>{children}</div>;
}

function ProbeRow({ label, tone, text, strong }: { label: string; tone: string; text: string; strong?: boolean }) {
  return (
    <div className="flex items-start gap-2.5">
      <span className={cn("w-13 shrink-0 pt-0.5 text-xs", tone)}>{label}</span>
      <span className={cn("flex-1 text-sm leading-relaxed text-pretty", strong ? "text-foreground" : "text-muted-foreground")}>{text}</span>
    </div>
  );
}

function Persona({ label, tone, text }: { label: string; tone: string; text: string }) {
  return (
    <div>
      <div className={cn("mb-1 text-xs", tone)}>{label}</div>
      <div className="text-foreground text-xs leading-relaxed text-pretty">{text}</div>
    </div>
  );
}
