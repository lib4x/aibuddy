/**
 * Career job-coach tool group — recovery + phase actions from 1 config (`career_coach`):
 * structured-card surface for the resume / interview / mock phases of the job_coach task:
 *
 *   coach_get_state — recover persisted phase + artifacts after compaction / reopen.
 *   resume_suggest  — present resume-optimization suggestions (→ 简历优化卡).
 *   resume_apply    — safely apply one stored express suggestion by id.
 *   interview_prep  — present tailored questions + company angles (→ 面试准备卡).
 *   interview_start     — start a durable interview-practice session.
 *   interview_get_state — recover progress after reopen / compaction.
 *   interview_advance   — record one answer and persist the next question.
 *   interview_finish    — complete the session with an evidence-backed report.
 *
 * These are ROLE-NEUTRAL actions: the how-to per phase lives in the phase skills
 * (`job-coaching-playbook` references + the separate `mock-interview`), not here (prompt-split).
 * Match analysis reuses the `matching` group (`matching_save_match`); resume write-back is `resume_apply`.
 *
 * Scoped to one (candidate, job) via the run's scenario bindings — the get/save tools default
 * their ids from it (the model needn't carry raw ids). Backed by the injected `matchingService`
 * (a `MatchingAccess`); absent → createTools returns {} and the group is dropped.
 */

import type { ToolSet } from "ai";
import { z } from "zod";

import {
  advanceInterviewSessionSchema,
  applyResumeSuggestionSchema,
  applyResumeSuggestionsSchema,
  finishInterviewSessionSchema,
  saveInterviewPrepSchema,
  startInterviewSessionSchema,
  suggestResumeEditsSchema,
} from "@aibuddy/common";
import {
  TOOL_NAME_COACH_GET_STATE,
  TOOL_NAME_INTERVIEW_ADVANCE,
  TOOL_NAME_INTERVIEW_FINISH,
  TOOL_NAME_INTERVIEW_GET_STATE,
  TOOL_NAME_INTERVIEW_PREP,
  TOOL_NAME_INTERVIEW_START,
  TOOL_NAME_RESUME_APPLY,
  TOOL_NAME_RESUME_REVERT,
  TOOL_NAME_RESUME_SUGGEST,
} from "@aibuddy/common/ai/constants";
import { AppError } from "@aibuddy/errors";
import type { GroupToolConfig, MatchingAccess, ToolContext } from "@aibuddy/tool";
import { defineTool, modelInputSchema } from "@aibuddy/tool";

const scopedCandidateId = z
  .string()
  .min(1)
  .optional()
  .describe("Candidate id. Optional in a scoped coach run — omit to use the run's candidate.");
const scopedJobId = z
  .string()
  .min(1)
  .optional()
  .describe("Job id. Optional in a scoped coach run — omit to use the run's job.");

function resolveScoped(supplied: string | undefined, fromScope: string | undefined, label: string): string {
  const id = supplied ?? fromScope;
  if (!id) throw AppError.validation(`${label} is required — none supplied and this run has no ${label} scope`);
  return id;
}

const RESUME_SUGGEST_DESCRIPTION = `Present resume-optimization suggestions derived from the match analysis.

Provide \`suggestions\`: each is either an \`express\` edit (rewrite / keyword — applyable to the resume) with before/after, or a \`gap\` (capability to acquire, turned into interview strategy). Set \`projectedScore\` = the estimated overall match after adopting the express edits. Every express \`after\` must be grounded in what the candidate actually has — never invent results. Ids default from the run scope; omit them.`;

const RESUME_APPLY_DESCRIPTION = `Apply one OR MORE previously saved express resume suggestions by \`suggestionIds\`.

Pass EVERY suggestion the user chose in a single call (not one call each) — the server applies them sequentially against one resume snapshot and writes once, so nothing is lost. For each id it replaces the exact \`before\` text only when the resume contains one unambiguous match; already-applied ids are no-ops. It rejects gap suggestions, stale source text, and ambiguous matches. Never claim an edit succeeded unless this tool returns it. After applying, re-analyze the updated resume and save the real new score (one re-eval, not per-id).`;

const RESUME_REVERT_DESCRIPTION = `Undo one previously applied express resume suggestion by \`suggestionId\`.

The server restores the original \`before\` text where the applied \`after\` currently sits (apply run backwards), only when that text has one unambiguous match. Use when the candidate rejects an edit already written to the resume; then re-analyze and save the real score.`;

const COACH_GET_STATE_DESCRIPTION = `Read the persisted job-coaching phase and artifacts for this candidate/job.

Use after a conversation is reopened, after context compaction, or whenever the current phase or prior structured output is unclear. Do not call every turn when the relevant state is already visible in context.`;

const INTERVIEW_PREP_DESCRIPTION = `Present tailored interview questions + company-specific angles.

Provide \`likelyQuestions\` (each: question, angle = 考察点 + how to approach, answerSeed grounded in the resume) and \`companyAngles\` sourced from the company 360 in context. Ids default from the run scope; omit them.`;

const INTERVIEW_START_DESCRIPTION = `Start a new durable interview-practice session and persist the first question.

Choose a mode, interview round, interviewer role, difficulty, and target main-question count appropriate to the job. Do not call when an active session should be resumed; use interview_get_state first when state is unclear.`;

