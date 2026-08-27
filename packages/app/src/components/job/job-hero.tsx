import type { ReactNode } from "react";
import { Briefcase, ChevronRight, Clock, Layers, MapPin, TrendingUp, Users } from "lucide-react";
import { useTranslation } from "react-i18next";

import type { Company, JobPosting } from "@aibuddy/common";

/**
 * Shared job-detail hero — the SAME across career (求职) and workbench (BD): a light
 * card with a primary left rail, title + emphasized salary, the owning company's
 * one-line context (logo + name + 融资/行业/规模/地点 + link to the 360), and the
 * facts/benefits rows. Only the right-hand `actions` differ per surface (career: an
 * analyze CTA + match badge; workbench: claim / nothing). Labels come from the
 * shared `job` i18n namespace.
 */
export function JobHero({
  job,
  company,
  onOpenCompany,
  actions,
}: {
  job: JobPosting;
  company: Company | null;
  onOpenCompany: () => void;
  actions?: ReactNode;
}) {
  const { t } = useTranslation("job");
  const pay = job.salary ? t("salary", { min: job.salary.min, max: job.salary.max }) : null;
  const size =
    company?.registration?.headcountLabel ??
    (company && company.headcount != null ? t("headcount", { count: company.headcount }) : null);
  const location = company ? [company.city, company.district].filter(Boolean).join(" · ") : "";
  const companyMeta = [company?.stage, company?.industry, size, location].filter(Boolean) as string[];

  return (
    <div className="bg-card border-border relative overflow-hidden rounded-2xl border p-6 shadow-sm">
      <span className="bg-primary absolute inset-y-0 left-0 w-1" aria-hidden />
      <div className="pl-3">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
          <div className="min-w-0 flex-1">
            {/* job leads — title + salary is the headline */}
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <h1 className="text-foreground text-2xl leading-tight font-bold tracking-tight text-balance">
                {job.title}
              </h1>
              {pay ? <span className="text-warning text-lg font-bold tabular-nums">{pay}</span> : null}
            </div>

            {/* company context beneath the job */}
            {company ? (
              <div className="mt-2 flex items-center gap-2">
                <div className="bg-primary/10 text-primary grid size-6 shrink-0 place-items-center rounded-sm text-xs font-semibold">
                  {company.name.trim().charAt(0)}
                </div>
                <div className="text-muted-foreground flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                  <span className="text-foreground/90 font-medium">{company.name}</span>
                  {companyMeta.map((m, i) => (
                    <span key={i} className="flex items-center gap-2">
                      <span className="text-border">·</span>
                      <span>{m}</span>
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={onOpenCompany}
                  className="text-primary hover:text-primary/80 inline-flex shrink-0 items-center gap-0.5 text-xs font-medium"
                >
                  {t("viewCompany")}
                  <ChevronRight className="size-3.5" />
                </button>
              </div>
            ) : null}

            <div className="mt-3.5 flex flex-wrap gap-2">
              <Fact icon={MapPin}>{job.district ? `${job.city}·${job.district}` : job.city}</Fact>
              {job.experience ? <Fact icon={Clock}>{job.experience}</Fact> : null}
              {job.seniority ? <Fact icon={TrendingUp}>{job.seniority}</Fact> : null}
              {job.employmentType ? <Fact icon={Briefcase}>{t(`employment.${job.employmentType}`)}</Fact> : null}
              {job.department ? <Fact icon={Layers}>{job.department}</Fact> : null}
              {job.openings > 0 ? <Fact icon={Users}>{t("openings", { count: job.openings })}</Fact> : null}
            </div>

            {job.benefits.length > 0 ? (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {job.benefits.map((b, i) => (
                  <span key={i} className="border-border text-muted-foreground rounded-md border px-2 py-0.5 text-xs">
                    {b}
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          {actions ? <div className="flex shrink-0 flex-col items-end gap-2">{actions}</div> : null}
        </div>
      </div>
    </div>
  );
}

/** A labelled fact chip (icon + value). Exported so pages can reuse it in the same visual language. */
export function Fact({ icon: Icon, children }: { icon: typeof MapPin; children: ReactNode }) {
  return (
    <span className="text-foreground/80 bg-muted/70 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs">
      <Icon className="text-muted-foreground size-3.5" />
      {children}
    </span>
  );
}
