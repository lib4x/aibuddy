import { useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ChevronRight, GraduationCap, Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { JobMatch, RequirementVerdict } from "@aibuddy/common";

import { cn } from "@/lib/utils";
import { CopilotHost, useCopilot } from "@/components/copilot/copilot-host";
import { JobDescription } from "@/components/job/job-description";
import { JobHero } from "@/components/job/job-hero";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { PageBreadcrumb } from "@/components/layout/page-breadcrumb";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useJobDetail, useMyCandidate, useOpenCoach } from "@/hooks/queries/use-career";

type Tab = "match" | "plan" | "interview";

const VERDICT_MARK: Record<RequirementVerdict, string> = { met: "✓", partial: "~", unmet: "✕" };
const VERDICT_MARK_STYLE: Record<RequirementVerdict, string> = {
  met: "bg-success/15 text-success",
  partial: "bg-warning/15 text-warning",
  unmet: "bg-destructive/15 text-destructive",
};

function scoreStroke(score: number): string {
  if (score >= 80) return "var(--success)";
  if (score >= 60) return "var(--warning)";
  return "var(--destructive)";
}

export function JobPage({ id }: { id: string }) {
  // The coach docks on the RIGHT beside the job detail (CopilotHost), not as a full-page takeover.
  return (
    <CopilotHost>
      <JobDetail id={id} />
    </CopilotHost>
  );
}

