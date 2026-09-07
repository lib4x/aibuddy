/**
 * Talent / delivery side of the recruiting domain — the DUAL of `workbench.ts`.
 *
 * `workbench.ts` models the BD "radar" loop (Signal → Opportunity → Company).
 * This file models the matching loop that hangs off it:
 *
 *   Candidate ──matched-against──> JobPosting ──belongs-to──> Company (workbench.ts)
 *                     │
 *                     └──produces──> JobMatch (score + gaps + plan + interview)
 *
 * Two SURFACES read these three entities from inverted subjects (see
 * `career-view-unifies-talent-pool` design note):
 *
 *   · Workbench (BD) — subject = recruiter; a job shows the LIST of JobMatch
 *     across the pooled candidates; deliverability analytics live in
 *     `JobDeliverability`.
 *   · Career (求职)  — subject = the logged-in person; a job shows the SINGLE
 *     JobMatch for THEIR OWN candidate row, expanded into 匹配 / 规划 / 面试.
 *
 * The unification that makes this cheap: a resume is NOT a separate entity — it
 * IS a `Candidate` row. "我的简历" is just the candidate where
 * `ownerUserId === currentUser`. One `match(candidateId, jobId)` engine therefore
 * serves career (my candidate), BD (any pooled candidate), and future
 * job-recommendation / interview-coaching (an arbitrary candidate) alike.
 *
 * Lossless port from the app-layer mock (`packages/app/src/pages/workbench/
 * talents-data.ts` + `resumes-data.ts` + `jobs-data.ts` + `lib/match-profile.ts`).
 * The mock already keys TALENTS[t1] and RESUMES[t1] by the SAME id — this file
 * makes that latent identity explicit as one `Candidate`. Display strings are
 * raised to structured source values, mirroring the workbench transformations
 * ("约 96 万 / 年" → SalaryRange; positional tuples → named objects; Chinese
 * labels → i18n; machine keys stay stable English).
 */

import type { Company, Confidence, DataStatus, Provenance, SignalType, TalentFlow } from "./workbench";

// ── Shared value types ──

/**
 * A pay range, normalized to 万/年 (RMB per year), higher-first-optional.
 * Ports the mock's messy display strings ("60-90K × 16", "110-130 万 / 年")
 * which `parseRange` already collapsed to a 万 interval. `rawLabel` keeps the
 * original source string for display / audit; `min`/`max` are the queryable form.
 */
export interface SalaryRange {
  /** Lower bound, 万/年. */
  min: number;
  /** Upper bound, 万/年. */
  max: number;
  /** Original source string, e.g. "60-90K × 16" — kept for display / verification. */
  rawLabel?: string;
}

/** 人才流动意向. Mock `intent` 高 | 中 | 低. Labels via i18n. */
export type IntentLevel = "high" | "medium" | "low";

/** 性别. Machine key; label via i18n. */
export type Gender = "male" | "female";

// ── Candidate (unified talent pool member + resume) ──

/** Where a candidate row came from. Mock `source` "人才库…" / "信号发现" + the NEW self case. */
export type CandidateSource =
  | "self" //     the logged-in user's OWN profile (ownerUserId set) — the career-view anchor
  | "pool" //     manually added to the talent pool (mock: "人才库 · 20xx 入库")
  | "signal" //   auto-surfaced by a market signal (mock: "信号发现", e.g. a layoff list)
  | "imported"; // parsed from an uploaded resume / external profile

/**
 * Profile depth. Mock `shallow` flag + `skillsInferred`: t1/t4/t5/t7 were deep
 * interviews (authored skills); the rest are shallow (skills inferred). `enriching`
 * marks an in-flight agent enrichment / resume-extraction task.
 */
export type CandidateStatus =
  | "shallow" //   public info only; skills/experience inferred, not verified
  | "enriching" // an extraction / enrichment task is in flight
  | "ready"; //    deep profile — experience & skills verified

