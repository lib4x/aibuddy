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
 *   · extractCandidate  — parse an uploaded resume → structured Candidate (career import)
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

// ── Candidate: resume extraction (uploaded doc → structured profile) ──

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
  projects: z.array(z.string()).optional().describe("What was done — the 工作内容 bullets (responsibilities / work)"),
  achievements: z
    .array(z.string())
    .optional()
    .describe("Quantified results — the 工作业绩 bullets (outcomes, metrics, impact); keep separate from projects"),
});

const educationEntrySchema = z.object({
  school: z.string(),
  degree: z.string(),
  year: z.string().describe("Graduation year, e.g. '2015'"),
});

const labeledTextSchema = z.object({
  label: z.string().describe("Short label, e.g. '核心优势' / '工作场景'"),
  value: z.string().describe("The value / description"),
});

const candidateLinkSchema = z.object({
  label: z.string().describe("Channel label, e.g. 'GitHub' / '主页'"),
  url: z.string().describe("Absolute href"),
});

/** A flagship / core project — the résumé's 核心项目 (distinct from employment). */
const candidateProjectSchema = z.object({
  name: z.string(),
  url: z.string().optional().describe("Project link"),
  role: z.string().optional().describe("Role held, e.g. '独立 AI Builder'"),
  period: z.string().optional().describe("Time span, e.g. '2023.06 – 至今'"),
  intro: z.string().optional().describe("One-paragraph project intro"),
  facts: z.array(labeledTextSchema).optional().describe("Structured facts — 工作场景 / Agent 能力 / 运行形态"),
  highlights: z
    .array(z.object({ title: z.string(), body: z.string() }))
    .optional()
    .describe("Titled highlight cards"),
  achievements: z.array(z.string()).optional().describe("Quantified project results — the 项目业绩 bullets"),
  stack: z.array(z.string()).optional().describe("Tech / method stack"),
});

/** An AI-Native / engineering-practice methodology block — the résumé's 研发实践. */
const engineeringPracticeSchema = z.object({
  title: z.string(),
  intro: z.string(),
  points: z.array(labeledTextSchema).describe("Labelled practice points, e.g. 经验沉淀 / 自动约束 / 团队复用"),
});

/**
 * What an agent extracts from ONE uploaded resume / profile document into a
 * `Candidate`. Fill only what the document supports — leave unknowns out, never
 * fabricate. Skills get a 0-100 self-evidence level; mark low confidence rather
 * than inventing a number. The resume's owner (userId) is supplied by the caller,
 * not extracted.
 */
export const extractCandidateSchema = z.object({
  name: z.string().min(1),
  headline: z.string().describe("Current title / one-line professional identity"),
  currentCompany: z.string().optional(),
  gender: z.enum(["male", "female"]).optional(),
  age: z.number().int().positive().optional().describe("Age in years, as stated on the resume"),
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
    .describe("Skills with a 0-100 proficiency estimate; omit if the resume gives no basis"),
  highlights: z.array(z.string()).optional().describe("Career highlights / standout achievements"),
  certifications: z.array(z.string()).optional(),
  languages: z.array(z.string()).optional(),
  expectedSalary: salaryRangeSchema.optional().describe("Stated salary expectation if present"),
  intent: intentLevelSchema.optional().describe("Job-search intensity if inferable from the document"),
  // ── Résumé showcase blocks (个人概览扩展 / 核心项目 / 研发实践 / 能力定位) ──
  links: z.array(candidateLinkSchema).optional().describe("Contact / social / portfolio links (GitHub, site)"),
  positioning: z.array(labeledTextSchema).optional().describe("能力定位 — 核心优势 / 能解决的问题"),
  practices: z
    .array(engineeringPracticeSchema)
    .optional()
    .describe("AI-Native / engineering-practice blocks (研发实践)"),
  projects: z.array(candidateProjectSchema).optional().describe("Flagship / core projects (核心项目)"),
  interests: z.array(z.string()).optional().describe("Personal interests"),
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
  // Models naturally emit `0` for a gap with no study period (a framing / interview-strategy fix),
  // which `.positive()` would reject and fail the whole tool call. Coerce non-positive → omitted at
  // the input boundary (keeps the domain "positive-or-absent"; see the model-input null-tolerance rule).
  effortWeeks: z
    .preprocess((v) => (typeof v === "number" && v <= 0 ? undefined : v), z.number().int().positive().optional())
    .describe(
      "Rough weeks to close the gap — feeds the 规划 timeline. OMIT for framing / interview-strategy gaps with no study period (do not send 0).",
    ),
});

const interviewQuestionSchema = z.object({
  question: z.string(),
  angle: z.string().describe("What it probes + how to approach it, e.g. '考察点：架构能力 · 你的强项 — 正面迎战'"),
  answerSeed: z
    .string()
    .describe("A seed for the candidate's own answer, grounded in their resume — not a full script"),
});