function JobDetail({ id }: { id: string }) {
  const { t } = useTranslation("career");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const copilot = useCopilot();
  const [tab, setTab] = useState<Tab>("match");

  const { data: detail, isLoading } = useJobDetail(id);
  const { data: candidate } = useMyCandidate();
  const openCoach = useOpenCoach();

  if (isLoading || !detail) {
    return (
      <div className="bg-background relative flex h-full min-w-0 flex-1 flex-col">
        <NavPanelHeader left={<span className="text-sm font-semibold">{t("common.loading")}</span>} />
        <div className="w-full px-6 pt-6 xl:px-8">
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  const { job, match } = detail;
  const hasResume = candidate != null;
  const analyzing = match?.status === "matching";
  const existingCoachTaskId = match?.coachTaskId ?? null;

  // Resolve the (live-or-recreated) coach task, then dock it on the right. Never open a raw
  // coachTaskId directly — it may be dangling (deleted task) → a ghost that 404s. On close,
  // refetch the detail so the MatchPanel reflects whatever the coach persisted.
  const startCoach = () => {
    openCoach.mutate(id, {
      onSuccess: ({ taskId, created }) =>
        copilot.open({
          taskId,
          title: t("coach.panelTitle", { defaultValue: "AI 求职教练" }),
          subtitle: job.title,
          icon: <GraduationCap className="size-3.5" />,
          placeholder: t("coach.composer", { defaultValue: "顺着建议点,或直接问我任何问题…" }),
          // Fresh task → auto-run its kickoff; reopen → never auto-continue a stopped/aborted turn.
          autoStart: created,
          onClose: () => {
            void queryClient.invalidateQueries({ queryKey: ["career", "job", id] });
            void queryClient.invalidateQueries({ queryKey: ["career", "matches"] });
          },
        }),
    });
  };

  return (
    <div className="bg-background relative flex h-full min-w-0 flex-1 flex-col">
      <NavPanelHeader
        left={<PageBreadcrumb items={[{ label: t("detail.crumb"), href: "/career" }, { label: job.title }]} />}
      />
      <ScrollArea className="min-h-0 w-full flex-1">
        <div className="flex w-full flex-col gap-5 px-6 py-6 xl:px-8">
          {/* Hero is pure job info — the coach CTA + status now live in the panel that produces them. */}
          <JobHero
            job={job}
            company={detail.company}
            onOpenCompany={() => navigate(`/workbench/companies/${job.companyId}`)}
          />

          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,6fr)_minmax(0,4fr)]">
            {/* Left (60%): the JD, sticky. The taller analysis drives the scroll while this pins beside it —
                so the JD stays in view and neither side leaves a blank half-page. */}
            <div className="min-w-0 xl:sticky xl:top-6 xl:self-start">
              <JobDescription job={job} />
            </div>
            {/* Right (40%): the AI job-coach panel — owns the CTA, status, and analysis in one surface. */}
            <MatchPanel
              match={match}
              analyzing={analyzing}
              tab={tab}
              setTab={setTab}
              hasResume={hasResume}
              busy={openCoach.isPending}
              existing={Boolean(existingCoachTaskId)}
              onStart={startCoach}
              onEditResume={() => navigate("/career")}
            />
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}

// ── score → level-pill color (used by the coach panel's match badge) ──

function scorePill(score: number): string {
  if (score >= 80) return "text-success bg-success/10";
  if (score >= 60) return "bg-warning/10 text-warning";
  return "text-destructive bg-destructive/10";
}

// ── Right rail: the AI job-coach panel — CTA + status + analysis in ONE surface ──

/** Little funnel preview shown under the empty-state CTA — what the coaching journey covers. */
function CoachSteps() {
  const { t } = useTranslation("career");
  const steps = [
    t("coach.stepMatch", { defaultValue: "匹配分析" }),
    t("coach.stepResume", { defaultValue: "简历优化" }),
    t("coach.stepInterview", { defaultValue: "面试准备" }),
    t("coach.stepMock", { defaultValue: "模拟面试" }),
  ];
  return (
    <div className="text-muted-foreground text-2xs flex flex-wrap items-center justify-center gap-1.5">
      {steps.map((s, i) => (
        <span key={s} className="flex items-center gap-1.5">
          {s}
          {i < steps.length - 1 ? <span className="text-border">→</span> : null}
        </span>
      ))}
    </div>
  );
}

function MatchPanel({
  match,
  analyzing,
  tab,
  setTab,
  hasResume,
  busy,
  existing,
  onStart,
  onEditResume,
}: {
  match: JobMatch | null;
  analyzing: boolean;
  tab: Tab;
  setTab: (t: Tab) => void;
  hasResume: boolean;
  busy: boolean;
  existing: boolean;
  onStart: () => void;
  onEditResume: () => void;
}) {
  const { t } = useTranslation("career");
  const ready = match?.status === "ready";
  return (
    <div className={cn("card flex flex-col rounded-2xl", !ready && "min-h-[360px]")}>
      {/* Header — the coach's identity; once analysed it also carries the "continue" action. */}
      <div className="border-border flex items-center justify-between gap-2 border-b px-5 py-3.5">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <span className="bg-primary/10 text-primary grid size-6 place-items-center rounded-sm">
            <GraduationCap className="size-3.5" />
          </span>
          {t("coach.panelTitle", { defaultValue: "AI 求职教练" })}
        </div>
        {ready ? (
          <Button variant="ghost" size="sm" onClick={onStart} disabled={busy} className="text-primary -mr-2">
            {busy ? <Loader2 className="size-4 animate-spin" /> : null}
            {t("coach.resumeShort", { defaultValue: "继续辅导" })}
            <ChevronRight className="size-4" />
          </Button>
        ) : null}
      </div>

      <div className="flex flex-1 flex-col p-5">
        {ready && match ? (
          <>
            {/* Score summary — always visible above the tabs. */}
            <div className="flex items-center gap-4">
              <ScoreRing score={match.score} />
              <div className="min-w-0">
                <span
                  className={cn(
                    "text-2xs mb-1 inline-block rounded-full px-2 py-0.5 font-bold",
                    scorePill(match.score),
                  )}
                >
                  {t("detail.matchBadge", { score: match.score })}
                </span>
                <div className="text-sm font-semibold text-pretty">{match.verdict}</div>
              </div>
            </div>
            <div className="border-border mt-4 flex gap-5 border-b">
              {(["match", "plan", "interview"] as Tab[]).map((k) => (
                <button
                  key={k}
                  onClick={() => setTab(k)}
                  className={cn(
                    "-mb-px border-b-2 pb-2.5 text-sm font-semibold transition-colors",
                    tab === k ? "border-primary text-foreground" : "text-muted-foreground border-transparent",
                  )}
                >
                  {t(`tabs.${k}`)}
                </button>
              ))}
            </div>
            <div className="pt-4">
              {tab === "match" ? <MatchTab match={match} /> : null}
              {tab === "plan" ? <PlanTab match={match} /> : null}
              {tab === "interview" ? <InterviewTab match={match} /> : null}
            </div>
          </>
        ) : analyzing ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
            <Loader2 className="text-muted-foreground size-6 animate-spin" />
            <p className="text-muted-foreground text-sm">{t("detail.analyzing")}</p>
          </div>
        ) : (
          // Empty state — the coach entry itself: value prop + the single primary CTA (+ funnel preview),
          // or a disabled CTA + résumé prompt when there's no résumé to anchor the coaching.
          <div className="flex flex-1 flex-col items-center justify-center gap-4 py-8 text-center">
            <p className="text-muted-foreground max-w-[30ch] text-sm leading-relaxed text-pretty">
              {hasResume
                ? t("coach.pitch", {
                    defaultValue: "让 AI 教练看清你和这个岗位的匹配,再陪你一步步优化简历、准备面试。",
                  })
                : t("coach.pitchNoResume", {
                    defaultValue: "完善简历后,AI 教练就能分析你与这个岗位的匹配,并陪你优化、准备面试。",
                  })}
            </p>
            <Button onClick={onStart} disabled={!hasResume || busy}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : null}
              {existing
                ? t("coach.resume", { defaultValue: "继续求职辅导" })
                : t("coach.start", { defaultValue: "开始求职辅导" })}
            </Button>
            {hasResume ? (
              <CoachSteps />
            ) : (
              <button onClick={onEditResume} className="text-primary text-xs font-medium">
                {t("coach.editResume", { defaultValue: "去完善简历 ›" })}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground mt-5 mb-3 text-xs font-bold tracking-wide uppercase first:mt-0">
      {children}
    </div>
  );
}

function ScoreRing({ score }: { score: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const offset = c * (1 - Math.max(0, Math.min(100, score)) / 100);
  return (
    <div className="relative size-24 shrink-0">
      <svg width="96" height="96" viewBox="0 0 96 96" className="-rotate-90">
        <circle cx="48" cy="48" r={r} fill="none" stroke="var(--muted)" strokeWidth="9" />
        <circle
          cx="48"
          cy="48"
          r={r}
          fill="none"
          stroke={scoreStroke(score)}
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={offset}
        />
      </svg>
      <div className="absolute inset-0 grid place-items-center">
        <span className="text-2xl font-bold tabular-nums">{score}</span>
      </div>
    </div>
  );
}

function MatchTab({ match }: { match: JobMatch }) {
  const { t } = useTranslation("career");
  return (
    <div>
      {match.dimensions.length > 0 ? (
        <>
          <SectionLabel>{t("match.dimensions")}</SectionLabel>
          <div className="flex flex-col gap-2.5">
            {match.dimensions.map((d, i) => (
              <div key={i} className="grid grid-cols-[64px_1fr_30px] items-center gap-3">
                <span className="text-muted-foreground truncate text-xs">{d.label}</span>
                <span className="bg-muted block h-1.5 overflow-hidden rounded-full">
                  <span
                    className="bg-primary block h-full rounded-full"
                    style={{ width: `${Math.max(0, Math.min(100, d.value))}%` }}
                  />
                </span>
                <span className="text-foreground/90 text-right text-xs font-semibold tabular-nums">
                  {d.value}
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}

      <SectionLabel>{t("match.requirements")}</SectionLabel>
      <div className="flex flex-col gap-2">
        {match.requirementHits.map((r, i) => (
          <div key={i} className="border-border flex gap-2.5 rounded-[10px] border p-3">
            <span
              className={cn(
                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full text-xs font-bold",
                VERDICT_MARK_STYLE[r.verdict],
              )}
            >
              {VERDICT_MARK[r.verdict]}
            </span>
            <div className="min-w-0">
              <div className="text-sm font-medium">{r.requirement}</div>
              <div className="text-muted-foreground mt-1 text-xs leading-relaxed">
                {r.evidence}
                {r.evidenceSource ? (
                  <span className="text-primary">
                    {" "}
                    — {t("match.evidenceFrom")} · {r.evidenceSource}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        ))}
      </div>

      {match.strengths.length > 0 ? (
        <>
          <SectionLabel>{t("match.strengths")}</SectionLabel>
          <ul className="flex flex-col gap-2">
            {match.strengths.map((s, i) => (
              <li key={i} className="text-foreground/90 flex gap-2 text-sm leading-relaxed">
                <span className="bg-success mt-1.5 size-1.5 shrink-0 rounded-full" />
                {s}
              </li>
            ))}
          </ul>
        </>
      ) : null}

      {match.gaps.length > 0 ? (
        <>
          <SectionLabel>{t("match.gaps")}</SectionLabel>
          <ul className="flex flex-col gap-2">
            {match.gaps.map((g, i) => (
              <li key={i} className="text-foreground/90 flex gap-2 text-sm leading-relaxed">
                <span className="bg-destructive mt-1.5 size-1.5 shrink-0 rounded-full" />
                {g.gap}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}

function PlanTab({ match }: { match: JobMatch }) {
  const { t } = useTranslation("career");
  const path = match.careerPath;
  if (match.gaps.length === 0 && !path) return <p className="text-muted-foreground text-sm">{t("plan.empty")}</p>;
  return (
    <div>
      <SectionLabel>{t("plan.title")}</SectionLabel>
      <div className="flex flex-col gap-2">
        {match.gaps.map((g, i) => (
          <div key={i} className="border-border flex items-center justify-between gap-3 rounded-[10px] border p-3">
            <div className="min-w-0">
              <div className="text-sm font-medium">{g.gap}</div>
              <div className="text-muted-foreground mt-1 text-xs leading-relaxed">{g.plan}</div>
            </div>
            {g.effortWeeks ? (
              <span className="text-primary bg-primary/10 shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold">
                {t("plan.effortWeeks", { weeks: g.effortWeeks })}
              </span>
            ) : null}
          </div>
        ))}
      </div>

      {path ? (
        <>
          <SectionLabel>{t("plan.path")}</SectionLabel>
          <div className="flex flex-wrap items-center gap-2">
            {path.steps.map((step, i) => (
              <span key={i} className="flex items-center gap-2">
                <span
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs",
                    i === path.currentIndex
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "bg-muted text-muted-foreground",
                  )}
                >
                  {step}
                </span>
                {i < path.steps.length - 1 ? <span className="text-muted-foreground/60">→</span> : null}
              </span>
            ))}
          </div>
          {path.note ? <p className="text-muted-foreground mt-3 text-sm leading-relaxed">{path.note}</p> : null}
        </>
      ) : null}
    </div>
  );
}

function InterviewTab({ match }: { match: JobMatch }) {
  const { t } = useTranslation("career");
  if (!match.interview) return <p className="text-muted-foreground text-sm">{t("interview.empty")}</p>;
  const { likelyQuestions, companyAngles } = match.interview;
  return (
    <div>
      <SectionLabel>{t("interview.likelyQuestions")}</SectionLabel>
      <div className="flex flex-col gap-2">
        {likelyQuestions.map((q, i) => (
          <div key={i} className="border-border rounded-[10px] border p-3">
            <div className="text-sm font-medium">{q.question}</div>
            <div className="text-muted-foreground mt-1 text-xs">{q.angle}</div>
            <div className="bg-muted mt-2.5 rounded-md p-2.5 text-xs leading-relaxed">
              <span className="text-muted-foreground text-2xs mb-1 block font-bold tracking-wide uppercase">
                {t("interview.answerSeed")}
              </span>
              {q.answerSeed}
            </div>
          </div>
        ))}
      </div>

      {companyAngles.length > 0 ? (
        <>
          <SectionLabel>{t("interview.companyAngles")}</SectionLabel>
          <div className="border-primary/30 bg-primary/5 rounded-[10px] border p-4">
            <div className="text-primary text-2xs mb-2 flex items-center gap-1.5 font-bold tracking-wide uppercase">
              <span className="bg-primary size-1.5 rounded-full" />
              {t("interview.fromDossier")}
            </div>
            <ul className="flex flex-col gap-2">
              {companyAngles.map((a, i) => (
                <li key={i} className="text-foreground/90 flex gap-2 text-sm leading-relaxed">
                  <span className="text-primary">•</span>
                  {a}
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : null}
    </div>
  );
}