/**
 * One employment entry. Merges the mock's shallow `Talent.exp` tuple
 * [period, company, title, summary] with the rich `Resume.res` object — every
 * rich field is optional so a shallow row is still valid.
 *
 * `companyId` (mock `coId`) is load-bearing: an entry tagged to a tracked Company
 * reverse-enriches that company's 360 "简历反推" insider view (mock `insiderFor`).
 * `interviewIntel` likewise feeds both the company insider view AND the career
 * interview tab — the delivery side pollinating the BD side and vice-versa.
 */
export interface ExperienceEntry {
  /** e.g. "2022.06 - 至今". Mock `p` / `exp[0]`. */
  period: string;
  company: string;
  /** Set when this employer is a tracked Company — powers resume-reverse-enrichment. Mock `coId`. */
  companyId?: string;
  /** Job title held. Mock `role` / `exp[2]`. */
  title: string;
  /** Free-text summary for shallow rows. Mock `exp[3]`. */
  summary?: string;
  department?: string;
  /** e.g. "14 人" / "当时 12 人，现约 142 人". Mock `team`. */
  teamSize?: string;
  /** e.g. "CTO" / "沈某某（联合创始人 / CTO）". Mock `report`. */
  reportsTo?: string;
  /** Compensation at the time, as recorded. Mock `comp`. */
  compensation?: string;
  /** Why they left / are considering leaving. Mock `leave`. */
  leaveReason?: string;
  /** Tech / method stack. Mock `stack`. */
  stack?: string[];
  /** What was done — the 工作内容 bullet list. Mock `projects`. */
  projects?: string[];
  /** Quantified results — the 工作业绩 bullet list (outcomes & metrics), shown as a second group. */
  achievements?: string[];
  /** First-hand interview intel about this employer. Mock `interview`. */
  interviewIntel?: { rounds: string; days: string; note: string };
}

/** Education row. Mock `edu` [school, degree, year]. */
export interface EducationEntry {
  school: string;
  degree: string;
  /** Graduation year as recorded, e.g. "2015". */
  year: string;
}

/** A rated skill. Mock `skills` [label, 0-100]. `inferred` when derived, not authored. */
export interface SkillRating {
  name: string;
  /** 0-100. */
  level: number;
}

/** A culture dimension the candidate WANTS (vs `CultureDimension` = a company assessment). Mock `culture` [dim, text]. */
export interface CulturePreference {
  /** e.g. "价值观", "工作节奏". */
  dimension: string;
  /** The candidate's stated preference, e.g. "希望技术决策由工程师主导". */
  preference: string;
}

/** A job-seeking activity signal about the candidate. Mock `signals` [date, text, strength]. */
export interface CandidateActivitySignal {
  /** When observed. Mock `date` "08-02". */
  occurredAt: string;
  /** e.g. "简历更新，补充了成本优化数据". */
  detail: string;
  /** e.g. "强" | "中" | "弱" | "活跃" | "环境" — kept as machine-neutral string, label via i18n. */
  strength: string;
}

/** One consultant touch with the candidate (BD-side history). Mock `touches` [date, who, summary, outcome]. */
export interface CandidateTouch {
  /** ISO date. Mock `touches[0]`. */
  date: string;
  /** Consultant name. Mock `touches[1]`. */
  consultant: string;
  /** What happened. Mock `touches[2]`. */
  summary: string;
  /** e.g. "正向" | "中止" | "无进展". Mock `touches[3]`. */
  outcome: string;
}

// ── Resume showcase blocks (the aibuddy-web /resume presentation constructs) ──
// These carry the structured "个人概览 / 核心项目 / 研发实践 / 能力定位" sections a
// modern CV renders. They are read-whole prose showcase, NOT search facets: the small
// ones (links / positioning / practices / interests) ride the main `candidate` row; the
// heavy, repeatable, agent-segment-maintained `projects` is normalized into its own
// child table (candidate_project), assembled only onto the full `Candidate` — the same
// discipline experience/education follow.

