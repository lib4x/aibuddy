import { Activity, CalendarClock, RefreshCw, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ResumeExperienceItem } from "@/components/resume-experience";
import { ResumeHeader } from "@/components/resume-header";
import { ResumeSkills } from "@/components/resume-skills";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Timeline, TimelineConnector, TimelineContent, TimelineDot, TimelineItem } from "@/components/ui/timeline";
import { useRegeneratePortrait, useTalentDetail } from "@/hooks/queries/use-workbench";

import { WorkbenchHeader } from "./components/workbench-header";

/** 工作台 · 人才详情(BD 视角)—— 真实候选人档案(只读)。复用求职侧简历标签。 */
export function TalentPage({ id }: { id: string }) {
  const { t } = useTranslation("career");
  const { t: tw } = useTranslation("workbench");
  const { data: c, isLoading } = useTalentDetail(id);
  const regenerate = useRegeneratePortrait();

  if (isLoading || !c) {
    return (
      <div className="bg-background relative flex min-w-0 flex-1 flex-col">
        <WorkbenchHeader crumbs={[{ label: tw("nav.talents"), to: "/workbench/talents" }]} />
        <div className="px-7 pt-6">
          {isLoading ? (
            <Skeleton className="h-96 w-full rounded-2xl" />
          ) : (
            <div className="text-muted-foreground py-16 text-center text-sm">{tw("company.notFound")}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: tw("nav.talents"), to: "/workbench/talents" }, { label: c.name }]} />
      <ScrollArea className="h-full w-full">
        <div className="w-full px-6 py-6 xl:px-8">
          <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_312px]">
            <article className="bg-card border-border rounded-2xl border px-7 pt-9 pb-11 shadow-sm sm:px-12">
              <ResumeHeader candidate={c} variant="bd" />

              {c.summary ? (
                <Section title={t("resume.sections.summary")}>
                  <p className="text-foreground/90 text-sm leading-[1.9] text-pretty">{c.summary}</p>
                  {c.highlights.length > 0 ? (
                    <div className="mt-3 flex flex-col gap-2">
                      {c.highlights.map((h, i) => (
                        <div key={i} className="flex items-start gap-2.5">
                          <span className="bg-primary/70 mt-[7px] size-1.5 shrink-0 rounded-full" />
                          <span className="text-muted-foreground flex-1 text-sm leading-[1.75] text-pretty">{h}</span>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </Section>
              ) : null}

              {c.experience.length > 0 ? (
                <Section title={`${t("resume.sections.experience")}(${c.experience.length})`}>
                  <div className="flex flex-col">
                    {c.experience.map((e, i) => (
                      <ResumeExperienceItem key={i} entry={e} />
                    ))}
                  </div>
                </Section>
              ) : null}

              {c.skills.length > 0 ? (
                <Section
                  title={t("resume.sections.skills")}
                  note={c.skillsInferred ? tw("talents.rail.inferred") : undefined}
                >
                  <ResumeSkills skills={c.skills} />
                </Section>
              ) : null}

              {c.education.length > 0 ? (
                <Section title={t("resume.sections.education")}>
                  <div className="flex flex-col gap-2">
                    {c.education.map((e, i) => (
                      <div key={i} className="flex items-baseline gap-3">
                        <span className="text-sm font-medium">{e.school}</span>
                        <span className="text-muted-foreground flex-1 text-sm">{e.degree}</span>
                        {e.year ? <span className="text-muted-foreground/70 font-mono text-xs">{e.year}</span> : null}
                      </div>
                    ))}
                  </div>
                </Section>
              ) : null}

              {c.certifications.length > 0 || c.languages.length > 0 ? (
                <div className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
                  {c.certifications.length > 0 ? (
                    <Section title={t("resume.sections.certs")}>
                      <ChipList items={c.certifications} />
                    </Section>
                  ) : null}
                  {c.languages.length > 0 ? (
                    <Section title={t("resume.sections.languages")}>
                      <ChipList items={c.languages} />
                    </Section>
                  ) : null}
                </div>
              ) : null}
            </article>

            {/* side: BD workspace — AI portrait → outreach log → activity → risks */}
            <aside className="flex flex-col gap-4">
              {/* AI portrait — synthesized read (intent × market × strengths × watch-outs) */}
              <div className="border-primary/20 from-primary/5 to-card rounded-xl border bg-gradient-to-b p-4">
                <div className="mb-2.5 flex items-center gap-1.5">
                  <Sparkles className="text-primary size-3.5" />
                  <span className="text-primary text-xs font-semibold">{tw("talents.rail.aiPortrait")}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-primary ml-auto size-6"
                    title={tw("talents.rail.regenerate")}
                    disabled={regenerate.isPending}
                    onClick={() => regenerate.mutate(c.id)}
                  >
                    <RefreshCw className={cn("size-3.5", regenerate.isPending && "animate-spin")} />
                  </Button>
                </div>
                {c.aiPortrait ? (
                  <p className="text-foreground/90 text-xs leading-relaxed text-pretty">{c.aiPortrait}</p>
                ) : (
                  <p className="text-muted-foreground/70 text-xs leading-relaxed">
                    {regenerate.isPending ? tw("talents.rail.generating") : tw("talents.rail.portraitEmpty")}
                  </p>
                )}
                {typeof c.marketPct === "number" || typeof c.expectationPct === "number" ? (
                  <div className="mt-3.5 flex flex-col gap-2">
                    {typeof c.marketPct === "number" ? (
                      <RailBar label={tw("talents.rail.marketPct")} value={c.marketPct} />
                    ) : null}
                    {typeof c.expectationPct === "number" ? (
                      <RailBar label={tw("talents.rail.expectPct")} value={c.expectationPct} tone="warning" />
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* outreach log — real touches, newest-first */}
              <RailCard
                icon={CalendarClock}
                title={tw("talents.rail.touches")}
                badge={c.touches.length > 0 ? tw("talents.rail.touchTotal", { count: c.touches.length }) : undefined}
                isEmpty={c.touches.length === 0}
                emptyLabel={tw("talents.rail.touchesEmpty")}
              >
                <Timeline>
                  {c.touches.map((tch, i) => {
                    const tone = outcomeTone(tch.outcome);
                    return (
                      <TimelineItem key={i} className="gap-2.5 pb-4 [--timeline-dot-size:0.5rem]">
                        <TimelineDot color={tone} className="mt-1" />
                        <TimelineConnector />
                        <TimelineContent className="pb-0">
                          <div className="flex items-center gap-2">
                            <span className="text-muted-foreground/70 font-mono text-xs tabular-nums">{tch.date}</span>
                            <span className="truncate text-xs font-medium">{tch.consultant}</span>
                            <span
                              className={cn(
                                "ml-auto shrink-0 rounded-full px-1.5 py-0.5 text-2xs font-medium",
                                OUTCOME_PILL[tone],
                              )}
                            >
                              {tch.outcome}
                            </span>
                          </div>
                          <p className="text-muted-foreground mt-1 text-xs leading-relaxed text-pretty">
                            {tch.summary}
                          </p>
                        </TimelineContent>
                      </TimelineItem>
                    );
                  })}
                </Timeline>
              </RailCard>

              {/* job-seeking activity */}
              <RailCard
                icon={Activity}
                title={tw("talents.rail.activity")}
                isEmpty={c.activitySignals.length === 0}
                emptyLabel={tw("talents.rail.activityEmpty")}
              >
                <div className="flex flex-col">
                  {c.activitySignals.map((s, i) => (
                    <div
                      key={i}
                      className="border-border/60 flex items-start gap-2.5 border-t py-2 first:border-t-0 first:pt-0"
                    >
                      <span className="text-muted-foreground/70 w-9 shrink-0 pt-px font-mono text-xs tabular-nums">
                        {s.occurredAt}
                      </span>
                      <span className="text-foreground/90 flex-1 text-xs leading-snug text-pretty">{s.detail}</span>
                      <span
                        className={cn(
                          "shrink-0 rounded px-1.5 py-0.5 text-2xs font-medium",
                          STRENGTH_PILL[strengthTone(s.strength)],
                        )}
                      >
                        {s.strength}
                      </span>
                    </div>
                  ))}
                </div>
              </RailCard>

              {/* risk flags */}
              <RailCard
                icon={TriangleAlert}
                iconClass="text-warning"
                title={tw("talents.risks")}
                isEmpty={c.risks.length === 0}
                emptyLabel={tw("talents.rail.risksEmpty")}
              >
                <div className="flex flex-col gap-2">
                  {c.risks.map((r, i) => (
                    <div
                      key={i}
                      className="text-muted-foreground flex items-start gap-2 text-xs leading-relaxed text-pretty"
                    >
                      <span className="bg-warning/70 mt-1.5 size-1 shrink-0 rounded-full" />
                      <span className="flex-1">{r}</span>
                    </div>
                  ))}
                </div>
              </RailCard>
            </aside>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <div className="mb-4 flex items-center gap-3">
        <span className="text-sm font-semibold tracking-[0.14em] uppercase">{title}</span>
        {note ? (
          <span className="text-muted-foreground bg-muted rounded-full px-2 py-0.5 text-2xs font-medium">{note}</span>
        ) : null}
        <span className="bg-border h-px flex-1" />
      </div>
      {children}
    </section>
  );
}

/** A right-rail section card — header (icon + title + optional badge) with a body or an empty state. */
function RailCard({
  icon: Icon,
  iconClass = "text-muted-foreground",
  title,
  badge,
  isEmpty,
  emptyLabel,
  children,
}: {
  icon: LucideIcon;
  iconClass?: string;
  title: string;
  badge?: string;
  isEmpty: boolean;
  emptyLabel: string;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-card border-border rounded-xl border p-4">
      <div className="mb-3 flex items-center gap-2">
        <Icon className={cn("size-3.5", iconClass)} />
        <span className="text-sm font-semibold">{title}</span>
        {badge ? (
          <span className="text-muted-foreground bg-muted ml-auto rounded-full px-2 py-0.5 font-mono text-2xs tabular-nums">
            {badge}
          </span>
        ) : null}
      </div>
      {isEmpty ? (
        <div className="flex flex-col items-center gap-2 px-2 py-3 text-center">
          <div className="bg-muted/50 grid size-9 place-items-center rounded-md">
            <Icon className="text-muted-foreground/40 size-4" strokeWidth={1.75} />
          </div>
          <span className="text-muted-foreground/70 text-xs">{emptyLabel}</span>
        </div>
      ) : (
        children
      )}
    </div>
  );
}

/** A labelled 0-100 percentile bar for the AI-portrait card. */
function RailBar({ label, value, tone = "primary" }: { label: string; value: number; tone?: "primary" | "warning" }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="text-muted-foreground w-16 shrink-0 truncate text-xs" title={label}>
        {label}
      </span>
      <span className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
        <span
          className={cn("block h-full rounded-full", tone === "warning" ? "bg-warning" : "bg-primary")}
          style={{ width: `${Math.min(100, Math.max(0, value))}%` }}
        />
      </span>
      <span className="text-foreground w-7 shrink-0 text-right font-mono text-2xs tabular-nums">{value}</span>
    </div>
  );
}

// ── Touch outcome / activity strength → semantic tone (outcomes are free-text zh) ──
type OutcomeTone = "success" | "warning" | "muted";
function outcomeTone(outcome: string): OutcomeTone {
  if (outcome.includes("正向") || outcome.includes("推进")) return "success";
  if (outcome.includes("中止") || outcome.includes("拒") || outcome.includes("失")) return "warning";
  return "muted";
}
const OUTCOME_PILL: Record<OutcomeTone, string> = {
  success: "text-success bg-success/10",
  warning: "text-warning bg-warning/10",
  muted: "text-muted-foreground bg-muted",
};

type StrengthTone = "hi" | "mid" | "env";
function strengthTone(strength: string): StrengthTone {
  if (strength.includes("强")) return "hi";
  if (strength.includes("环境") || strength.includes("弱")) return "env";
  return "mid";
}
const STRENGTH_PILL: Record<StrengthTone, string> = {
  hi: "text-primary bg-primary/10",
  mid: "text-muted-foreground bg-muted",
  env: "text-muted-foreground/70 bg-muted",
};

function ChipList({ items }: { items: string[] }) {
  return (
    <div className="flex flex-col gap-1.5">
      {items.map((it, i) => (
        <div key={i} className="text-foreground text-sm">
          {it}
        </div>
      ))}
    </div>
  );
}
