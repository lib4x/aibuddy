"use client";

import { Briefcase, Building2, Target, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  Candidate,
  Company,
  ExperienceEntry,
  JobPosting,
  MatchGap,
  RequirementHit,
  SaveJobMatchInput,
  SkillRating,
  ToolComponentProps,
} from "@aibuddy/common";

import { getToolStatus } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { DimensionBars, Sec, VerdictBar, VerdictRow } from "@/tools/components/coach-kit";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

/**
 * The three `matching_*` tool renders — all Mode-B process/verification lines.
 *
 * These are the agent WORKING, not artifacts the user reads: get_candidate / get_job show what the
 * agent read (résumé / JD + company); save_match is the agent PERSISTING its analysis — the agent
 * narrates the verdict in prose and the full match lives on the job-detail page, so here it is a thin
 * collapsed line whose body lets the user glance at the structured breakdown on demand. No action
 * buttons: "what's next" is the agent's prose + `suggest_actions`, never a competing card footer.
 */

function SkillBars({ skills }: { skills: SkillRating[] }) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-2">
      {skills.map((s, i) => (
        <div key={i}>
          <div className="flex items-baseline gap-1.5">
            <span className="text-foreground flex-1 truncate text-xs">{s.name}</span>
            <span className="text-muted-foreground text-2xs tabular-nums">{s.level}</span>
          </div>
          <span className="bg-muted mt-1 block h-1 overflow-hidden rounded-full">
            <span
              className="bg-primary block h-full rounded-full"
              style={{ width: `${Math.max(0, Math.min(100, s.level))}%` }}
            />
          </span>
        </div>
      ))}
    </div>
  );
}