/** A labelled text pair — reused by candidate `positioning`, engineering-practice points, and project facts. */
export interface LabeledText {
  /** e.g. "核心优势" / "工作场景". */
  label: string;
  /** The value, e.g. "Agent 系统架构、Long Horizon 与 AI-Native 研发体系建设". */
  value: string;
}

/** A titled prose block — reused by project `highlights` (a title + a paragraph of detail). */
export interface TitledText {
  title: string;
  body: string;
}

/** A contact / social / portfolio link the résumé header shows (GitHub, personal site, …). */
export interface CandidateLink {
  /** Uppercase-ish channel label, e.g. "GitHub" / "主页". */
  label: string;
  /** Absolute href. */
  url: string;
}

/**
 * An AI-Native / engineering methodology block — the résumé's "研发实践" section:
 * a titled practice with an intro line and a few labelled points. Read-whole showcase.
 */
export interface EngineeringPractice {
  title: string;
  intro: string;
  points: LabeledText[];
}

/**
 * A flagship / core project — a showcase entity DISTINCT from employment (the résumé's
 * "核心项目"). Unlike an `ExperienceEntry` it may be an independent / open-source effort
 * running in parallel with a job, and it carries structured `facts` (工作场景 / Agent
 * 能力 / 运行形态) and titled `highlights`. Normalized into the `candidate_project`
 * child table; assembled onto the full `Candidate`.
 */
export interface CandidateProject {
  name: string;
  /** Project link, e.g. "https://www.aibuddy.day". */
  url?: string;
  /** Role held on the project, e.g. "独立 AI Builder". */
  role?: string;
  /** Time span, e.g. "2023.06 – 至今". */
  period: string;
  /** One-paragraph project intro. */
  intro: string;
  /** Structured facts — 工作场景 / Agent 能力 / 运行形态. */
  facts: LabeledText[];
  /** Titled highlights — the "定义可验证的 Agent 任务" etc. cards. */
  highlights: TitledText[];
  /** Quantified project results — the 项目业绩 bullet list (outcomes & metrics). */
  achievements?: string[];
  /** Tech / method stack. */
  stack: string[];
}

/**
 * The LEAN candidate — everything that lives on the main `candidate` row: identity,
 * filterable scalars, market position, and the small read-whole facets/prose that
 * are never queried by sub-field (highlights / certifications / languages / …).
 *
 * This is what the talent-pool LIST and SEARCH return: one row, no child-table
 * joins. The heavy, independently-maintained collections (experience / education /
 * skills / touches / activitySignals) are NORMALIZED into child tables and only
 * assembled onto the full `Candidate` for the detail view — see the storage note
 * in `db/schemas/talent.ts` and the `candidate-normalize-not-blob` design memory.
 *
 * The single entity behind BOTH the workbench talent pool and the career-view
 * "我的简历" — distinguished only by `ownerUserId` (set ⇒ that user's own,
 * self-editable profile).
 */
export interface CandidateSummary {
  id: string;

  /**
   * The platform user who OWNS this row as their own profile. Set ⇒ `source`
   * is "self" and the career view resolves it as "我的简历". Null ⇒ a pooled /
   * sourced candidate the BD side works with. The career-view anchor.
   */
  ownerUserId?: string;

  // ── Identity ──
  name: string;
  /** Current title. Mock `title`. */
  headline: string;
  /** Current employer name. Mock `company`. */
  currentCompany: string;
  /** Current employer id when tracked. Mock `coId`. */
  currentCompanyId?: string;
  /** Gender. Machine key; label via i18n. */
  gender?: Gender;
  /** Age in years, as recorded on the resume. */
  age?: number;
  city: string;
  /** Years of experience. Mock `years`. */
  years: number;
  /** Function / discipline, e.g. "AI 基础设施". Mock `func`. Machine-neutral, filterable. */
  func: string;
  /** Industry, e.g. "AI Agent". Mock `industry`. */
  industry: string;
  /** Contact — phone number. */
  phone?: string;
  /** Contact — email address. */
  email?: string;
  /** Contact — WeChat id. */
  wechat?: string;

