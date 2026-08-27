"use client";

import type { ReactNode } from "react";
import { Briefcase, Target, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  Candidate,
  ExperienceEntry,
  JobPosting,
  RequirementVerdict,
  SaveJobMatchInput,
  SkillRating,
  ToolComponentProps,
} from "@aibuddy/common";

import { cn, getToolStatus } from "@/lib/utils";
import { buildVerbWithTarget } from "@/components/ai-elements/tool-compact-row";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

/**
 * The three `matching_*` tool cards — get_candidate / get_job / save_match.
 *
 * All three use `CollapsibleToolLine` (the shared borderless narrative-row shell,
 * same as read_file / memory / search): a compact line collapsed, an inspectable
 * body on click. The READ tools render what the agent fetched (résumé / JD) so the
 * user can verify accuracy; `save_match` renders what the agent WROTE (the
 * analysis — its rich payload rides `part.input`, the tool output is only a
 * status/score echo).
 */

function Sec({ children }: { children: ReactNode }) {
  return (
    <div className="text-muted-foreground text-2xs mt-3 mb-1.5 font-bold tracking-wide uppercase first:mt-0">
      {children}
    </div>
  );
}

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
                <span key={j} className="bg-muted text-muted-foreground text-2xs rounded-[4px] px-1.5 py-px">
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

// ── matching_get_candidate ──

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
        <div className="text-muted-foreground text-xs">{[c.currentCompany, c.func].filter(Boolean).join(" · ")}</div>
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
    <CollapsibleToolLine
      part={part}
      icon={<UserRound className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {body}
    </CollapsibleToolLine>
  );
};

// ── matching_get_job ──

export const MatchingJobComponent = ({ part }: ToolComponentProps<JobPosting>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const j = part.output as JobPosting | undefined;
  const inputId = (part.input as { jobId?: string } | undefined)?.jobId;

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
        </div>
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
    <CollapsibleToolLine
      part={part}
      icon={<Briefcase className="size-3.5" />}
      primary={primary}
      secondary={undefined}
      scrollBody={false}
    >
      {body}
    </CollapsibleToolLine>
  );
};

// ── matching_save_match ──

const MARK: Record<RequirementVerdict, string> = { met: "✓", partial: "~", unmet: "✕" };
const MARK_CLS: Record<RequirementVerdict, string> = {
  met: "bg-success text-white",
  partial: "bg-warning text-white",
  unmet: "bg-destructive text-white",
};

function scoreColor(score: number): string {
  if (score >= 80) return "text-success";
  if (score >= 60) return "text-warning";
  return "text-destructive";
}

interface SaveMatchOutput {
  score?: number;
  status?: string;
}

export const MatchingSaveMatchComponent = ({ part }: ToolComponentProps<SaveMatchOutput>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  // The analysis rides the INPUT (what the agent wrote); output is a status echo.
  const m = (part.input ?? {}) as Partial<SaveJobMatchInput>;
  const score = (part.output as SaveMatchOutput | undefined)?.score ?? m.score;

  const verb = t("tools.matching.saveMatch", { defaultValue: "保存匹配分析" });
  const primary = isPending && score == null ? t("tools.matching.analyzing", { defaultValue: "分析中…" }) : verb;
  const secondary = score != null ? `${m.verdict ? `${m.verdict} · ` : ""}${score}` : undefined;

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.matching.saveFailed", { defaultValue: "保存失败" })} />
    ) : m.requirementHits || m.gaps || score != null ? (
      <div className="pt-0.5">
        {score != null ? (
          <div className="flex items-baseline gap-2">
            <span className={cn("text-2xl font-bold tabular-nums", scoreColor(score))}>{score}</span>
            {m.verdict ? <span className="text-foreground text-xs font-medium">{m.verdict}</span> : null}
          </div>
        ) : null}
        {m.requirementHits && m.requirementHits.length > 0 ? (
          <>
            <Sec>{t("tools.matching.hits", { defaultValue: "要求命中" })}</Sec>
            <div className="flex flex-col gap-1">
              {m.requirementHits.map((r, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span
                    className={cn(
                      "text-2xs flex size-4 shrink-0 items-center justify-center rounded-full font-bold",
                      MARK_CLS[r.verdict],
                    )}
                  >
                    {MARK[r.verdict]}
                  </span>
                  <span className="text-foreground min-w-0 flex-1 truncate text-xs">{r.requirement}</span>
                </div>
              ))}
            </div>
          </>
        ) : null}
        {m.gaps && m.gaps.length > 0 ? (
          <>
            <Sec>{t("tools.matching.gaps", { defaultValue: "缺口" })}</Sec>
            <ul className="flex flex-col gap-1.5">
              {m.gaps.map((g, i) => (
                <li key={i} className="text-muted-foreground flex gap-2 text-xs leading-relaxed">
                  <span className="bg-destructive mt-1.5 size-1 shrink-0 rounded-full" />
                  <span>
                    <span className="text-foreground">{g.gap}</span>
                    {g.plan ? ` — ${g.plan}` : ""}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>
    ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<Target className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {body}
    </CollapsibleToolLine>
  );
};