/** Interview prep payload — shared by `saveJobMatch` and the standalone job-coach `interview_prep` tool. */
const interviewPrepSchema = z.object({
  likelyQuestions: z.array(interviewQuestionSchema),
  companyAngles: z.array(z.string()).describe("Company-specific talking points sourced from the company 360 dossier"),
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
  interview: interviewPrepSchema.optional().describe("Career-view interview prep — fill on a career/coaching run"),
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

// ── Career job-coach: per-phase structured tool inputs ──

const resumeSuggestionSchema = z.object({
  id: z.string().describe("Stable id for this suggestion (an apply action references it)"),
  kind: z.enum(["express", "gap"]).describe("express = rewrite/keyword applyable now; gap = capability to acquire"),
  target: z.string().describe("Which requirement / gap this addresses (ties back to the analysis)"),
  before: z.string().optional().describe("Current resume wording (for an express before/after)"),
  after: z.string().describe("Suggested wording (express) or the advice (gap)"),
  projectedLift: z.number().int().optional().describe("Estimated score lift if adopted"),
});

/** Job-coach `resume_suggest`: present resume-optimization suggestions derived from the analysis gaps. */
export const suggestResumeEditsSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  suggestions: z.array(resumeSuggestionSchema).min(1),
  projectedScore: z
    .number()
    .int()
    .min(0)
    .max(100)
    .optional()
    .describe("Estimated overall match score after adopting the express suggestions — powers the 68→82 projection"),
});
export type SuggestResumeEditsInput = z.infer<typeof suggestResumeEditsSchema>;

/** Job-coach `resume_revert`: undo one previously applied express suggestion by id. */
export const applyResumeSuggestionSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  suggestionId: z.string().min(1).describe("Id of a persisted express suggestion returned by resume_suggest"),
});
export type ApplyResumeSuggestionInput = z.infer<typeof applyResumeSuggestionSchema>;

/**
 * Job-coach `resume_apply`: apply one OR MORE stored express suggestions in a single call. Batching
 * is deliberate — the server applies them sequentially against one candidate snapshot and writes
 * once, so concurrent single-id calls can't lose an edit. Send every id the user chose here, then
 * re-evaluate once.
 */
export const applyResumeSuggestionsSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  suggestionIds: z
    .array(z.string().min(1))
    .min(1)
    .describe("Ids of the persisted express suggestions to apply (apply all the user chose in one call)"),
});
export type ApplyResumeSuggestionsInput = z.infer<typeof applyResumeSuggestionsSchema>;

/** Job-coach `interview_prep`: tailored questions + company angles (scoped to the run's candidate/job). */
export const saveInterviewPrepSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  ...interviewPrepSchema.shape,
});
export type SaveInterviewPrepInput = z.infer<typeof saveInterviewPrepSchema>;

const interviewSessionQuestionInputSchema = z.object({
  category: z.string().min(1),
  question: z.string().min(1),
  source: z.enum(["prepared", "follow_up", "adaptive"]),
  target: z.string().optional(),
});

const interviewTurnAssessmentInputSchema = z.object({
  score: z.number().int().min(0).max(100),
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  evidence: z.array(z.string()).describe("Short quotes or concrete observations from the candidate's actual answer"),
  hintUsed: z.boolean().optional(),
});

/** Start a durable live interview session and persist its first pending question. */
export const startInterviewSessionSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  mode: z.enum(["practice", "realistic", "coached"]),
  roundType: z.enum(["screening", "role_specific", "hiring_manager", "behavioral", "mixed"]),
  interviewerRole: z.string().min(1),
  difficulty: z.enum(["supportive", "standard", "challenging"]),
  targetQuestionCount: z.number().int().min(1).max(20),
  replaceActive: z
    .boolean()
    .optional()
    .default(false)
    .describe("True only when the user explicitly asked to abandon the active session and start over"),
  firstQuestion: interviewSessionQuestionInputSchema,
});
export type StartInterviewSessionInput = z.infer<typeof startInterviewSessionSchema>;

/** Record the answer to the pending question and optionally persist the next question. */
export const advanceInterviewSessionSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  mode: z.enum(["practice", "realistic", "coached"]).optional().describe("New mode when the user requested a switch"),
  difficulty: z.enum(["supportive", "standard", "challenging"]).optional(),
  targetQuestionCount: z.number().int().min(1).max(20).optional(),
  outcome: z.enum(["answered", "skipped", "no_answer"]),
  answer: z.string().optional().describe("The candidate's answer, preserved faithfully without rewriting"),
  assessment: interviewTurnAssessmentInputSchema,
  nextQuestion: interviewSessionQuestionInputSchema.optional(),
});
export type AdvanceInterviewSessionInput = z.infer<typeof advanceInterviewSessionSchema>;

const interviewReviewDimensionSchema = z.object({
  label: z.string(),
  value: z.number().int().min(0).max(100),
  evidence: z.array(z.string()).min(1),
  improvement: z.string().optional(),
});

const interviewQuestionReviewSchema = z.object({
  questionId: z.string(),
  question: z.string(),
  score: z.number().int().min(0).max(100),
  verdict: z.string(),
  strengths: z.array(z.string()),
  improvements: z.array(z.string()),
  betterApproach: z.string().optional(),
});

/** Finish the active session with an evidence-backed report. Grade and question count are computed server-side. */
export const finishInterviewSessionSchema = z.object({
  candidateId: scopedCandidateId,
  jobId: scopedJobId,
  overallScore: z.number().int().min(0).max(100),
  summary: z.string().describe("One-line overall assessment"),
  dimensions: z.array(interviewReviewDimensionSchema).min(3),
  questionReviews: z.array(interviewQuestionReviewSchema),
  strengths: z.array(z.string()),
  risks: z.array(z.string()),
  improvements: z.array(z.string()).describe("Top things to improve — fed back into resume optimization"),
  nextDrills: z.array(z.string()),
});
export type FinishInterviewSessionInput = z.infer<typeof finishInterviewSessionSchema>;

// ── API request bodies ──

/** Update the logged-in user's own candidate profile (career "我的简历" edit). Partial patch. */
export const updateMyCandidateSchema = extractCandidateSchema.partial();

export type UpdateMyCandidateInput = z.infer<typeof updateMyCandidateSchema>;
