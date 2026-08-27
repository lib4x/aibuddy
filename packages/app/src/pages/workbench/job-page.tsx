import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { JobPosting, ScoredCandidate } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { JobDescription } from "@/components/job/job-description";
import { JobHero } from "@/components/job/job-hero";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useRouter } from "@/context/router-context";
import { useWorkbenchJobDetail } from "@/hooks/queries/use-workbench";

import { WorkbenchHeader } from "./components/workbench-header";

function scorePill(score: number): string {
  if (score >= 80) return "text-success bg-success/10";
  if (score >= 60) return "bg-amber-500/10 text-amber-600 dark:text-amber-400";
  return "text-destructive bg-destructive/10";
}

/**
 * 工作台 · 职位交付(BD 视角). Shares the hero + JD with the career job detail (same
 * entity); only the right column differs — here it's the delivery view (pooled
 * candidate matches + sibling openings), where career shows the résumé match.
 */
export function JobPage({ id }: { id: string }) {
  const { t } = useTranslation("workbench");
  const { navigate } = useRouter();
  const { data: detail, isLoading } = useWorkbenchJobDetail(id);

  if (isLoading || !detail) {
    return (
      <div className="bg-background relative flex min-w-0 flex-1 flex-col">
        <WorkbenchHeader crumbs={[{ label: t("nav.job") }]} />
        <div className="px-7 pt-6">
          {isLoading ? (
            <Skeleton className="h-96 w-full rounded-2xl" />
          ) : (
            <div className="text-muted-foreground py-16 text-center text-sm">{t("company.notFound")}</div>
          )}
        </div>
      </div>
    );
  }

  const { job, company, siblings, matches } = detail;

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <WorkbenchHeader crumbs={[{ label: t("nav.job") }, { label: job.title }]} />
      <ScrollArea className="h-full w-full">
        <div className="flex w-full flex-col gap-5 px-7 py-6 pb-18">
          <JobHero
            job={job}
            company={company}
            onOpenCompany={() => {
              if (company) navigate(`/workbench/companies/${company.id}`);
            }}
          />

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,6fr)_minmax(0,4fr)]">
            {/* Left (60%): the shared JD — 信号溯源 appended as its footer. */}
            <div className="min-w-0">
              <JobDescription
                job={job}
                footer={
                  job.trace ? (
                    <div className="border-border/60 mt-6 border-t pt-6">
                      <div className="mb-1.5 text-xs font-semibold">{t("job.trace")}</div>
                      <div className="text-muted-foreground text-xs leading-[1.7] text-pretty">{job.trace}</div>
                    </div>
                  ) : undefined
                }
              />
            </div>

            {/* Right (40%): the differentiator — pooled-candidate delivery + sibling openings. */}
            <div className="flex flex-col gap-4">
              <RailCard>
                <div className="mb-4 flex items-center gap-2.5">
                  <span className="text-sm font-semibold">{t("job.talentMatch")}</span>
                  <span className="text-muted-foreground text-xs">
                    {t("job.matchCount", { count: matches.length })}
                  </span>
                </div>
                {matches.length === 0 ? (
                  <div className="border-border rounded-md border border-dashed p-8 text-center">
                    <div className="text-muted-foreground mb-1.5 text-sm">{t("job.noTalentTitle")}</div>
                    <div className="text-muted-foreground text-xs">{t("job.noTalentNote")}</div>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    {matches.map(({ candidate, match }: ScoredCandidate) => (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => navigate(`/workbench/talents/${candidate.id}`)}
                        className="border-border hover:border-primary/40 flex w-full items-center gap-3.5 rounded-md border p-3.5 text-left transition-colors"
                      >
                        <span className="bg-muted text-muted-foreground flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold">
                          {candidate.name.trim().charAt(0)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-semibold">{candidate.name}</div>
                          <div className="text-muted-foreground truncate text-xs">{candidate.headline}</div>
                          {match.verdict ? (
                            <div className="text-muted-foreground/80 mt-0.5 truncate text-xs">{match.verdict}</div>
                          ) : null}
                        </div>
                        <span
                          className={cn(
                            "rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums",
                            scorePill(match.score),
                          )}
                        >
                          {match.score}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </RailCard>

              {siblings.length > 0 ? (
                <RailCard>
                  <div className="mb-3 text-sm font-semibold">{t("job.siblings")}</div>
                  <div className="flex flex-col gap-1">
                    {siblings.map((s: JobPosting) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => navigate(`/workbench/jobs/${s.id}`)}
                        className="hover:bg-muted flex w-full cursor-pointer items-center gap-2 rounded-md border-none bg-transparent px-2 py-1.5 text-left"
                      >
                        <span className="text-foreground flex-1 truncate text-xs">{s.title}</span>
                        {s.salary ? (
                          <span className="text-muted-foreground shrink-0 text-xs">
                            {t("company.jobs.salary", { min: s.salary.min, max: s.salary.max })}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                </RailCard>
              ) : null}

              {/* 交付力 / HR 画像 / BD 话术 —— 尚无数据源,占位说明(见设计文档) */}
              <RailCard>
                <div className="mb-1.5 text-sm font-semibold">{t("job.pendingTitle")}</div>
                <div className="text-muted-foreground text-xs leading-relaxed text-pretty">{t("job.pendingNote")}</div>
              </RailCard>
            </div>
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

/** Right-rail card — matches the career detail's card language (rounded-2xl + subtle shadow). */
function RailCard({ children }: { children: ReactNode }) {
  return <div className="bg-card border-border rounded-2xl border p-5 shadow-sm">{children}</div>;
}
