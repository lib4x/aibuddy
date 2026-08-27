/**
 * Matching tool group — 3 tools from 1 config (`matching`).
 *
 *   matching_get_candidate — read the candidate's profile (résumé + skills).
 *   matching_get_job       — read the job posting (requirements to judge against).
 *   matching_save_match    — save the candidate↔job analysis (score / hits / gaps /
 *                            plan / interview).
 *
 * The agent-facing surface of the `match(candidate, job)` engine. A match run is
 * scoped to one (candidate, job) pair via `context.scenario` (match), so the
 * get/save tools default their ids from it — the model needn't carry raw ids.
 *
 * Backed by the injected `matchingService`. Absent (tier without the tool /
 * desktop / isolated tests) → createTools returns {} and the group is dropped.
 */

import type { ToolSet } from "ai";
import { z } from "zod";

import { saveJobMatchSchema } from "@aibuddy/common";
import {
  TOOL_NAME_MATCHING_GET_CANDIDATE,
  TOOL_NAME_MATCHING_GET_JOB,
  TOOL_NAME_MATCHING_SAVE_MATCH,
} from "@aibuddy/common/ai/constants";
import { AppError } from "@aibuddy/errors";
import type { GroupToolConfig, MatchingAccess, ToolContext } from "@aibuddy/tool";
import { defineTool, modelInputSchema, scenarioBindings } from "@aibuddy/tool";

const scopedCandidateIdSchema = z
  .string()
  .min(1)
  .optional()
  .describe(
    "Candidate id. Optional in a scoped match run — omit to use the run's candidate; supply only to target a different one.",
  );

const scopedJobIdSchema = z
  .string()
  .min(1)
  .optional()
  .describe(
    "Job id. Optional in a scoped match run — omit to use the run's job; supply only to target a different one.",
  );

function resolveScoped(supplied: string | undefined, fromScope: string | undefined, label: string): string {
  const id = supplied ?? fromScope;
  if (!id) throw AppError.validation(`${label} is required — none supplied and this run has no ${label} scope`);
  return id;
}

const MATCHING_WORKFLOW = `### Job matching: \`matching_get_candidate\`, \`matching_get_job\`, \`matching_save_match\`

Analyze one candidate against one job and persist a structured verdict. Always in this order:

1. **matching_get_candidate** — read the candidate's profile: experience, skills, highlights, expectations. This is the ONLY source of match evidence — every claim you make must be grounded here.
2. **matching_get_job** — read the job's requirements, responsibilities, and facts.
3. **Judge each requirement honestly.** For each JD requirement decide met / partial / unmet. For \`met\` or \`partial\`, cite an EXACT quote from the candidate's own profile; for \`unmet\`, state specifically what evidence is absent. An honest \`unmet\` is better than a fabricated match — never invent experience the profile doesn't show.
4. **matching_save_match** — write the analysis: overall \`score\`, per-requirement \`requirementHits\`, \`strengths\`, \`gaps\` (each with a concrete plan to close it), and the one-line \`verdict\`. On a career/coaching run also fill \`interview\` (likely questions + company-specific angles) and \`careerPath\`; on a recruiter run fill \`managerFit\` + \`pitch\`. Ids default from the run scope — omit them.`;

const GET_CANDIDATE_DESCRIPTION = `Read the candidate profile before judging a match.

Returns the current role, years of experience, function, work history (company, title, stack, and projects), skills, highlights, and salary expectation.

Treat this profile as the only admissible source of candidate evidence. Quote it exactly; never infer or invent experience.`;

const GET_JOB_DESCRIPTION = `Read the job posting to evaluate a candidate against.

Returns the title, company, salary band, responsibilities, and requirement lines. Judge every returned requirement individually.`;

const SAVE_MATCH_DESCRIPTION = `Save the structured candidate-to-job verdict.

Required analysis:
- \`score\` (0–100), \`dimensions\`, \`strengths\`, \`verdict\`, and \`confidence\`.
- \`requirementHits\`: judge every job requirement as \`met\`, \`partial\`, or \`unmet\`. For \`met\` or \`partial\`, include an exact supporting quote from the candidate profile. For \`unmet\`, explain specifically what evidence is absent.
- \`gaps\`: include a concrete remediation plan and rough \`effortWeeks\` for each gap.

For career or coaching runs, also provide \`interview\` and \`careerPath\`. Prefer company-specific interview angles supported by the company 360 dossier. For recruiter runs, also provide \`managerFit\` and \`pitch\`.

\`candidateId\` and \`jobId\` default to the run scope. Omit them unless intentionally targeting another pair.`;

export const matchingServerConfig: GroupToolConfig<{ matchingService?: MatchingAccess }> = {
  name: "matching",

  instructions: async (deps) => {
    return deps.matchingService ? MATCHING_WORKFLOW : "";
  },

  createTools: async (deps): Promise<ToolSet> => {
    const { matchingService } = deps;
    if (!matchingService) return {};
    const service: MatchingAccess = matchingService;

    const resolvePair = (
      candidateId: string | undefined,
      jobId: string | undefined,
      ctx: Pick<ToolContext, "scenario">,
    ) => {
      const scoped = scenarioBindings(ctx.scenario);
      return {
        candidateId: resolveScoped(candidateId, scoped.candidateId, "candidateId"),
        jobId: resolveScoped(jobId, scoped.jobId, "jobId"),
      };
    };

    return {
      [TOOL_NAME_MATCHING_GET_CANDIDATE]: defineTool({
        description: GET_CANDIDATE_DESCRIPTION,
        inputSchema: modelInputSchema(z.object({ candidateId: scopedCandidateIdSchema })),
        execute: (input, { context }) =>
          service.getCandidate(
            resolveScoped(input.candidateId, scenarioBindings(context.scenario).candidateId, "candidateId"),
          ),
      }),

      [TOOL_NAME_MATCHING_GET_JOB]: defineTool({
        description: GET_JOB_DESCRIPTION,
        inputSchema: modelInputSchema(z.object({ jobId: scopedJobIdSchema })),
        execute: async (input, { context }) => {
          const jobId = resolveScoped(input.jobId, scenarioBindings(context.scenario).jobId, "jobId");
          const { job } = await service.getJobDetail(jobId);
          return job;
        },
      }),

      [TOOL_NAME_MATCHING_SAVE_MATCH]: defineTool({
        description: SAVE_MATCH_DESCRIPTION,
        inputSchema: modelInputSchema(saveJobMatchSchema),
        execute: async (input, { context }) => {
          const { candidateId, jobId } = resolvePair(input.candidateId, input.jobId, context);
          const match = await service.saveJobMatch({ ...input, candidateId, jobId });
          return { candidateId: match.candidateId, jobId: match.jobId, status: match.status, score: match.score };
        },
      }),
    };
  },
};
