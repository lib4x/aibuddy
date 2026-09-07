import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
import { useRouter } from "@/context/router-context";

import { WorkbenchOverlays } from "./components/overlays";
import { WorkbenchHeader } from "./components/workbench-header";
import { WorkbenchToast } from "./components/workbench-toast";
import { COMPANIES } from "./data";
import { JOBS } from "./jobs-data";
import { JOB_PID, PEOPLE } from "./people-data";

/** 工作台 · 决策人 360 —— 设计稿 isPerson 分支 */
export function PersonPage({ id }: { id: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const pid = PEOPLE[id] ? id : "p2";
  const pr = PEOPLE[pid];
  const co = COMPANIES[pr.coId];

  const rjMax = Math.max(1, ...pr.reject.map((r) => r[1]));
  const jobs = useMemo(
    () =>
      Object.keys(JOBS)
        .filter((k) => JOB_PID[k] === pid)
        .slice(0, 5),
    [pid],
  );

  const stats: [string, string | number][] = [
    [t("person.stats.submitted"), pr.stats.submitted],
    [t("person.stats.interviewed"), pr.stats.interviewed],
    [t("person.stats.offers"), pr.stats.offers],
    [t("person.stats.days"), pr.stats.days],
  ];

  const ctxLines = [
    "身份：" + pr.name + "，" + co.name + " " + pr.role + "，" + pr.lineage + "出身",
    "决策风格：" + pr.style.rounds + "；" + pr.style.speed + "；" + pr.style.mode,
    "偏好：" + pr.prefs.map((x) => x.dim + "→" + x.pref).join("；"),
    "雷区：" + pr.redlines.join("；"),
    "历史反馈学到的筛选口径：" + pr.interviews.map((i) => i.learned).join(" "),
  ];
  const ctxCount =
    pr.prefs.length + pr.likes.length + pr.dislikes.length + pr.redlines.length + pr.interviews.length * 2 + 6;

  return (
    <div className="bg-background relative flex h-full min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: pr.name }]} />

      <ScrollArea className="min-h-0 w-full flex-1">
        <div className="pb-18">
          <div className="bg-card border-border border-b px-7 pt-6 pb-5.5">
            <div className="flex flex-wrap items-start gap-4.5 gap-y-4">
              <div className="bg-muted text-foreground flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-xl font-semibold">
                {pr.initial}
              </div>
              <div className="min-w-0 flex-1">
                <div className="mb-1.5 flex flex-wrap items-center gap-2.5">
                  <h1 className="text-2xl font-semibold tracking-tight">{pr.name}</h1>
                  <span className="text-primary bg-primary/10 rounded-full px-2 py-0.5 text-xs">{pr.tag}</span>
                  <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-xs">
                    {pr.lineage}出身
                  </span>
                </div>
                <div className="mb-1.5 flex items-center gap-2">
                  <span className="text-foreground text-sm">{pr.role}</span>
                  <span className="text-muted-foreground text-sm">·</span>
                  <button
                    type="button"
                    onClick={() => navigate(`/workbench/companies/${pr.coId}`)}
                    className="text-foreground cursor-pointer border-none bg-transparent p-0 text-sm"
                  >
                    {co.name}
                  </button>
                </div>
                <div className="text-muted-foreground text-xs">
                  {pr.tenure} · 汇报给 {pr.reportsTo} · {pr.team} · {pr.school}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-x-7 gap-y-3">
                {stats.map(([label, value]) => (
                  <div key={label}>
                    <div className="text-muted-foreground mb-1 text-xs">{label}</div>
                    <div className="text-lg font-semibold tracking-tight">{value}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="px-7 pt-5">
            <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.7fr_1fr] 2xl:grid-cols-[2.3fr_1fr]">
              <div className="flex flex-col gap-4">
                <Card pad="p-5">
                  <Title t={t("person.prefs.title")} s={t("person.prefs.subtitle")} />
                  <div className="flex flex-col gap-3.5">
                    {pr.prefs.map((x) => (
                      <div key={x.dim}>
                        <div className="mb-[5px] flex items-center gap-2">
                          <span className="text-muted-foreground w-16 shrink-0 text-xs">{x.dim}</span>
                          <span className="text-foreground flex-1 text-sm font-medium text-pretty">{x.pref}</span>
                          <span className="text-muted-foreground text-xs tabular-nums">{x.w}</span>
                        </div>
                        <div className="pl-18">
                          <span className="bg-muted mb-1 block h-1 overflow-hidden rounded-full">
                            <span className="bg-foreground block h-full rounded-full" style={{ width: x.w + "%" }} />
                          </span>
                          <span className="text-muted-foreground text-xs">
                            {t("person.prefs.basedOn", { src: x.src })}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="border-muted mt-4 grid grid-cols-2 gap-4 border-t pt-4">
                    <div>
                      <div className="mb-2 text-xs font-semibold">{t("person.prefs.plus")}</div>
                      <div className="flex flex-col gap-[5px]">
                        {pr.likes.map((l) => (
                          <div key={l} className="text-success text-xs leading-snug">
                            {l}
                          </div>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-2 text-xs font-semibold">{t("person.prefs.minus")}</div>
                      <div className="flex flex-col gap-[5px]">
                        {pr.dislikes.map((l) => (
                          <div key={l} className="text-warning text-xs leading-snug">
                            {l}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                </Card>

                <Card pad="p-5">
                  <Title t={t("person.feedback.title")} s={t("person.feedback.subtitle")} bottom="mb-4.5" />
                  {pr.interviews.map((i) => (
                    <div key={i.date} className="grid grid-cols-[88px_20px_1fr]">
                      <div className="text-muted-foreground pt-0.5 text-xs tabular-nums">{i.date}</div>
                      <div className="flex flex-col items-center">
                        <span className="bg-muted-foreground mt-[5px] h-2 w-2 shrink-0 rounded-full" />
                        <span className="bg-border w-px flex-1" />
                      </div>
                      <div className="pb-5.5 pl-3.5">
                        <div className="mb-1.5 flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium">{i.who}</span>
                          <span className="text-muted-foreground text-xs">{i.job}</span>
                          <span
                            className={cn(
                              "text-2xs rounded-full px-2 py-0.5 font-medium",
                              i.result === "通过"
                                ? "text-success bg-success/10"
                                : i.result === "进行中"
                                  ? "text-primary bg-primary/10"
                                  : "text-muted-foreground bg-muted",
                            )}
                          >
                            {i.result}
                          </span>
                        </div>
                        <div className="text-foreground mb-2 text-sm leading-[1.65] text-pretty">{i.quote}</div>
                        <div className="bg-background border-muted flex items-start gap-2 rounded-md border px-3 py-2.5">
                          <span className="text-primary shrink-0 pt-px text-xs">{t("person.feedback.activeRule")}</span>
                          <span className="text-foreground text-xs leading-relaxed text-pretty">{i.learned}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </Card>

                <Card pad="p-5">
                  <Title t={t("person.background.title")} s={t("person.background.subtitle")} />
                  {pr.background.map(([period, company, role]) => (
                    <div key={period} className="border-muted flex items-baseline gap-3.5 border-b py-2">
                      <span className="text-muted-foreground w-24 shrink-0 text-xs">{period}</span>
                      <span className="flex-1 text-sm font-medium">{company}</span>
                      <span className="text-muted-foreground text-xs">{role}</span>
                    </div>
                  ))}
                </Card>
              </div>

              <div className="flex flex-col gap-4">
                <Card>
                  <div className="mb-3.5 text-sm font-semibold">{t("person.style.title")}</div>
                  <div className="flex flex-col gap-3">
                    {[
                      [t("person.style.rounds"), pr.style.rounds],
                      [t("person.style.speed"), pr.style.speed],
                      [t("person.style.mode"), pr.style.mode],
                      [t("person.style.negotiation"), pr.style.negotiation],
                    ].map(([label, v]) => (
                      <div key={label}>
                        <div className="text-muted-foreground mb-[3px] text-xs">{label}</div>
                        <div className="text-foreground text-sm leading-snug">{v}</div>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card>
                  <Title t={t("person.reject.title")} s={t("person.reject.subtitle")} />
                  <div className="flex flex-col gap-2.5">
                    {pr.reject.map(([label, v]) => (
                      <div key={label}>
                        <div className="mb-[5px] flex items-center gap-2">
                          <span className="text-foreground flex-1 text-xs">{label}</span>
                          <span className="text-muted-foreground text-xs">
                            {t("person.reject.times", { count: v })}
                          </span>
                        </div>
                        <span className="bg-muted block h-[5px] overflow-hidden rounded-full">
                          <span
                            className="bg-foreground block h-full rounded-full"
                            style={{ width: (v / rjMax) * 100 + "%" }}
                          />
                        </span>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card>
                  <div className="mb-3 text-sm font-semibold">{t("person.tips.title")}</div>
                  <div className="mb-3.5 flex flex-col gap-2">
                    {pr.tips.map((x) => (
                      <div key={x} className="flex items-start gap-2">
                        <span className="bg-primary mt-[7px] h-[5px] w-[5px] shrink-0 rounded-full" />
                        <span className="text-foreground text-xs leading-relaxed text-pretty">{x}</span>
                      </div>
                    ))}
                  </div>
                  <div className="mb-2 text-xs font-semibold">{t("person.tips.redlines")}</div>
                  <div className="flex flex-col gap-1.5">
                    {pr.redlines.map((x) => (
                      <div key={x} className="text-destructive text-xs leading-relaxed text-pretty">
                        {x}
                      </div>
                    ))}
                  </div>
                </Card>

                <Card>
                  <div className="mb-2 text-sm font-semibold">{t("person.pitch.title")}</div>
                  <div className="text-muted-foreground bg-background border-muted rounded-md border px-3.5 py-3 text-sm leading-relaxed text-pretty">
                    {pr.pitch}
                  </div>
                </Card>

                {jobs.length > 0 && (
                  <Card>
                    <div className="mb-3.5 text-sm font-semibold">{t("person.ownedJobs")}</div>
                    <div className="flex flex-col gap-2">
                      {jobs.map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => navigate(`/workbench/jobs/${k}`)}
                          className="flex w-full cursor-pointer items-center gap-2 border-none bg-transparent py-1.5 text-left"
                        >
                          <span className="text-foreground flex-1 text-xs">{JOBS[k].title}</span>
                          <span className="text-muted-foreground text-xs">
                            {JOBS[k].dept} · {JOBS[k].salary}
                          </span>
                        </button>
                      ))}
                    </div>
                  </Card>
                )}

                {/* Agent 可用上下文 —— 设计稿里唯一的深色卡片，主题无关地保持深色 */}
                <div className="rounded-lg bg-zinc-950 p-4.5">
                  <div className="mb-2 flex items-center gap-2">
                    <span className="text-sm font-semibold text-white">{t("person.agentCtx.title")}</span>
                    <span className="text-xs text-zinc-400">{t("person.agentCtx.count", { count: ctxCount })}</span>
                  </div>
                  <div className="mb-3 text-xs leading-relaxed text-pretty text-zinc-400">
                    {t("person.agentCtx.note")}
                  </div>
                  <div className="flex flex-col gap-2">
                    {ctxLines.map((l) => (
                      <div
                        key={l}
                        className="rounded-md bg-white/[0.06] px-2.5 py-2 text-xs leading-[1.65] text-pretty text-zinc-300"
                      >
                        {l}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </ScrollArea>

      <WorkbenchToast />
      <WorkbenchOverlays />
    </div>
  );
}

function Card({ children, pad = "p-[18px]" }: { children: React.ReactNode; pad?: string }) {
  return <div className={cn("bg-card border-border rounded-lg border", pad)}>{children}</div>;
}

function Title({ t, s, bottom = "mb-4" }: { t: string; s?: string; bottom?: string }) {
  return (
    <>
      <div className={cn("text-sm font-semibold", s ? "mb-1" : bottom)}>{t}</div>
      {s && <div className={cn("text-muted-foreground text-xs", bottom)}>{s}</div>}
    </>
  );
}