  // ── Resume header + read-whole facets (main row) ──
  /** One-paragraph resume summary. Mock `Resume.summary`. */
  summary: string;
  /**
   * AI-generated one-paragraph talent portrait — a synthesized read of the
   * candidate (intent × market position × strengths × watch-outs), written by the
   * enrichment / extraction pass, NOT authored by the candidate. Undefined until
   * generated. Read-whole prose that lives on the main row next to `summary`.
   */
  aiPortrait?: string;
  /** True when `skills` were inferred by heuristic, not authored from a deep interview. Mock `skillsInferred`. */
  skillsInferred?: boolean;
  highlights: string[];
  /** Searchable facet (jsonb + GIN). Mock `Resume.certs`. */
  certifications: string[];
  /** Searchable facet (jsonb + GIN). Mock `Resume.langs`. */
  languages: string[];
  /** File / link references. Mock `Resume.attach`. */
  attachments: string[];

  // ── Résumé showcase (main row, read-whole) — see the showcase-block types above ──
  /** Contact / social / portfolio links (GitHub, personal site). */
  links: CandidateLink[];
  /** 能力定位 — 核心优势 / 能解决的问题, as labelled pairs. */
  positioning: LabeledText[];
  /** AI-Native / engineering-practice methodology blocks (研发实践). */
  practices: EngineeringPractice[];
  /** Personal interests (机械键盘 / 骑行 / …). */
  interests: string[];

  // ── Preferences & market position ──
  /** Current total comp, structured. Mock `now` "约 96 万 / 年（含股票）". */
  currentComp?: SalaryRange;
  /** Expected comp. Mock `want` "110-130 万 / 年". */
  expectedSalary?: SalaryRange;
  /** Self-rated percentile of the expectation vs peers (0-100). Mock `wantPct`. */
  expectationPct?: number;
  /** Market percentile the candidate sits at (0-100). Mock `marketPct`. */
  marketPct?: number;
  intent: IntentLevel;
  /** Free-text note behind the intent. Mock `intentNote`. */
  intentNote?: string;
  culturePreferences: CulturePreference[];

  // ── Soft / BD-side (main row) ──
  /** Freeform status, e.g. "在职 · 积极看机会". Mock `status`. */
  jobSearchStatus?: string;
  /** Searchable facet (jsonb + GIN). e.g. "Rust", "从 0 到 1". Mock `tags`. */
  tags: string[];
  /** Risk / watch-out notes. Mock `risks`. */
  risks: string[];
  /** Similar candidate ids. Mock `similar`. */
  similar: string[];

