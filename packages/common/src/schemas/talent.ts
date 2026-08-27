import { z } from "zod";

import { confidenceSchema } from "./workbench";

/**
 * Talent / delivery-side schemas — the agent-facing structured-output contracts
 * for the matching loop, plus API request bodies. Dual of `schemas/workbench.ts`.
 *
 * As there, enums mirror `types/talent.ts` (zod can't derive from a TS union) and
 * every `.describe()` is load-bearing: these schemas are handed to
 * `aiGenerateStructured`, so each description is a prompt the model reads.
 *
 * Three agent passes write here:
 *   · extractCandidate  — parse an uploaded résumé → structured Candidate (career import)
 *   · upsertJob         — ingest a job posting (company site / job board / signal)
 *   · saveJobMatch      — the match(candidate, job) analysis: score + gaps + plan + interview
 */

// ── Enums (mirror types/talent.ts) ──

export const intentLevelSchema = z.enum(["high", "medium", "low"]);
export const candidateSourceSchema = z.enum(["self", "pool", "signal", "imported"]);
export const requirementVerdictSchema = z.enum(["met", "partial", "unmet"]);
export const employmentTypeSchema = z.enum(["full_time", "part_time", "contract", "internship"]);

/** Pay range normalized to 万/年, higher bound in `max`. */
export const salaryRangeSchema = z.object({
  min: z.number().describe("Lower bound, 万/年 (RMB per year)"),
  max: z.number().describe("Upper bound, 万/年"),
  rawLabel: z.string().optional().describe("Original source string if any, e.g. '60-90K × 16'"),
});

// ── Candidate: résumé extraction (uploaded doc → structured profile) ──

const experienceEntrySchema = z.object({
  period: z.string().describe("Employment period as written, e.g. '2022.06 - 至今'"),
  company: z.string(),
  title: z.string().describe("Job title held"),
  summary: z.string().optional().describe("One-line summary of the role / key outcome"),
  department: z.string().optional(),
  teamSize: z.string().optional().describe("e.g. '14 人'"),
  reportsTo: z.string().optional().describe("Who they reported to, e.g. 'CTO'"),
  compensation: z.string().optional().describe("Comp at the time as stated, do NOT guess"),
  leaveReason: z.string().optional(),
  stack: z.array(z.string()).optional().describe("Tech / method stack used"),
  projects: z.array(z.string()).optional().describe("Notable projects / quantified outcomes"),
});

const educationEntrySchema = z.object({
  school: z.string(),
  degree: z.string(),
  year: z.string().describe("Graduation year, e.g. '2015'"),
});

/**
 * What an agent extracts from ONE uploaded résumé / profile document into a
 * `Candidate`. Fill only what the document supports — leave unknowns out, never
 * fabricate. Skills get a 0-100 self-evidence level; mark low confidence rather
 * than inventing a number. The résumé's owner (userId) is supplied by the caller,
 * not extracted.
 */
export const extractCandidateSchema = z.object({
  name: z.string().min(1),
  headline: z.string().describe("Current title / one-line professional identity"),
  currentCompany: z.string().optional(),
  gender: z.enum(["male", "female"]).optional(),
  age: z.number().int().positive().optional().describe("Age in years, as stated on the résumé"),
  city: z.string().optional(),
  years: z.number().int().nonnegative().describe("Total years of experience, best-effort from the timeline"),
  func: z.string().describe("Primary function / discipline, e.g. 'AI 基础设施'"),
  industry: z.string().optional(),
  phone: z.string().optional().describe("Contact phone number"),
  email: z.string().optional().describe("Contact email"),
  wechat: z.string().optional().describe("WeChat id"),
  summary: z.string().describe("One-paragraph professional summary"),
  experience: z.array(experienceEntrySchema).describe("Employment history, most recent first"),
  education: z.array(educationEntrySchema).optional(),
  skills: z
    .array(z.object({ name: z.string(), level: z.number().int().min(0).max(100) }))
    .optional()
    .describe("Skills with a 0-100 proficiency estimate; omit if the résumé gives no basis"),
  highlights: z.array(z.string()).optional().describe("Career highlights / standout achievements"),
  certifications: z.array(z.string()).optional(),
  languages: z.array(z.string()).optional(),
  expectedSalary: salaryRangeSchema.optional().describe("Stated salary expectation if present"),
  intent: intentLevelSchema.optional().describe("Job-search intensity if inferable from the document"),
});

export type ExtractCandidateInput = z.infer<typeof extractCandidateSchema>;

// ── JobPosting: ingestion ──

/**
 * Create (no `id`) or update (with `id`) a job posting. `companyId` is required —
 * a posting always belongs to a resolved Company (do entity resolution first, as
 * for signals). Fill what the source gives; leave unknowns out.
 */
export const upsertJobSchema = z.object({
  id: z.string().optional().describe("Set to UPDATE an existing posting; omit to CREATE"),
  companyId: z.string().min(1).describe("The resolved company this role belongs to"),
  title: z.string().min(1),
  department: z.string().optional(),
  city: z.string().optional(),
  district: z.string().optional(),
  salary: salaryRangeSchema.optional(),
  employmentType: employmentTypeSchema.optional(),
  seniority: z.string().optional().describe("Seniority hint, e.g. 'P7' / '总监'"),
  experience: z.string().optional().describe("Required years of experience, e.g. '3-5年' / '10年以上'"),
  openings: z.number().int().positive().optional().describe("Open headcount for this role"),
  description: z.string().optional(),
  responsibilities: z.array(z.string()).optional().describe("Duties / responsibilities"),
  requirements: z.array(z.string()).optional().describe("Hard + preferred requirements, one per line"),
  benefits: z.array(z.string()).optional().describe("Perks / benefits offered"),
  signalId: z.string().optional().describe("The signal that surfaced this posting, if signal-driven"),
  trace: z.string().optional().describe("Why this posting surfaced — the signal-provenance narrative"),
  source: z.string().min(1).describe("Capture origin, e.g. '企业官网' / 'BOSS 直聘'"),
  sourceUrl: z.string().optional(),
});