const INTERVIEW_GET_STATE_DESCRIPTION = `Read the active or latest interview-practice session, including configuration, completed turns, and the pending question. Use after reopen, compaction, or a "continue" request when progress is unclear.`;

const INTERVIEW_ADVANCE_DESCRIPTION = `Record the candidate's response to the persisted pending question, attach an evidence-based assessment, and optionally persist the next question.

Preserve the candidate's answer faithfully. Use outcome=skipped/no_answer instead of inventing an answer. A next question may be a prepared main question, an adaptive question, or a follow-up; label its source honestly.`;

const INTERVIEW_FINISH_DESCRIPTION = `Finish the active interview-practice session with an evidence-backed report.

Every dimension needs evidence from actual recorded answers. Question reviews must reference question ids from this session. The server computes grade and main-question count; provide the overall score, strengths, risks, improvements, and concrete next drills. This does NOT end the agent turn: after it returns, call suggest_actions with the user's next practice choices. Do not finish with text alone.`;

export const careerCoachServerConfig: GroupToolConfig<{ matchingService?: MatchingAccess }> = {
  name: "career_coach",

  // Role-neutral: per-phase procedure lives in the phase skills, not here (prompt-split).
  instructions: async () => "",

  createTools: async (deps): Promise<ToolSet> => {
    const { matchingService } = deps;
    if (!matchingService) return {};
    const service: MatchingAccess = matchingService;

    const pair = (candidateId: string | undefined, jobId: string | undefined, ctx: Pick<ToolContext, "scenario">) => ({
      candidateId: resolveScoped(candidateId, ctx.scenario?.bindings.candidateId, "candidateId"),
      jobId: resolveScoped(jobId, ctx.scenario?.bindings.jobId, "jobId"),
    });

    return {
      [TOOL_NAME_COACH_GET_STATE]: defineTool({
        description: COACH_GET_STATE_DESCRIPTION,
        inputSchema: modelInputSchema(z.object({ candidateId: scopedCandidateId, jobId: scopedJobId })),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          const match = await service.getMatch(candidateId, jobId);
          return match
            ? {
                coachPhase: match.coachPhase ?? "analysis",
                score: match.score,
                confidence: match.confidence,
                requirementHits: match.requirementHits,
                gaps: match.gaps,
                resumeSuggestions: match.resumeSuggestions,
                interview: match.interview,
                interviewSession: match.interviewSession,
                interviewSessionReport: match.interviewSessionReport,
              }
            : { coachPhase: "analysis" as const };
        },
      }),

      [TOOL_NAME_RESUME_SUGGEST]: defineTool({
        description: RESUME_SUGGEST_DESCRIPTION,
        inputSchema: modelInputSchema(suggestResumeEditsSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          await service.patchCoach(candidateId, jobId, {
            coachPhase: "resume",
            resumeSuggestions: input.suggestions,
          });
          return { suggestions: input.suggestions, projectedScore: input.projectedScore };
        },
      }),

      [TOOL_NAME_RESUME_APPLY]: defineTool({
        description: RESUME_APPLY_DESCRIPTION,
        inputSchema: modelInputSchema(applyResumeSuggestionsSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          return service.applyResumeSuggestions(candidateId, jobId, input.suggestionIds);
        },
      }),

      [TOOL_NAME_RESUME_REVERT]: defineTool({
        description: RESUME_REVERT_DESCRIPTION,
        inputSchema: modelInputSchema(applyResumeSuggestionSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          return service.revertResumeSuggestion(candidateId, jobId, input.suggestionId);
        },
      }),

      [TOOL_NAME_INTERVIEW_PREP]: defineTool({
        description: INTERVIEW_PREP_DESCRIPTION,
        inputSchema: modelInputSchema(saveInterviewPrepSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          const interview = { likelyQuestions: input.likelyQuestions, companyAngles: input.companyAngles };
          await service.patchCoach(candidateId, jobId, { coachPhase: "interview", interview });
          return interview;
        },
      }),

      [TOOL_NAME_INTERVIEW_START]: defineTool({
        description: INTERVIEW_START_DESCRIPTION,
        inputSchema: modelInputSchema(startInterviewSessionSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          return service.startInterviewSession(candidateId, jobId, input);
        },
      }),

      [TOOL_NAME_INTERVIEW_GET_STATE]: defineTool({
        description: INTERVIEW_GET_STATE_DESCRIPTION,
        inputSchema: modelInputSchema(z.object({ candidateId: scopedCandidateId, jobId: scopedJobId })),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          const match = await service.getMatch(candidateId, jobId);
          return { session: match?.interviewSession ?? null, report: match?.interviewSessionReport ?? null };
        },
      }),

      [TOOL_NAME_INTERVIEW_ADVANCE]: defineTool({
        description: INTERVIEW_ADVANCE_DESCRIPTION,
        inputSchema: modelInputSchema(advanceInterviewSessionSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          return service.advanceInterviewSession(candidateId, jobId, input);
        },
      }),

      [TOOL_NAME_INTERVIEW_FINISH]: defineTool({
        description: INTERVIEW_FINISH_DESCRIPTION,
        inputSchema: modelInputSchema(finishInterviewSessionSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = pair(input.candidateId, input.jobId, context);
          const report = await service.finishInterviewSession(candidateId, jobId, input);
          return { ...report, nextActionRequired: "suggest_actions" as const };
        },
      }),
    };
  },
};
