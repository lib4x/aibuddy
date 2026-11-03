"use client";

import { ArrowRight, Award, Check, History, MessagesSquare, Mic, Sparkles, Undo2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import type {
  InterviewPrep,
  InterviewSession,
  InterviewSessionReport,
  InterviewSessionTurn,
  ResumeSuggestion,
  ToolComponentProps,
} from "@aibuddy/common";
import type { SuggestedAction } from "@aibuddy/common/tools/suggest-actions.tool";

import { cn, getToolStatus } from "@/lib/utils";
import { ToolErrorEmpty } from "@/components/ai-elements/tool-view";
import { useChatActions } from "@/context/chat-actions-context";
import { CardButton, DimensionBars, MilestoneCard, ScoreDial, Sec } from "@/tools/components/coach-kit";
import { CollapsibleToolLine } from "@/tools/components/collapsible-tool-line";

/**
 * Career job-coach tool renders. Weight tracks the tool's COMMUNICATIVE INTENT, not a uniform tier —
 * the agent owns the narration and (via `suggest_actions`) the "what's next", so cards never
 * re-narrate the agent's prose nor host competing navigation buttons.
 *
 *   · resume_suggest  — the ONE genuinely interactive surface: before/after diffs the user picks +
 *                       applies by id (a structured action prose can't express) → rich MilestoneCard.
 *   · interview_finish — a one-time scored report → MilestoneCard, but NO action footer (its tool
 *                        contract already emits `suggest_actions` next; a button would duplicate it).
 *   · interview_prep   — reference material the agent talks through → Mode-B collapsible line.
 *   · interview_advance — per-turn assessment → Mode-B collapsible (only when answered).
 *   · recovery / receipts (coach_get_state / resume_apply / resume_revert / interview_start /
 *                          interview_get_state) — thin Mode-C lines.
 */

// ── Small bullet list used across cards ──

function BulletList({ items, tone }: { items: string[]; tone: "g" | "w" | "p" }) {
  const dot = tone === "g" ? "bg-success" : tone === "w" ? "bg-warning" : "bg-primary";
  return (
    <ul className="flex flex-col gap-1.5">
      {items.map((s, i) => (
        <li key={i} className="text-foreground/90 flex gap-2 text-xs leading-relaxed">
          <span className={cn("mt-1.5 size-1 shrink-0 rounded-full", dot)} />
          {s}
        </li>
      ))}
    </ul>
  );
}

// ── coach_get_state (Mode C — thin receipt) ──

export const CoachGetStateComponent = ({ part }: ToolComponentProps<{ coachPhase?: string; score?: number }>) => {
  const { t } = useTranslation("common");
  const out = part.output as { coachPhase?: string; score?: number } | undefined;
  return (
    <CollapsibleToolLine
      part={part}
      icon={<History className="size-3.5" />}
      primary={t("tools.coach.restore", { defaultValue: "恢复教练进度" })}
      secondary={[out?.coachPhase, out?.score != null ? `${out.score}` : null].filter(Boolean).join(" · ") || undefined}
      scrollBody={false}
    >
      {null}
    </CollapsibleToolLine>
  );
};

// ── resume_suggest (Mode A — the interactive picking surface) ──

interface ResumeSuggestOutput {
  suggestions?: ResumeSuggestion[];
  projectedScore?: number;
}

function KindChip({ kind }: { kind: ResumeSuggestion["kind"] }) {
  const { t } = useTranslation("common");
  return (
    <span
      className={cn(
        "text-2xs shrink-0 rounded-full px-2 py-0.5 font-bold",
        kind === "express" ? "bg-primary/10 text-primary" : "bg-warning/15 text-warning",
      )}
    >
      {kind === "express"
        ? t("tools.coach.express", { defaultValue: "表述优化" })
        : t("tools.coach.gap", { defaultValue: "能力补齐" })}
    </span>
  );
}

export const ResumeSuggestComponent = ({ part }: ToolComponentProps<ResumeSuggestOutput>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const chat = useChatActions();
  const out = part.output as ResumeSuggestOutput | undefined;
  const suggestions = out?.suggestions ?? [];
  const express = suggestions.filter((s) => s.kind === "express" && Boolean(s.before));
  const gapCount = suggestions.filter((s) => s.kind === "gap").length;
  const featured = express[0];
  const rest = suggestions.filter((s) => s.id !== featured?.id);

  const title = t("tools.coach.resumeSuggest", { defaultValue: "简历优化建议" });
  const icon = <Sparkles className="size-4" />;

  const applyOne = (s: ResumeSuggestion) =>
    chat?.sendMessage(
      t("tools.coach.applyMessage", {
        after: s.after,
        defaultValue: `应用这条简历优化建议并重新评估匹配度:「${s.after}」`,
      }),
    );
  const applyAll = () =>
    chat?.sendMessage(
      t("tools.coach.applyAllMessage", { defaultValue: "应用全部「表述优化」建议,然后重新评估匹配度" }),
    );

  if (part.state === "output-error") {
    return (
      <MilestoneCard icon={icon} title={title}>
        <ToolErrorEmpty part={part} title={t("tools.coach.failed", { defaultValue: "生成失败" })} />
      </MilestoneCard>
    );
  }
  if (isPending && suggestions.length === 0) {
    return (
      <MilestoneCard
        icon={icon}
        title={title}
        subtitle={t("tools.coach.suggesting", { defaultValue: "生成优化建议…" })}
      />
    );
  }

  return (
    <MilestoneCard
      icon={icon}
      title={title}
      subtitle={t("tools.coach.suggestSummary", {
        express: express.length,
        gap: gapCount,
        defaultValue: `${express.length} 条可应用 · ${gapCount} 条能力补齐`,
      })}
      dial={out?.projectedScore != null ? <ScoreDial kind="score" score={out.projectedScore} /> : undefined}
      footer={
        express.length >= 2 ? (
          <CardButton disabled={!chat} onClick={applyAll}>
            {t("tools.coach.applyAll", { count: express.length, defaultValue: `全部应用（${express.length}）` })}
          </CardButton>
        ) : undefined
      }
    >
      {featured ? (
        <>
          <Sec>{t("tools.coach.expressApplyable", { defaultValue: "表述优化 · 可写回全局简历" })}</Sec>
          <div className="border-border/70 rounded-lg border p-2.5">
            <div className="mb-1.5 flex items-center gap-2">
              <KindChip kind="express" />
              <span className="text-muted-foreground text-2xs min-w-0 flex-1 truncate">{featured.target}</span>
              {featured.projectedLift != null ? (
                <span className="text-success text-2xs font-mono font-bold tabular-nums">
                  +{featured.projectedLift}
                </span>
              ) : null}
            </div>
            {featured.before ? (
              <div className="text-muted-foreground/70 text-xs line-through">{featured.before}</div>
            ) : null}
            <div className="text-foreground mt-1 text-xs leading-relaxed">{featured.after}</div>
            <div className="mt-2 flex items-center gap-2">
              <span className="text-muted-foreground/60 text-2xs min-w-0 flex-1 truncate">
                {t("tools.coach.applyScope", { defaultValue: "更新全局简历并重评" })}
              </span>
              <CardButton disabled={!chat} onClick={() => applyOne(featured)}>
                {t("tools.coach.apply", { defaultValue: "应用" })}
              </CardButton>
            </div>
          </div>
        </>
      ) : null}
      {rest.length > 0 ? (
        <div className={cn(featured && "mt-2")}>
          {rest.map((s) => {
            const canApply = s.kind === "express" && Boolean(s.before);
            return (
              <div
                key={s.id}
                className="border-border/50 flex items-center gap-2 border-t py-2 first:border-t-0 first:pt-0"
              >
                <KindChip kind={s.kind} />
                <span className="text-foreground min-w-0 flex-1 truncate text-xs">{s.after}</span>
                {s.projectedLift != null ? (
                  <span className="text-success text-2xs shrink-0 font-mono font-bold tabular-nums">
                    +{s.projectedLift}
                  </span>
                ) : null}
                {canApply ? (
                  <button
                    type="button"
                    disabled={!chat}
                    onClick={() => applyOne(s)}
                    className="text-primary hover:text-primary/80 shrink-0 cursor-pointer text-xs font-semibold disabled:opacity-50"
                  >
                    {t("tools.coach.apply", { defaultValue: "应用" })}
                  </button>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </MilestoneCard>
  );
};

// ── resume_apply / resume_revert (Mode C — receipts) ──

export const ResumeApplyComponent = ({ part }: ToolComponentProps<Array<{ location?: string }>>) => {
  const { t } = useTranslation("common");
  const out = part.output as Array<{ location?: string }> | undefined;
  const count = out?.length ?? 0;
  const secondary =
    count > 1
      ? t("tools.coach.appliedCount", { count, defaultValue: `${count} 处` })
      : (out?.[0]?.location ?? undefined);
  return (
    <CollapsibleToolLine
      part={part}
      icon={<Check className="size-3.5" />}
      primary={t("tools.coach.resumeApplied", { defaultValue: "已应用简历优化" })}
      secondary={secondary}
      scrollBody={false}
    >
      {null}
    </CollapsibleToolLine>
  );
};

export const ResumeRevertComponent = ({ part }: ToolComponentProps<{ location?: string }>) => {
  const { t } = useTranslation("common");
  const out = part.output as { location?: string } | undefined;
  return (
    <CollapsibleToolLine
      part={part}
      icon={<Undo2 className="size-3.5" />}
      primary={t("tools.coach.resumeReverted", { defaultValue: "已撤销简历优化" })}
      secondary={out?.location}
      scrollBody={false}
    >
      {null}
    </CollapsibleToolLine>
  );
};

// ── interview_prep (Mode B — reference material, collapsible) ──

function QuestionRow({ q, seed }: { q: InterviewPrep["likelyQuestions"][number]; seed?: boolean }) {
  return (
    <div className="border-border/50 border-t py-2 first:border-t-0 first:pt-0">
      <div className="text-foreground text-xs font-medium">{q.question}</div>
      <div className="text-muted-foreground text-2xs mt-1">{q.angle}</div>
      {seed ? <div className="bg-muted text-2xs mt-1.5 rounded-md p-2 leading-relaxed">{q.answerSeed}</div> : null}
    </div>
  );
}

export const InterviewPrepComponent = ({ part }: ToolComponentProps<InterviewPrep>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const out = part.output as InterviewPrep | undefined;
  const questions = out?.likelyQuestions ?? [];
  const angles = out?.companyAngles ?? [];

  const primary =
    isPending && questions.length === 0
      ? t("tools.coach.preparing", { defaultValue: "准备面试题…" })
      : t("tools.coach.interviewPrep", { defaultValue: "面试准备" });
  const secondary =
    questions.length > 0
      ? t("tools.coach.prepCount", {
          q: questions.length,
          a: angles.length,
          defaultValue: `${questions.length} 题 · ${angles.length} 角度`,
        })
      : undefined;

  const body =
    part.state === "output-error" ? (
      <ToolErrorEmpty part={part} title={t("tools.coach.failed", { defaultValue: "生成失败" })} />
    ) : questions.length > 0 || angles.length > 0 ? (
      <div className="pt-0.5">
        {questions.length > 0 ? (
          <div>
            {questions.map((q, i) => (
              <QuestionRow key={i} q={q} seed />
            ))}
          </div>
        ) : null}
        {angles.length > 0 ? (
          <>
            <Sec>{t("tools.coach.angles", { defaultValue: "公司专属角度" })}</Sec>
            <div className="flex flex-wrap gap-1.5">
              {angles.map((a, i) => (
                <span key={i} className="bg-primary/10 text-primary rounded-full px-2.5 py-0.5 text-xs">
                  {a}
                </span>
              ))}
            </div>
          </>
        ) : null}
      </div>
    ) : undefined;

  return (
    <CollapsibleToolLine
      part={part}
      icon={<MessagesSquare className="size-3.5" />}
      primary={primary}
      secondary={secondary}
    >
      {body}
    </CollapsibleToolLine>
  );
};

// ── interview_start / interview_get_state (Mode C — receipts) ──

export const InterviewStartComponent = ({ part }: ToolComponentProps<InterviewSession>) => {
  const { t } = useTranslation("common");
  const session = part.output as InterviewSession | undefined;
  return (
    <CollapsibleToolLine
      part={part}
      icon={<Mic className="size-3.5" />}
      primary={t("tools.coach.mockStart", { defaultValue: "开始模拟面试" })}
      secondary={session ? `${session.roundType} · ${session.targetQuestionCount}` : undefined}
      scrollBody={false}
    >
      {null}
    </CollapsibleToolLine>
  );
};

export const InterviewGetStateComponent = ({ part }: ToolComponentProps<{ session?: InterviewSession | null }>) => {
  const { t } = useTranslation("common");
  const session = (part.output as { session?: InterviewSession | null } | undefined)?.session;
  return (
    <CollapsibleToolLine
      part={part}
      icon={<History className="size-3.5" />}
      primary={t("tools.coach.restoreInterview", { defaultValue: "恢复模拟面试" })}
      secondary={session ? `${session.turns.length}/${session.targetQuestionCount}` : undefined}
      scrollBody={false}
    >
      {null}
    </CollapsibleToolLine>
  );
};

// ── interview_advance (Mode B — per-turn assessment) ──

export const InterviewAdvanceComponent = ({ part }: ToolComponentProps<InterviewSession>) => {
  const { t } = useTranslation("common");
  const session = part.output as InterviewSession | undefined;
  const lastTurn: InterviewSessionTurn | undefined = session?.turns[session.turns.length - 1];
  const answered = lastTurn?.outcome === "answered";
  const assessment = lastTurn?.assessment;

  const turnNo = session?.turns.length;
  const primary = t("tools.coach.recordTurn", {
    n: turnNo,
    defaultValue: turnNo != null ? `记录第 ${turnNo} 题` : "记录本题表现",
  });
  const secondary =
    answered && assessment
      ? t("tools.coach.turnScore", { score: assessment.score, defaultValue: `${assessment.score} 分` })
      : session
        ? `${session.turns.length}/${session.targetQuestionCount}`
        : undefined;

  // Only an ANSWERED turn carries a real assessment worth expanding; skipped/no_answer → thin receipt.
  const body =
    answered && assessment ? (
      <div className="pt-0.5">
        <div className="flex items-baseline gap-2">
          <span className="text-success font-mono text-xl font-bold tabular-nums">{assessment.score}</span>
          <span className="text-muted-foreground text-xs">{lastTurn?.question.category}</span>
        </div>
        {assessment.strengths.length > 0 ? (
          <>
            <Sec>{t("tools.coach.strengths", { defaultValue: "表现亮点" })}</Sec>
            <BulletList items={assessment.strengths} tone="g" />
          </>
        ) : null}
        {assessment.improvements.length > 0 ? (
          <>
            <Sec>{t("tools.coach.improvements", { defaultValue: "可改进" })}</Sec>
            <BulletList items={assessment.improvements} tone="w" />
          </>
        ) : null}
        {assessment.evidence.length > 0 ? (
          <>
            <Sec>{t("tools.coach.evidence", { defaultValue: "证据" })}</Sec>
            <ul className="flex flex-col gap-1.5">
              {assessment.evidence.map((e, i) => (
                <li key={i} className="border-border text-muted-foreground text-2xs border-l-2 pl-2 leading-relaxed">
                  {e}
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
      icon={<MessagesSquare className="size-3.5" />}
      primary={primary}
      secondary={secondary}
      scrollBody={false}
    >
      {body}
    </CollapsibleToolLine>
  );
};

// ── interview_finish (Mode A — the delivered report; no action footer) ──

export const InterviewFinishComponent = ({ part }: ToolComponentProps<InterviewSessionReport>) => {
  const { t } = useTranslation("common");
  const { isPending } = getToolStatus(part);
  const r = part.output as InterviewSessionReport | undefined;

  const title = t("tools.coach.mockReport", { defaultValue: "面试复盘" });
  const icon = <Award className="size-4" />;

  if (part.state === "output-error") {
    return (
      <MilestoneCard icon={icon} tone="green" title={title}>
        <ToolErrorEmpty part={part} title={t("tools.coach.failed", { defaultValue: "生成失败" })} />
      </MilestoneCard>
    );
  }
  if (isPending && !r) {
    return (
      <MilestoneCard
        icon={icon}
        tone="green"
        title={title}
        subtitle={t("tools.coach.reviewing", { defaultValue: "生成复盘…" })}
      />
    );
  }
  if (!r) return null;

  const more = (
    <div>
      {r.strengths.length > 0 ? (
        <>
          <Sec>{t("tools.coach.strengths", { defaultValue: "表现亮点" })}</Sec>
          <BulletList items={r.strengths} tone="g" />
        </>
      ) : null}
      {r.risks.length > 0 ? (
        <>
          <Sec>{t("tools.coach.risks", { defaultValue: "风险" })}</Sec>
          <BulletList items={r.risks} tone="w" />
        </>
      ) : null}
      {r.nextDrills.length > 0 ? (
        <>
          <Sec>{t("tools.coach.nextDrills", { defaultValue: "下一步训练" })}</Sec>
          <BulletList items={r.nextDrills} tone="p" />
        </>
      ) : null}
      {r.questionReviews.length > 0 ? (
        <>
          <Sec>{t("tools.coach.questionReviews", { defaultValue: "逐题点评" })}</Sec>
          <div className="flex flex-col gap-2">
            {r.questionReviews.map((qr, i) => (
              <div key={i} className="border-border/60 rounded-lg border p-2.5">
                <div className="flex items-baseline gap-2">
                  <span className="text-foreground min-w-0 flex-1 text-xs font-medium">{qr.question}</span>
                  <span className="text-muted-foreground text-2xs shrink-0 font-mono tabular-nums">{qr.score}</span>
                </div>
                <div className="text-muted-foreground text-2xs mt-1">{qr.verdict}</div>
                {qr.betterApproach ? (
                  <div className="text-foreground/80 bg-muted text-2xs mt-1.5 rounded-md p-2 leading-relaxed">
                    {qr.betterApproach}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );

  return (
    <MilestoneCard
      icon={icon}
      tone="green"
      title={title}
      subtitle={r.summary}
      dial={<ScoreDial kind="grade" grade={r.grade} score={r.overallScore} />}
      more={more}
      moreLabel={t("tools.coach.expandReview", { defaultValue: "展开逐题点评与亮点/风险" })}
    >
      {r.dimensions.length > 0 ? (
        <>
          <Sec>
            {t("tools.coach.dimensions", { defaultValue: "分维度" })} · {r.questionCount}
          </Sec>
          <DimensionBars dims={r.dimensions} />
        </>
      ) : null}
      {r.improvements.length > 0 ? (
        <>
          <Sec>{t("tools.coach.improvementsTop", { defaultValue: "最该改进" })}</Sec>
          <BulletList items={r.improvements.slice(0, 2)} tone="w" />
        </>
      ) : null}
    </MilestoneCard>
  );
};

// ── suggest_actions (tappable chips → send a new user message) ──

interface SuggestActionsInput {
  title?: string;
  description?: string;
  actions?: SuggestedAction[];
}

export const SuggestActionsComponent = ({ part }: ToolComponentProps) => {
  const { t } = useTranslation("common");
  const input = part.input as SuggestActionsInput | undefined;
  const actions = input?.actions ?? [];
  const chat = useChatActions();
  if (actions.length === 0) return null;

  const title = input?.title ?? t("tools.coach.nextActions", { defaultValue: "接下来" });

  return (
    <section className="mt-2 flex flex-col">
      <div className="text-muted-foreground/70 mb-1 text-xs font-medium">{title}</div>
      {actions.map((a) => {
        const disabled = a.disabled || !chat;
        return (
          <button
            key={a.id}
            type="button"
            disabled={disabled}
            title={a.reason}
            onClick={() => chat?.sendMessage(a.message)}
            className={cn(
              "group focus-visible:ring-ring flex w-full cursor-pointer items-center gap-2 rounded-md py-1.5 text-left text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none disabled:cursor-not-allowed",
              disabled
                ? "text-muted-foreground/50"
                : a.primary
                  ? "text-foreground font-medium"
                  : "text-muted-foreground hover:text-foreground",
            )}
          >
            <ArrowRight
              className={cn(
                "size-3.5 shrink-0 transition-transform",
                disabled
                  ? "invisible"
                  : "text-muted-foreground/40 group-hover:translate-x-0.5 group-hover:text-current",
              )}
            />
            <span>{a.label}</span>
            {disabled && a.reason ? (
              <span className="text-muted-foreground/50 ml-auto pl-3 text-xs">{a.reason}</span>
            ) : null}
          </button>
        );
      })}
    </section>
  );
};