  // ── Provenance & lifecycle ──
  source: CandidateSource;
  /** Freeform origin note, e.g. "2024 年入库，累计触达 4 次". Mock `source` suffix. */
  sourceNote?: string;
  status: CandidateStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * A talent-pool LIST ROW — the lean summary PLUS a small denormalized preview of
 * the child collections that the card needs to render at a glance: the top
 * experience/education entries (resume timeline), and the touch count + latest
 * touch (the "共 N 联系记录" footer). This is NOT the full `Candidate`: the
 * previews are capped (top-2 / top-1) and the touch timeline is collapsed to a
 * count + head. The repository fills them with a single batched read per
 * collection — never an N+1 nor a full child-table join per row — so the pool
 * list stays cheap while the card stays rich (see `candidate-normalize-not-blob`).
 */
export interface CandidateListItem extends CandidateSummary {
  /** Most-recent-first employment entries for the card timeline (capped, e.g. top 2). */
  experiencePreview: ExperienceEntry[];
  /** Highest / most-recent education entry/entries for the card timeline (capped, e.g. top 1). */
  educationPreview: EducationEntry[];
  /** Total consultant touches — the "共 N 联系记录" count. */
  touchCount: number;
  /** The latest touch, for the card's footer note line. Absent when never touched. */
  latestTouch?: CandidateTouch;
}

/**
 * The FULL candidate — the lean summary PLUS the five normalized child collections.
 * Returned by the detail reads (`getCandidate` / `findCandidateByOwner`), assembled
 * by the repository from the child tables. Each collection is:
 *   · `experience` / `education` / `skills` — searchable (indexed child tables) and
 *     segment-maintained (an agent pass can rewrite one section without the rest);
 *   · `touches` / `activitySignals` — append-over-time timelines.
 */
export interface Candidate extends CandidateSummary {
  experience: ExperienceEntry[];
  education: EducationEntry[];
  skills: SkillRating[];
  /** Flagship / core projects (核心项目) — showcase entities distinct from employment. */
  projects: CandidateProject[];
  activitySignals: CandidateActivitySignal[];
  touches: CandidateTouch[];
}

// ── JobPosting (facts — the SHARED spine) ──

/** Employment arrangement. New (mock encoded this only in the salary string tail). */
export type EmploymentType = "full_time" | "part_time" | "contract" | "internship";

/**
 * A role a company is hiring for — the shared spine both surfaces browse. Kept
 * LEAN (facts only), mirroring the `Company` / `CompanyDossier` split: BD-side
 * deliverability analytics live in `JobDeliverability`, career-side fit lives in
 * `JobMatch`. Ports the mock `Job`, minus the two dossiers.
 *
 * `signalId` closes the loop back to `workbench.ts`: most postings are surfaced
 * by a Signal (mock `trace` narrates why). Company-site / job-board postings
 * carry `provenance` instead.
 */
export interface JobPosting {
  id: string;
  /** Owning company. Mock `co`. */
  companyId: string;
  title: string;
  /** Department / function. Mock `dept`. */
  department: string;
  /** Mock `loc` "上海 · 徐汇" splits into city + district. */
  city: string;
  district?: string;
  /** Pay range. Mock `salary` "60-90K × 16" → normalized. Absent when the posting omits pay. */
  salary?: SalaryRange;
  employmentType?: EmploymentType;
  /** Seniority hint, e.g. "P7" / "总监". Optional — often only in requirements text. */
  seniority?: string;
  /** 招聘要求的经验年限,如「3-5年」「10年以上」. Display facet on the list card. */
  experience?: string;
  /** Number of open headcount. Mock `hc`. */
  openings: number;

  description?: string;
  /** Mock `duties`. */
  responsibilities: string[];
  /** Mock `reqs`. */
  requirements: string[];
  /** Perks / benefits — the YC-style "Benefits" section. */
  benefits: string[];

  /** The signal that surfaced this posting, when signal-driven. */
  signalId?: string;
  /** Denormalized signal type for display / filter without loading the signal. */
  signalType?: SignalType;
  /** Why this posting surfaced — the signal-provenance narrative. Mock `trace`. */
  trace?: string;
  /** Human-readable capture origin, e.g. "企业官网 · 2 小时前抓取". Mock `source`. */
  source: string;
  sourceUrl?: string;
  /** When we captured it (ISO). Freshness derives from this. Mock `source` recency phrase. */
  discoveredAt: string;

