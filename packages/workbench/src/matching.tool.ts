/**
 * Matching tool group — 3 tools from 1 config (`matching`).
 *
 *   matching_get_candidate — read the candidate's profile (resume + skills).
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

import { type Candidate, saveJobMatchSchema } from "@aibuddy/common";
import {
  TOOL_NAME_MATCHING_GET_CANDIDATE,
  TOOL_NAME_MATCHING_GET_JOB,
  TOOL_NAME_MATCHING_SAVE_MATCH,
} from "@aibuddy/common/ai/constants";
import { AppError } from "@aibuddy/errors";
import type { GroupToolConfig, MatchingAccess, ToolContext } from "@aibuddy/tool";
import { defineTool, modelInputSchema } from "@aibuddy/tool";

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

/**
 * The résumé-truth projection of a Candidate handed to the model as match evidence — the model↔view
 * asymmetry made explicit at the context boundary. Keeps the candidate's OWN words in FULL (summary,
 * every experience entry incl. 工作内容/工作业绩, education, skills, 核心项目, 能力定位, 研发实践,
 * highlights, certs, languages, comp) so `requirementHits.evidence` can quote real profile text.
 *
 * Deliberately DROPS BD-side / synthesized fields — `aiPortrait` (synthesized, NOT the candidate's
 * words → citing it would be ungrounded), `touches` / `activitySignals` / `risks` / `similar` /
 * `tags` / market+expectation percentiles / `attachments`. Those are recruiter context, not match
 * evidence; excluding them keeps the context lean and the citations honest.
 */
type MatchCandidateContext = Pick<
  Candidate,
  | "name"
  | "headline"
  | "currentCompany"
  | "city"
  | "years"
  | "func"
  | "industry"
  | "gender"
  | "age"
  | "summary"
  | "skillsInferred"
  | "experience"
  | "education"
  | "skills"
  | "projects"
  | "positioning"
  | "practices"
  | "highlights"
  | "certifications"
  | "languages"
  | "links"
  | "interests"
  | "currentComp"
  | "expectedSalary"
>;

function toMatchCandidateContext(c: Candidate): MatchCandidateContext {
  return {
    name: c.name,
    headline: c.headline,
    currentCompany: c.currentCompany,
    city: c.city,
    years: c.years,
    func: c.func,
    industry: c.industry,
    gender: c.gender,
    age: c.age,
    summary: c.summary,
    skillsInferred: c.skillsInferred,
    experience: c.experience,
    education: c.education,
    skills: c.skills,
    projects: c.projects,
    positioning: c.positioning,
    practices: c.practices,
    highlights: c.highlights,
    certifications: c.certifications,
    languages: c.languages,
    links: c.links,
    interests: c.interests,
    currentComp: c.currentComp,
    expectedSalary: c.expectedSalary,
  };
}

/**
 * The match PROCEDURE. Lives here (matching domain) but is delivered via the match
 * scenario's `instructions` (the app wires it in), NOT this tool's `instructions()` —
 * matching runs only in the match scenario, so the scenario is its guaranteed home, and
 * the tool stays role-neutral (per-tool usage is in each tool's `description`).
 */
export const MATCHING_WORKFLOW = `### Job matching: \`matching_get_candidate\`, \`matching_get_job\`, \`matching_save_match\`

Analyze one candidate against one job and persist a structured verdict. Always in this order:

1. **matching_get_candidate** — read the candidate's profile: experience, skills, highlights, expectations. This is the ONLY source of match evidence — every claim you make must be grounded here.
2. **matching_get_job** — read the job's requirements, responsibilities, and facts.
3. **Judge each requirement honestly.** For each JD requirement decide met / partial / unmet. For \`met\` or \`partial\`, cite an EXACT quote from the candidate's own profile; for \`unmet\`, state specifically what evidence is absent. An honest \`unmet\` is better than a fabricated match — never invent experience the profile doesn't show.
4. **matching_save_match** — write the analysis: overall \`score\`, per-requirement \`requirementHits\`, \`strengths\`, \`gaps\` (each with a concrete plan to close it), and the one-line \`verdict\`. On a career/coaching run also fill \`interview\` (likely questions + company-specific angles) and \`careerPath\`; on a recruiter run fill \`managerFit\` + \`pitch\`. Ids default from the run scope — omit them.`;