export type UpsertJobInput = z.infer<typeof upsertJobSchema>;

// ── JobMatch: the match(candidate, job) analysis (agent structured output) ──

const requirementHitSchema = z.object({
  requirement: z.string().describe("The JD requirement line, verbatim"),
  verdict: requirementVerdictSchema.describe(
    "met = clear evidence; partial = related but incomplete; unmet = no evidence / hard miss",
  ),
  token: z.string().optional().describe("The matched keyword, if any"),
  evidence: z
    .string()
    .describe(
      "For met/partial: an exact quote from the CANDIDATE'S OWN profile. For unmet: the concrete reason. Never fabricate.",
    ),
  evidenceSource: z
    .string()
    .optional()
    .describe("Which experience / section the quote came from, e.g. '经历①' — powers the citation"),
});

const matchGapSchema = z.object({
  gap: z.string().describe("What is missing for this role"),
  plan: z.string().describe("A concrete action to close it"),
  effortWeeks: z.number().int().positive().optional().describe("Rough effort in weeks — feeds the 规划 timeline"),
});

const interviewQuestionSchema = z.object({
  question: z.string(),
  angle: z.string().describe("What it probes + how to approach it, e.g. '考察点：架构能力 · 你的强项 — 正面迎战'"),
  answerSeed: z
    .string()
    .describe("A seed for the candidate's own answer, grounded in their résumé — not a full script"),
});

/**
 * `candidateId` / `jobId` optional at the boundary — a scoped match run defaults
 * them from the run scope ({candidateId, jobId}), mirroring workbench's scoped
 * companyId. Supply them to target a different pair.
 */
const scopedCandidateId = z
  .string()
  .min(1)
  .optional()
  .describe("Candidate id. Omit in a scoped run (the run's candidate is used).");
const scopedJobId = z.string().min(1).optional().describe("Job id. Omit in a scoped run (the run's job is used).");

/**
 * The match analysis an agent produces for one (candidate, job) pair. Core fields
 * (score / requirementHits / strengths / gaps / verdict) serve BOTH surfaces; the
 * career sections (`interview`, `careerPath`) and BD sections (`managerFit`,
 * `pitch`) are optional — fill the ones the run is for. Evidence in
 * `requirementHits` MUST quote the candidate's real profile; unsupported claims
 * are worse than an honest `unmet`.
 *
 * For `interview.companyAngles`, prefer facts from the company's existing 360
 * dossier (funding stage, tech stack, recent signals) over generic advice — that
 * cross-pollination is the point.
 */
export const saveJobMatchSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  score: z.number().int().min(0).max(100).describe("Overall match 0-100"),
  dimensions: z
    .array(z.object({ label: z.string(), value: z.number().int().min(0).max(100) }))
    .describe("Scored breakdown, e.g. 技能 / 行业 / 层级"),
  requirementHits: z.array(requirementHitSchema).describe("Every JD requirement, judged with evidence"),
  strengths: z.array(z.string()).describe("Why this is a good fit — the standout matches"),
  gaps: z.array(matchGapSchema).describe("What's missing + how to close each"),
  compensationFit: z
    .object({
      verdict: z.enum(["within", "above", "below", "over_ceiling", "unknown"]),
      note: z.string(),
      candidateRange: salaryRangeSchema.optional(),
      jobRange: salaryRangeSchema.optional(),
    })
    .optional(),
  verdict: z.string().describe("One-line overall verdict, e.g. '强匹配 — 建议投递'"),
  confidence: confidenceSchema,
  interview: z
    .object({
      likelyQuestions: z.array(interviewQuestionSchema),
      companyAngles: z
        .array(z.string())
        .describe("Company-specific talking points sourced from the company 360 dossier"),
    })
    .optional()
    .describe("Career-view interview prep — fill on a career/coaching run"),
  careerPath: z
    .object({
      steps: z.array(z.string()).describe("Ordered steps from current position to the goal"),
      currentIndex: z.number().int().nonnegative().describe("Index of where the candidate is now"),
      note: z.string().optional(),
    })
    .optional()
    .describe("Career-view path projection — fill on a career/coaching run"),
  managerFit: z
    .object({ score: z.number().int().min(0).max(100), reason: z.string() })
    .optional()
    .describe("BD-view hiring-manager taste fit — fill on a recruiter run"),
  pitch: z.string().optional().describe("BD-view one-liner a consultant can forward to the client"),
});

export type SaveJobMatchInput = z.infer<typeof saveJobMatchSchema>;

// ── API request bodies ──

/** Update the logged-in user's own candidate profile (career "我的简历" edit). Partial patch. */
export const updateMyCandidateSchema = extractCandidateSchema.partial();

export type UpdateMyCandidateInput = z.infer<typeof updateMyCandidateSchema>;