  status: DataStatus;
  createdAt: string;
  updatedAt: string;
}

// ── JobDeliverability (BD-side dossier — workbench only) ──

/** A talent-flow edge for a job. Mock `Job.flows` [company, count]. */
export interface JobTalentFlow {
  company: string;
  count: number;
}

/** A labelled deliverability bar. Mock `Job.bars` [label, note, 0-100]. */
export interface DeliverabilityBar {
  /** e.g. "人才池密度" | "薪资竞争力" | "决策链长度" | "历史成功率". */
  label: string;
  /** Supporting note, e.g. "214 人在池" | "高于市场 15%". */
  note: string;
  /** 0-100. */
  value: number;
}

/**
 * BD-side "can we fill this?" analytics for a job — the delivery counterpart of
 * `CompanyDossier`. Read ONLY by the workbench surface; the career surface never
 * loads it. Ports the mock `Job` fields that describe fillability rather than the
 * role itself (`dScore` / `dLabel` / `pool` / `bars` / `flows`). The scored
 * candidate list is NOT stored here — it is a query over `JobMatch` for this job.
 */
export interface JobDeliverability {
  jobId: string;
  /** Deliverability score 0-100. Mock `dScore`. */
  score: number;
  /** One-line verdict, e.g. "交付难度偏高 · 建议配 2 名交付顾问". Mock `dLabel`. */
  label: string;
  /** Candidate-pool size for this role. Mock `pool`. */
  poolSize: number;
  bars: DeliverabilityBar[];
  flows: JobTalentFlow[];
  updatedAt: string;
}

// ── JobMatch (candidate ↔ job — the matching engine's output) ──

/** Async lifecycle of a match analysis. Mock computed synchronously; we make it an agent task. */
export type JobMatchStatus =
  | "pending" //  requested, not started
  | "matching" // agent analysis in flight
  | "ready"; //   analysis complete

/**
 * Career job-coach funnel phase — where the (candidate, job) coaching conversation is.
 * Drives the UI only (stage chips + the mock-interview LIVE banner); the agent's behaviour
 * comes from the per-phase skill it loads, not from this flag.
 */
export type JobCoachPhase =
  | "analysis" //  匹配分析(入口)
  | "resume" //    简历优化
  | "interview" // 面试准备
  | "mock" //      模拟面试(进行中)
  | "reviewed"; // 已复盘

/** Per-requirement verdict. Mock `MatchReq.verdict` 满足 | 待核实 | 不满足. */
export type RequirementVerdict = "met" | "partial" | "unmet";

/** One requirement, judged against the candidate with cited evidence. Mock `MatchReq`. */
export interface RequirementHit {
  /** The JD requirement line. Mock `req`. */
  requirement: string;
  verdict: RequirementVerdict;
  /** The matched keyword, if any. Mock `token`. */
  token?: string;
  /** Evidence quote from the candidate's own profile, or the reason for the gap. Mock `evidence`. */
  evidence: string;
  /** Which experience / section the evidence came from — for the "引自你的简历 · 经历①" citation. */
  evidenceSource?: string;
}

/** A gap plus how to close it. Mock `gaps` {gap, plan}; `effortWeeks` is a career-view addition. */
export interface MatchGap {
  gap: string;
  /** Concrete action to close it. Mock `plan`. */
  plan: string;
  /** Rough effort estimate in weeks — powers the career "规划" timeline. */
  effortWeeks?: number;
}

/** A scored dimension. Mock `dims` {label, value} (技能 / 行业 / 层级 / 经理偏好). */
export interface MatchDimension {
  label: string;
  /** 0-100. */
  value: number;
}

/** Pay-fit verdict. Mock `payVerdict` (在带宽内 / 超出带宽 / 低于带宽 / 上限承压) + `payNote`. */
export interface CompensationFit {
  /** Machine key; label via i18n. */
  verdict: "within" | "above" | "below" | "over_ceiling" | "unknown";
  note: string;
  candidateRange?: SalaryRange;
  jobRange?: SalaryRange;
}

/** One anticipated interview question, tailored to the candidate. Career "面试" tab. */
export interface InterviewQuestion {
  question: string;
  /** What it probes + how the candidate should approach it, e.g. "考察点：架构能力 · 你的强项". */
  angle: string;
  /** A seed for the candidate's own answer, grounded in their resume. */
  answerSeed: string;
}

/**
 * Interview preparation — a career-view section. `companyAngles` are pulled from
 * the already-enriched `CompanyDossier`, so the BD radar's research pollinates the
 * job-seeker's prep (see design note). Absent on a pure BD match.
 */
export interface InterviewPrep {
  likelyQuestions: InterviewQuestion[];
  /** Company-specific talking points sourced from the company 360 dossier. */
  companyAngles: string[];
}

/** A career-path projection — the career "规划" tab. New (no mock equivalent). */
export interface CareerPath {
  /** Ordered steps from current position to the goal; the current step and goal are flagged by index. */
  steps: string[];
  /** Index into `steps` of where the candidate is now. */
  currentIndex: number;
  note?: string;
}

/** One resume-optimization suggestion (career job-coach "简历优化" phase). */
export interface ResumeSuggestion {
  /** Stable id so an "apply" action can reference it. */
  id: string;
  /** `express` = rewrite / keyword, applyable to the resume now; `gap` = capability to acquire (turns into interview strategy). */
  kind: "express" | "gap";
  /** Which requirement / gap this addresses (ties back to the analysis). */
  target: string;
  /** Current resume wording — for an express edit's before/after. */
  before?: string;
  /** Suggested wording (express) or the advice (gap). */
  after: string;
  /** Estimated score lift if adopted — powers the "68 → 82" projection. */
  projectedLift?: number;
  /**
   * Whether this express edit is currently written into the resume. Set by `resume_apply`, cleared
   * by `resume_revert`. Makes apply/revert idempotent (a second apply is a no-op, not an error) and
   * lets `coach_get_state` report which edits are live. Absent/false = not applied. Never set on gaps.
   */
  applied?: boolean;
}

export type InterviewSessionMode = "practice" | "realistic" | "coached";
export type InterviewRoundType = "screening" | "role_specific" | "hiring_manager" | "behavioral" | "mixed";
export type InterviewQuestionSource = "prepared" | "follow_up" | "adaptive";

export interface InterviewSessionQuestion {
  id: string;
  category: string;
  question: string;
  source: InterviewQuestionSource;
  target?: string;
}

export interface InterviewTurnAssessment {
  score: number;
  strengths: string[];
  improvements: string[];
  evidence: string[];
  hintUsed?: boolean;
}

export interface InterviewSessionTurn {
  question: InterviewSessionQuestion;
  outcome: "answered" | "skipped" | "no_answer";
  answer?: string;
  assessment: InterviewTurnAssessment;
}

/** Durable state for one live interview-practice session. */
export interface InterviewSession {
  id: string;
  status: "active" | "completed";
  mode: InterviewSessionMode;
  roundType: InterviewRoundType;
  interviewerRole: string;
  difficulty: "supportive" | "standard" | "challenging";
  targetQuestionCount: number;
  pendingQuestion?: InterviewSessionQuestion;
  turns: InterviewSessionTurn[];
  startedAt: string;
  updatedAt: string;
  completedAt?: string;
}

export interface InterviewReviewDimension extends MatchDimension {
  evidence: string[];
  improvement?: string;
}

export interface InterviewQuestionReview {
  questionId: string;
  question: string;
  score: number;
  verdict: string;
  strengths: string[];
  improvements: string[];
  betterApproach?: string;
}

/** Evidence-backed review produced when an interview session finishes. */
export interface InterviewSessionReport {
  /** Overall grade, e.g. "B+". */
  grade: string;
  overallScore: number;
  /** One-line overall assessment. */
  summary: string;
  /** Per-dimension scores (0-100), e.g. 技术深度 / 结构化表达 / 数据量化. */
  dimensions: InterviewReviewDimension[];
  questionReviews: InterviewQuestionReview[];
  strengths: string[];
  risks: string[];
  /** Top things to improve — fed back into resume optimization (cross-job). */
  improvements: string[];
  nextDrills: string[];
  /** How many questions the session covered. */
  questionCount: number;
}

/**
 * One candidate-vs-job analysis — the output of the shared `match(candidateId,
 * jobId)` engine, and the record BOTH surfaces render (career expands it into
 * three tabs; BD lists one per pooled candidate). Core fields are role-neutral;
 * the career-facing (`interview` / `careerPath`) and BD-facing (`pitch` /
 * `managerFit`) sections are optional so a single record serves either surface,
 * each showing only what it needs.
 *
 * Ports the `matchProfile` return shape and lifts it to an async, cached entity.
 */
export interface JobMatch {
  id: string;
  candidateId: string;
  jobId: string;
  status: JobMatchStatus;