const GET_CANDIDATE_DESCRIPTION = `Read the candidate's full résumé before judging a match. This is the ONLY admissible source of candidate evidence — quote it exactly; never infer or invent experience.

Returns the candidate's own profile in full: identity (name, headline, current company, function, industry, total years, city), the one-paragraph summary, complete work history (each entry: period, company, title, department, team size, reports-to, compensation, tech stack, responsibilities [工作内容], and quantified achievements [工作业绩]), education, rated skills (skillsInferred flags heuristic vs authored levels), flagship projects (核心项目), capability positioning (能力定位), engineering practices (研发实践), highlights, certifications, languages, links, and salary (current + expected).`;

const GET_JOB_DESCRIPTION = `Read the job posting AND its owning company before judging a match.

Returns the posting (title, department, city, salary band, seniority, required experience, employment type, description, responsibilities, requirement lines, benefits) plus the owning \`company\` when known (industry, funding stage, headcount, founded year, investors, description, and highlight facts such as tech stack). Judge every requirement individually; use the company facts to score the 行业/industry dimension and to ground \`interview.companyAngles\`.`;

const SAVE_MATCH_DESCRIPTION = `Save the structured candidate-to-job verdict.

Required analysis:
- \`score\` (0–100), \`dimensions\`, \`strengths\`, \`verdict\`, and \`confidence\`.
- \`requirementHits\`: judge every job requirement as \`met\`, \`partial\`, or \`unmet\`. For \`met\` or \`partial\`, include an exact supporting quote from the candidate profile. For \`unmet\`, explain specifically what evidence is absent.
- \`gaps\`: include a concrete remediation plan and rough \`effortWeeks\` for each gap.

In a staged job-coach run, save only the analysis fields here; later phases persist resume suggestions and interview preparation through the \`career_coach\` tools. In a one-shot career match run, \`interview\` and \`careerPath\` may be included. For recruiter runs, use \`managerFit\` and \`pitch\`.

\`candidateId\` and \`jobId\` default to the run scope. Omit them unless intentionally targeting another pair.`;

export const matchingServerConfig: GroupToolConfig<{ matchingService?: MatchingAccess }> = {
  name: "matching",

  // Role-neutral: per-tool usage lives in each tool's `description`. The end-to-end match
  // PROCEDURE (`MATCHING_WORKFLOW`) is delivered via the match scenario's `instructions`
  // (the app wires it in) — matching runs only in that scenario, so that's its sole home.
  instructions: async () => "",

  createTools: async (deps): Promise<ToolSet> => {
    const { matchingService } = deps;
    if (!matchingService) return {};
    const service: MatchingAccess = matchingService;

    const resolvePair = (
      candidateId: string | undefined,
      jobId: string | undefined,
      ctx: Pick<ToolContext, "scenario">,
    ) => ({
      candidateId: resolveScoped(candidateId, ctx.scenario?.bindings.candidateId, "candidateId"),
      jobId: resolveScoped(jobId, ctx.scenario?.bindings.jobId, "jobId"),
    });

    return {
      [TOOL_NAME_MATCHING_GET_CANDIDATE]: defineTool({
        description: GET_CANDIDATE_DESCRIPTION,
        inputSchema: modelInputSchema(z.object({ candidateId: scopedCandidateIdSchema })),
        execute: async (input, { context }) => {
          const candidateId = resolveScoped(input.candidateId, context.scenario?.bindings.candidateId, "candidateId");
          return toMatchCandidateContext(await service.getCandidate(candidateId));
        },
      }),

      [TOOL_NAME_MATCHING_GET_JOB]: defineTool({
        description: GET_JOB_DESCRIPTION,
        inputSchema: modelInputSchema(z.object({ jobId: scopedJobIdSchema })),
        execute: async (input, { context }) => {
          const jobId = resolveScoped(input.jobId, context.scenario?.bindings.jobId, "jobId");
          const { job, company } = await service.getJobDetail(jobId);
          return { ...job, company };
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