function ExperienceList({ items }: { items: ExperienceEntry[] }) {
  return (
    <div className="flex flex-col gap-2.5">
      {items.map((e, i) => (
        <div key={i}>
          <div className="flex items-baseline gap-2">
            <span className="text-foreground text-xs font-medium">{e.company}</span>
            <span className="text-muted-foreground/70 text-2xs ml-auto shrink-0 tabular-nums">{e.period}</span>
          </div>
          <div className="text-muted-foreground text-xs">{e.title}</div>
          {e.stack && e.stack.length > 0 ? (
            <div className="mt-1 flex flex-wrap gap-1">
              {e.stack.slice(0, 6).map((s, j) => (
                <span key={j} className="bg-muted text-muted-foreground text-2xs rounded-sm px-1.5 py-px">
                  {s}
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ))}
    </div>
  );
}

// ── matching_get_candidate (Mode B — collapsible verification) ──

export const MatchingCandidateComponent = ({ part }: ToolComponentProps<Candidate>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const c = part.output as Candidate | undefined;
  const inputId = (part.input as { candidateId?: string } | undefined)?.candidateId;

  const verb = t("tools.matching.readCandidate", { defaultValue: "读取候选人" });
  const primary =
    isPending && !c
      ? t("tools.matching.reading", { defaultValue: "读取中…" })
      : buildVerbWithTarget(verb, c?.name ?? inputId);
  const secondary = c ? t("tools.matching.years", { count: c.years, defaultValue: `${c.years} 年` }) : undefined;

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.matching.readFailed", { defaultValue: "读取失败" })} />
    ) : c ? (
      <div className="pt-0.5 text-sm">
        <div className="text-foreground text-xs font-medium">{c.headline}</div>
        <div className="text-muted-foreground text-xs">
          {[c.currentCompany, c.func, c.city].filter(Boolean).join(" · ")}
        </div>
        {c.skills.length > 0 ? (
          <>
            <Sec>{t("tools.matching.skills", { defaultValue: "技能" })}</Sec>
            <SkillBars skills={c.skills.slice(0, 6)} />
          </>
        ) : null}
        {c.experience.length > 0 ? (
          <>
            <Sec>{t("tools.matching.experience", { defaultValue: "经历" })}</Sec>
            <ExperienceList items={c.experience.slice(0, 4)} />
          </>
        ) : null}
      </div>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<UserRound className="size-3.5" />} primary={primary} secondary={secondary}>
      {body}
    </CollapsibleToolLine>
  );
};

// ── matching_get_job (Mode B — collapsible; carries owning company) ──

type JobWithCompany = JobPosting & { company?: Company | null };

export const MatchingJobComponent = ({ part }: ToolComponentProps<JobWithCompany>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const j = part.output as JobWithCompany | undefined;
  const inputId = (part.input as { jobId?: string } | undefined)?.jobId;
  const company = j?.company ?? undefined;

  const verb = t("tools.matching.readJob", { defaultValue: "读取职位" });
  const primary =
    isPending && !j
      ? t("tools.matching.reading", { defaultValue: "读取中…" })
      : buildVerbWithTarget(verb, j?.title ?? inputId);
  const pay = j?.salary ? t("tools.matching.salary", { min: j.salary.min, max: j.salary.max }) : undefined;

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.matching.readFailed", { defaultValue: "读取失败" })} />
    ) : j ? (
      <div className="pt-0.5">
        <div className="flex flex-wrap gap-1.5">
          {pay ? (
            <span className="text-primary bg-primary/10 rounded-full px-2 py-0.5 text-xs font-semibold">{pay}</span>
          ) : null}
          {(j.district ? `${j.city}·${j.district}` : j.city) ? (
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">
              {j.district ? `${j.city}·${j.district}` : j.city}
            </span>
          ) : null}
          {j.department ? (
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">{j.department}</span>
          ) : null}
          {j.experience ? (
            <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-xs">{j.experience}</span>
          ) : null}
        </div>
        {company ? (
          <div className="text-muted-foreground mt-2 flex items-center gap-1.5 text-xs">
            <Building2 className="size-3.5 shrink-0" />
            <span className="text-foreground font-medium">{company.name}</span>
            <span className="text-muted-foreground/60">·</span>
            {[company.industry, company.stage].filter(Boolean).join(" · ")}
          </div>
        ) : null}
        {j.requirements.length > 0 ? (
          <>
            <Sec>{t("tools.matching.requirements", { defaultValue: "任职要求" })}</Sec>
            <ul className="flex flex-col gap-1.5">
              {j.requirements.map((r, i) => (
                <li key={i} className="text-muted-foreground flex gap-2 text-xs leading-relaxed">
                  <span className="bg-muted-foreground mt-1.5 size-1 shrink-0 rounded-full" />
                  {r}
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<Briefcase className="size-3.5" />} primary={primary} secondary={undefined}>
      {body}
    </CollapsibleToolLine>
  );
};

// ── matching_save_match (Mode B — thin line; agent narrates, job page holds the full view) ──

interface SaveMatchOutput {
  score?: number;
}

function countVerdicts(hits: RequirementHit[] | undefined) {
  let met = 0,
    partial = 0,
    unmet = 0;
  for (const h of hits ?? []) {
    if (h.verdict === "met") met += 1;
    else if (h.verdict === "partial") partial += 1;
    else unmet += 1;
  }
  return { met, partial, unmet, total: met + partial + unmet };
}

function GapItem({ gap }: { gap: MatchGap }) {
  return (
    <li className="text-muted-foreground flex gap-2 text-xs leading-relaxed">
      <span className="bg-destructive mt-1.5 size-1 shrink-0 rounded-full" />
      <span>
        <span className="text-foreground">{gap.gap}</span>
        {gap.plan ? ` — ${gap.plan}` : ""}
      </span>
    </li>
  );
}

export const MatchingSaveMatchComponent = ({ part }: ToolComponentProps<SaveMatchOutput>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  // The analysis rides the INPUT (what the agent wrote); output is a status/score echo.
  const m = (part.input ?? {}) as Partial<SaveJobMatchInput>;
  const score = (part.output as SaveMatchOutput | undefined)?.score ?? m.score;
  const hits = m.requirementHits;
  const v = countVerdicts(hits);

  const primary =
    isPending && score == null && v.total === 0
      ? t("tools.matching.analyzing", { defaultValue: "分析中…" })
      : t("tools.matching.matchTitle", { defaultValue: "匹配分析" });
  const secondary = score != null ? [m.verdict, `${score}`].filter(Boolean).join(" · ") : undefined;

  const hasBody = v.total > 0 || (m.dimensions?.length ?? 0) > 0 || (m.gaps?.length ?? 0) > 0;
  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.matching.saveFailed", { defaultValue: "保存失败" })} />
    ) : hasBody ? (
      <div className="pt-0.5">
        {v.total > 0 ? (
          <>
            <Sec>
              {t("tools.matching.hits", { defaultValue: "要求命中" })} · {v.total}
            </Sec>
            <VerdictBar met={v.met} partial={v.partial} unmet={v.unmet} />
          </>
        ) : null}
        {m.dimensions && m.dimensions.length > 0 ? (
          <>
            <Sec>{t("tools.matching.dimensions", { defaultValue: "分维度" })}</Sec>
            <DimensionBars dims={m.dimensions} />
          </>
        ) : null}
        {hits && hits.length > 0 ? (
          <>
            <Sec>{t("tools.matching.allHits", { defaultValue: "全部命中" })}</Sec>
            <div className="flex flex-col gap-2">
              {hits.map((h, i) => (
                <VerdictRow
                  key={i}
                  requirement={h.requirement}
                  verdict={h.verdict}
                  evidence={h.evidence}
                  evidenceSource={h.evidenceSource}
                />
              ))}
            </div>
          </>
        ) : null}
        {m.gaps && m.gaps.length > 0 ? (
          <>
            <Sec>{t("tools.matching.gaps", { defaultValue: "缺口" })}</Sec>
            <ul className="flex flex-col gap-1.5">
              {m.gaps.map((g, i) => (
                <GapItem key={i} gap={g} />
              ))}
            </ul>
          </>
        ) : null}
      </div>
    ) : undefined;

  return (
    <CollapsibleToolLine part={part} icon={<Target className="size-3.5" />} primary={primary} secondary={secondary}>
      {body}
    </CollapsibleToolLine>
  );
};