  /** Overall match score 0-100. Mock `total`. */
  score: number;
  /** Scored breakdown. Mock `dims`. */
  dimensions: MatchDimension[];
  /** Per-requirement verdicts with evidence. Mock `reqs`. */
  requirementHits: RequirementHit[];
  /** Why this is a good fit. Mock `reasons`. */
  strengths: string[];
  /** What's missing + how to close it. Mock `gaps`. */
  gaps: MatchGap[];
  compensationFit?: CompensationFit;

  /** One-line verdict, e.g. "强匹配 — 建议投递". */
  verdict: string;
  confidence: Confidence;

  // ── Career-facing sections (subject = the candidate themselves) ──
  interview?: InterviewPrep;
  careerPath?: CareerPath;

  // ── Career job-coach (the interactive coaching task; see JobCoachPhase) ──
  /** The coach conversation task backing this match. Reopen the job → resume it. Undefined = never coached. */
  coachTaskId?: string;
  /** Where the coaching funnel is — drives UI (stage chips / LIVE banner). */
  coachPhase?: JobCoachPhase;
  /** Resume-optimization suggestions snapshot (latest from the coach). */
  resumeSuggestions?: ResumeSuggestion[];
  /** Active or most recently completed live interview session. */
  interviewSession?: InterviewSession;
  /** Evidence-backed review from the latest completed interview session. */
  interviewSessionReport?: InterviewSessionReport;

