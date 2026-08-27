import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { JobPosting } from "@aibuddy/common";

import { parseSkillTags } from "@/lib/skill-tags";

/**
 * Shared job-description body — identical across career + workbench: JD title, the
 * description as skill chips (separator-delimited list) or prose, then the
 * responsibilities and requirements sections. `footer` lets a surface append its
 * own block inside the same card (e.g. workbench's 信号溯源). `job` namespace.
 */
export function JobDescription({ job, footer }: { job: JobPosting; footer?: ReactNode }) {
  const { t } = useTranslation("job");
  const tags = parseSkillTags(job.description);
  return (
    <article className="bg-card border-border rounded-2xl border p-7 shadow-sm">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <span className="bg-primary h-4 w-1 rounded-full" aria-hidden />
        {t("jdTitle")}
      </h2>
      {tags.length > 0 ? (
        <div className="mt-4 flex flex-wrap gap-1.5">
          {tags.map((tag, i) => (
            <span key={i} className="bg-primary/10 text-primary rounded px-2 py-0.5 text-xs font-medium">
              {tag}
            </span>
          ))}
        </div>
      ) : job.description ? (
        <p className="text-foreground/90 mt-4 text-sm leading-[1.8] text-pretty">{job.description}</p>
      ) : null}
      {job.responsibilities.length > 0 ? (
        <Section title={t("responsibilities")}>
          <Bullets items={job.responsibilities} />
        </Section>
      ) : null}
      {job.requirements.length > 0 ? (
        <Section title={t("requirements")}>
          <Bullets items={job.requirements} />
        </Section>
      ) : null}
      {footer}
    </article>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-border/60 mt-6 border-t pt-6">
      <h3 className="mb-3 flex items-center gap-2 text-base font-semibold">
        <span className="bg-primary h-3.5 w-1 rounded-full" aria-hidden />
        {title}
      </h3>
      {children}
    </div>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((r, i) => (
        <li key={i} className="text-foreground/90 flex gap-2.5 text-sm leading-relaxed">
          <span className="bg-muted-foreground mt-2 size-1 shrink-0 rounded-full" />
          {r}
        </li>
      ))}
    </ul>
  );
}
