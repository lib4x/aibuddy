import { useState } from "react";
import { Loader2, Search, Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

import type { Company, JobMatch, JobPosting } from "@aibuddy/common";

import { parseSkillTags } from "@/lib/skill-tags";
import { cn } from "@/lib/utils";
import { NavPanelHeader } from "@/components/layout/nav-panel-header";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { useAnalyzeMatch, useJobs, useMyCandidate, useMyMatches } from "@/hooks/queries/use-career";

type Tier = "strong" | "mid" | "weak";
type Sort = "fit" | "fresh";

function tierOf(score: number): Tier {
  if (score >= 80) return "strong";
  if (score >= 60) return "mid";
  return "weak";
}
const TIER_PILL: Record<Tier, string> = {
  strong: "text-success bg-success/10",
  mid: "bg-warning/10 text-warning",
  weak: "text-destructive bg-destructive/10",
};
const tierLabelKey: Record<Tier, string> = {
  strong: "jobs.tierStrong",
  mid: "jobs.tierMid",
  weak: "jobs.tierWeak",
};
/** Solid tier color for the filled score circle (white number sits on it). */
const TIER_DOT: Record<Tier, string> = {
  strong: "bg-success",
  mid: "bg-warning",
  weak: "bg-destructive",
};

function fmtDate(iso: string): string {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return "";
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Categorical recency badge — color-coded like a job board (recent = warm, older = muted). */
function freshnessBadge(iso: string): { key: string; cls: string } | null {
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return null;
  const days = (Date.now() - ts) / 86_400_000;
  if (days < 0) return null;
  if (days <= 7) return { key: "jobs.fresh7", cls: "bg-info/15 text-info" };
  if (days <= 30) return { key: "jobs.fresh30", cls: "bg-info/8 text-info" };
  if (days <= 90) return { key: "jobs.fresh90", cls: "bg-muted text-muted-foreground" };
  return null;
}

export function JobsPage() {
  const { t } = useTranslation("career");
  const navigate = useNavigate();
  const { data: items, isLoading } = useJobs();
  const { data: matches } = useMyMatches();
  const { data: candidate } = useMyCandidate();
  const analyze = useAnalyzeMatch();
  const [sort, setSort] = useState<Sort>("fit");
  const [q, setQ] = useState("");

  const list = items ?? [];
  const matchByJob = new Map<string, JobMatch>((matches ?? []).map((m) => [m.jobId, m]));
  const readyScore = (job: JobPosting) => {
    const m = matchByJob.get(job.id);
    return m?.status === "ready" ? m.score : -1;
  };

  const filtered = list.filter(({ job: j, company }) => {
    if (!q.trim()) return true;
    const hay = [j.title, j.department, j.city, company?.name, ...j.requirements]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(q.trim().toLowerCase());
  });
  const sorted = [...filtered].sort((a, b) =>
    sort === "fit" ? readyScore(b.job) - readyScore(a.job) : b.job.discoveredAt.localeCompare(a.job.discoveredAt),
  );

  const strong = (matches ?? []).filter((m) => m.status === "ready" && m.score >= 80).length;
  const pending = list.filter(({ job }) => matchByJob.get(job.id)?.status !== "ready").length;
  const fresh7 = list.filter(({ job }) => {
    const ts = Date.parse(job.discoveredAt);
    return !Number.isNaN(ts) && Date.now() - ts <= 7 * 86_400_000;
  }).length;
  const analyzed = (matches ?? []).filter((m) => m.status === "ready").length;

  return (
    <div className="bg-background relative flex min-w-0 flex-1 flex-col">
      <NavPanelHeader
        left={
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-semibold">{t("jobs.title")}</span>
            <span className="text-muted-foreground truncate text-xs">{t("jobs.subtitle")}</span>
          </div>
        }
        right={
          items ? (
            <span className="text-muted-foreground font-mono text-xs">{t("jobs.count", { count: list.length })}</span>
          ) : null
        }
      />
      <ScrollArea className="h-full w-full">
        <div className="w-full px-6 py-6 xl:px-8">
          {/* toolbar */}
          <div className="mb-5 flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[220px] flex-1">
              <Search className="text-muted-foreground/70 absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={t("jobs.searchPlaceholder")}
                className="border-border bg-card focus:border-ring focus:ring-ring/30 h-9 w-full rounded-lg border pr-3 pl-9 text-sm outline-none focus:ring-2"
              />
            </div>
            <div className="bg-card border-border flex items-center gap-0.5 rounded-lg border p-0.5">
              {(["fit", "fresh"] as Sort[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSort(s)}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors",
                    sort === s ? "bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t(s === "fit" ? "jobs.sortFit" : "jobs.sortFresh")}
                </button>
              ))}
            </div>
          </div>

          {items ? <StatStrip total={list.length} strong={strong} pending={pending} fresh7={fresh7} /> : null}

          {isLoading ? (
            <div className="flex flex-col gap-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-36 w-full rounded-2xl" />
              ))}
            </div>
          ) : sorted.length === 0 ? (
            <p className="text-muted-foreground py-16 text-center text-sm">{t("jobs.empty")}</p>
          ) : (
            <>
              <div className="mb-3 flex items-baseline justify-between px-0.5">
                <span className="text-sm font-semibold">{t("jobs.allJobs")}</span>
                <span className="text-muted-foreground text-xs">
                  {t("jobs.countAnalyzed", { count: sorted.length, analyzed })}
                </span>
              </div>
              <div className="flex flex-col gap-3">
                {sorted.map(({ job, company }) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    company={company}
                    match={matchByJob.get(job.id)}
                    canAnalyze={Boolean(candidate)}
                    analyzing={analyze.isPending}
                    onOpen={() => navigate(`/career/jobs/${job.id}`)}
                    onOpenCompany={() => navigate(`/workbench/companies/${job.companyId}`)}
                    onGenerate={() => analyze.mutate(job.id)}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

/** Summary-before-detail: a four-metric strip above the list. Each metric owns one semantic color lane. */
function StatStrip({
  total,
  strong,
  pending,
  fresh7,
}: {
  total: number;
  strong: number;
  pending: number;
  fresh7: number;
}) {
  const { t } = useTranslation("career");
  const stats: { k: string; v: number; dot: string; vc: string; d: string; dc: string; spark?: boolean }[] = [
    {
      k: t("jobs.stat.total"),
      v: total,
      dot: "bg-primary",
      vc: "",
      d: `↑ ${fresh7} ${t("jobs.stat.newThisWeek")}`,
      dc: "text-success",
      spark: true,
    },
    {
      k: t("jobs.stat.strong"),
      v: strong,
      dot: "bg-success",
      vc: "text-success",
      d: t("jobs.stat.strongHint"),
      dc: "text-success",
    },
    {
      k: t("jobs.stat.pending"),
      v: pending,
      dot: "bg-warning",
      vc: "text-warning",
      d: t("jobs.stat.pendingHint"),
      dc: "text-muted-foreground/70",
    },
    {
      k: t("jobs.stat.fresh7"),
      v: fresh7,
      dot: "bg-info",
      vc: "text-info",
      d: t("jobs.stat.freshHint"),
      dc: "text-muted-foreground/70",
    },
  ];
  return (
    <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {stats.map((s) => (
        <div key={s.k} className="bg-card border-border relative overflow-hidden rounded-xl border p-4 shadow-sm">
          <div className="text-muted-foreground flex items-center gap-2 text-xs font-medium">
            <span className={cn("size-1.5 rounded-full", s.dot)} />
            {s.k}
          </div>
          <div className={cn("mt-2 font-mono text-2xl font-bold tabular-nums", s.vc)}>{s.v}</div>
          <div className={cn("text-2xs mt-0.5 font-medium", s.dc)}>{s.d}</div>
          {s.spark ? (
            <svg
              className="text-primary absolute right-3 bottom-3 opacity-80"
              width="52"
              height="20"
              viewBox="0 0 52 20"
              fill="none"
              aria-hidden
            >
              <path
                d="M1 15 9 12 17 13 25 8 33 10 41 4 51 2"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Compact fit signal, top-right of the card. Rich when scored, spinner while matching, absent otherwise. */
function MatchChip({ match }: { match?: JobMatch }) {
  const { t } = useTranslation("career");
  if (match?.status === "ready") {
    const tier = tierOf(match.score);
    return (
      <span
        className={cn(
          "inline-flex shrink-0 items-center gap-1.5 rounded-full py-0.5 pr-2.5 pl-1 text-xs font-semibold",
          TIER_PILL[tier],
        )}
      >
        <span
          className={cn(
            "text-2xs grid size-5 place-items-center rounded-full font-mono font-bold text-white tabular-nums",
            TIER_DOT[tier],
          )}
        >
          {match.score}
        </span>
        {t(tierLabelKey[tier])}
      </span>
    );
  }
  if (match?.status === "matching") {
    return (
      <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1.5 text-xs">
        <Loader2 className="size-3.5 animate-spin" />
        {t("jobs.analyzing")}
      </span>
    );
  }
  return null;
}

function JobCard({
  job,
  company,
  match,
  canAnalyze,
  analyzing,
  onOpen,
  onOpenCompany,
  onGenerate,
}: {
  job: JobPosting;
  company: Company | null;
  match?: JobMatch;
  canAnalyze: boolean;
  analyzing: boolean;
  onOpen: () => void;
  onOpenCompany: () => void;
  onGenerate: () => void;
}) {
  const { t } = useTranslation("career");
  const pay = job.salary ? t("jobs.salary", { min: job.salary.min, max: job.salary.max }) : null;
  const size =
    company?.registration?.headcountLabel ??
    (company && company.headcount != null ? t("detail.headcount", { count: company.headcount }) : null);
  const ready = match?.status === "ready";
  const matching = match?.status === "matching";
  const met = match ? match.requirementHits.filter((r) => r.verdict === "met").length : 0;
  const total = match ? match.requirementHits.length : 0;
  const tags = parseSkillTags(job.description).slice(0, 4);
  const fresh = freshnessBadge(job.discoveredAt);
  const posted = fmtDate(job.discoveredAt);
  const updated = fmtDate(job.updatedAt);
  const location = job.district ? `${job.city}·${job.district}` : job.city;
  const facts = [
    location,
    job.experience,
    job.seniority,
    job.employmentType ? t(`employment.${job.employmentType}`) : null,
  ]
    .filter(Boolean)
    .join("  |  ");
  const companyMeta = [size, company?.industry, company?.stage].filter(Boolean).join("  |  ");
  const descSnippet = job.responsibilities[0] ?? job.description ?? "";

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className="bg-card border-border hover:border-primary/40 flex cursor-pointer flex-col gap-2.5 rounded-xl border p-4 shadow-sm transition-colors hover:shadow-md"
    >
      {/* row 1 — title + salary · posted/updated date */}
      <div className="flex items-baseline justify-between gap-4">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h3 className="text-foreground truncate text-base font-semibold">{job.title}</h3>
          {job.department ? <span className="text-muted-foreground/80 shrink-0 text-xs">{job.department}</span> : null}
          {pay ? (
            <span className="text-warning shrink-0 text-sm font-semibold tabular-nums">{pay}</span>
          ) : (
            <span className="text-muted-foreground shrink-0 text-xs">{t("jobs.negotiable")}</span>
          )}
        </div>
        {posted ? (
          <span className="text-muted-foreground/80 shrink-0 text-xs whitespace-nowrap">
            {t("jobs.postedOn", { date: posted })}
            {updated && updated !== posted ? (
              <span className="text-muted-foreground/50"> | {t("jobs.updatedOn", { date: updated })}</span>
            ) : null}
          </span>
        ) : null}
      </div>

      {/* row 2 — location · experience · seniority · type  ·  company link */}
      <div className="flex items-baseline justify-between gap-4 text-xs">
        <span className="text-muted-foreground min-w-0 truncate">{facts}</span>
        {company ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenCompany();
            }}
            className="text-primary hover:text-primary/80 max-w-[46%] shrink-0 truncate hover:underline"
          >
            {company.name}
          </button>
        ) : null}
      </div>

      {/* row 3 — freshness pill + skill tags  ·  company size · industry · stage */}
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {fresh ? (
            <span className={cn("rounded px-1.5 py-0.5 text-xs font-medium", fresh.cls)}>{t(fresh.key)}</span>
          ) : null}
          {tags.map((tag, i) => (
            <span key={i} className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 text-xs">
              {tag}
            </span>
          ))}
        </div>
        {companyMeta ? <span className="text-muted-foreground/80 shrink-0 text-xs">{companyMeta}</span> : null}
      </div>

      {/* row 4 — description / match reason  ·  fit chip or analyze CTA */}
      <div className="border-border/60 mt-0.5 flex items-center justify-between gap-4 border-t border-dashed pt-2.5">
        <span className="min-w-0 flex-1 truncate text-xs">
          {ready && match ? (
            <>
              <span className="text-muted-foreground/70 text-2xs mr-1.5 font-mono uppercase">{t("jobs.reason")}</span>
              <span className="text-foreground/80">{match.verdict}</span>
              {total > 0 ? <span className="text-muted-foreground/70"> · {t("jobs.hits", { met, total })}</span> : null}
            </>
          ) : (
            <span className="text-muted-foreground">
              <span className="text-foreground/50">{t("jobs.jdLabel")}</span>
              {descSnippet}
            </span>
          )}
        </span>
        {ready || matching ? (
          <MatchChip match={match} />
        ) : (
          <button
            type="button"
            disabled={!canAnalyze || analyzing}
            onClick={(e) => {
              e.stopPropagation();
              onGenerate();
            }}
            className="border-primary/40 text-primary hover:bg-primary/10 inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium whitespace-nowrap disabled:opacity-50"
          >
            <Sparkles className="size-3.5" />
            {canAnalyze ? t("jobs.generate") : t("detail.needResume")}
          </button>
        )}
      </div>
    </div>
  );
}