  // ── BD-facing sections (subject = a recruiter placing this candidate) ──
  /** Hiring-manager taste fit. Mock `mgrScore` / `mgrReason`. */
  managerFit?: { score: number; reason: string };
  /** A one-liner a consultant can forward to the client. Mock `pitch`. */
  pitch?: string;

  /** Extraction / analysis provenance when produced by an agent pass. */
  provenance?: Provenance;
  createdAt: string;
  updatedAt: string;
}

/** A job-list row: the posting plus a light company summary for the card (name / 融资 / 规模 / 行业). */
export interface JobListItem {
  job: JobPosting;
  company: Company | null;
}

/** A pooled candidate scored against a job — the BD delivery view row. */
export interface ScoredCandidate {
  candidate: Candidate;
  match: JobMatch;
}

/**
 * The workbench (BD) job-detail payload: the real posting, its owning company (with 工商信息),
 * sibling openings at the same company, and the pooled candidates scored for this role.
 * Deliverability / HR-profile / pitch are NOT here yet — they need data sources that don't exist
 * (see docs/bd-workbench-data-model.md); the UI shows them as pending.
 */
export interface WorkbenchJobDetail {
  job: JobPosting;
  company: Company | null;
  siblings: JobPosting[];
  matches: ScoredCandidate[];
}

/** The career job-detail payload: the posting, the viewer's match (null before analysis), the company. */
export interface JobDetail {
  job: JobPosting;
  match: JobMatch | null;
  /** Owning company's basic info for the detail rail; null if unavailable. The full 360 is a separate fetch. */
  company: Company | null;
}

/**
 * 人才流动 — who feeds INTO a tracked company (inflow = prior employer) and where
 * its people go NEXT (outflow = next employer), derived from `candidate_experience`
 * adjacency around the anchor company. Each edge is a `TalentFlow` (adjacent
 * employer + headcount, resolved to a tracked company id when possible). Empty
 * until pooled resumes reference the anchor company.
 */
export interface CompanyTalentFlow {
  inflow: TalentFlow[];
  outflow: TalentFlow[];
}
