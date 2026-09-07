import type {
  Candidate,
  CandidateListItem,
  CandidateSource,
  CandidateStatus,
  Company,
  CompanyTalentFlow,
  DataStatus,
  EmploymentType,
  IntentLevel,
  JobMatch,
  JobPosting,
  SalaryRange,
  SignalType,
} from "@aibuddy/common";

/**
 * Data access for the matching / delivery side of the recruiting domain —
 * candidates (the talent pool, incl. self-owned resumes), job postings, and the
 * candidate↔job matches. Dual of `workbench-repository.ts` (companies / signals /
 * opportunities).
 *
 * Same discipline: the repos stay dumb. Resume extraction, entity resolution,
 * the match lifecycle guard, and scoring are the service's job.
 */

// ── Candidate ──

/** Insert shape for a candidate. `name` required; a self-owned row carries `ownerUserId`. */
export interface NewCandidateData {
  ownerUserId?: string;
  name: string;
  headline?: string;
  currentCompany?: string;
  currentCompanyId?: string;
  gender?: Candidate["gender"];
  age?: number;
  city?: string;
  years?: number;
  func?: string;
  industry?: string;
  phone?: string;
  email?: string;
  wechat?: string;
  summary?: string;
  /** AI-generated one-paragraph portrait (synthesized, not candidate-authored). */
  aiPortrait?: string;
  experience?: Candidate["experience"];
  education?: Candidate["education"];
  skills?: Candidate["skills"];
  /** Flagship / core projects (核心项目) — showcase entities distinct from employment. */
  projects?: Candidate["projects"];
  skillsInferred?: boolean;
  highlights?: string[];
  certifications?: string[];
  languages?: string[];
  /** Contact / social / portfolio links (GitHub, personal site). */
  links?: Candidate["links"];
  /** 能力定位 — 核心优势 / 能解决的问题. */
  positioning?: Candidate["positioning"];
  /** AI-Native / engineering-practice methodology blocks (研发实践). */
  practices?: Candidate["practices"];
  /** Personal interests. */
  interests?: string[];
  currentComp?: SalaryRange;
  expectedSalary?: SalaryRange;
  /** 0-100 market percentile the candidate sits at. */
  marketPct?: number;
  /** 0-100 self-rated percentile of the salary expectation vs peers. */
  expectationPct?: number;
  intent?: Candidate["intent"];
  intentNote?: string;
  tags?: string[];
  /** Risk / watch-out notes surfaced for the BD side. */
  risks?: string[];
  source?: CandidateSource;
  sourceNote?: string;
  status?: CandidateStatus;
}

/** Patch for an existing candidate. Only listed fields are written. */
export type UpdateCandidatePatch = Partial<NewCandidateData>;

/**
 * Faceted talent-pool search. Every field is optional and AND-combined. Main-row
 * scalars (`func`/`city`/…) hit btree indexes; `tag`/`certification`/`language`
 * hit the jsonb GIN indexes (containment); `skill`/`pastCompanyId`/`school` hit
 * the indexed child tables via EXISTS. Returns list rows (summary + capped
 * preview) — the search surface never needs the full assembled candidate.
 */
export interface CandidateSearchFilter {
  func?: string;
  city?: string;
  industry?: string;
  intent?: IntentLevel;
  status?: CandidateStatus;
  /** Minimum years of experience (inclusive). */
  minYears?: number;
  /** Has a skill with this exact name … */
  skill?: string;
  /** … at or above this proficiency (0-100). Requires `skill`. */
  minSkillLevel?: number;
  /** Has an experience entry tagged to this tracked company id (简历反推的边). */
  pastCompanyId?: string;
  /** Graduated from this school. */
  school?: string;
  /** Carries this tag (jsonb containment). */
  tag?: string;
  /** Holds this certification (jsonb containment). */
  certification?: string;
  /** Speaks this language (jsonb containment). */
  language?: string;
}

export interface CandidateRepository {
  /**
   * Talent-pool list rows: the lean main row + a capped child-collection preview
   * (top experience/education, touch count + latest) assembled with one batched
   * read per collection — never an N+1 nor a full per-row join.
   */
  listCandidates(): Promise<CandidateListItem[]>;
  /** Faceted talent search over indexed columns / child tables — returns list rows with the same preview. */
  searchCandidates(filter: CandidateSearchFilter): Promise<CandidateListItem[]>;
  /** Full candidate assembled from the child tables (detail view). */
  getCandidate(candidateId: string): Promise<Candidate | null>;
  /** The self-owned row for a platform user — the career-view anchor (full). */
  findCandidateByOwner(ownerUserId: string): Promise<Candidate | null>;
  createCandidate(data: NewCandidateData): Promise<Candidate>;
  updateCandidate(candidateId: string, patch: UpdateCandidatePatch): Promise<Candidate>;
  /**
   * 人才流动 for a tracked company — inflow (prior employers) + outflow (next
   * employers), derived from `candidate_experience` adjacency. Each edge is
   * capped and sorted by headcount descending. Empty until pooled resumes
   * carry an experience row linked to `companyId`.
   */
  getTalentFlow(companyId: string): Promise<CompanyTalentFlow>;
}

// ── Job posting ──

/** Insert shape for a job posting. `companyId` + `title` required. */
export interface NewJobData {
  companyId: string;
  title: string;
  department?: string;
  city?: string;
  district?: string;
  salary?: SalaryRange;
  employmentType?: EmploymentType;
  seniority?: string;
  experience?: string;
  openings?: number;
  description?: string;
  responsibilities?: string[];
  requirements?: string[];
  benefits?: string[];
  signalId?: string;
  signalType?: SignalType;
  trace?: string;
  source: string;
  sourceUrl?: string;
  status?: DataStatus;
}

export type UpdateJobPatch = Partial<NewJobData>;

export interface JobRepository {
  listJobs(): Promise<JobPosting[]>;
  getJob(jobId: string): Promise<JobPosting | null>;
  listJobsByCompany(companyId: string): Promise<JobPosting[]>;
  createJob(data: NewJobData): Promise<JobPosting>;
  updateJob(jobId: string, patch: UpdateJobPatch): Promise<JobPosting>;
}

// ── Job match (keyed by the candidate↔job pair) ──

/**
 * Narrow read port for a job's owning company — lets the career job-detail attach
 * basic company info without depending on the whole workbench repository. The
 * server's `WorkbenchRepository` satisfies it structurally.
 */
export interface CompanyLookup {
  getCompany(companyId: string): Promise<Company | null>;
}

export interface JobMatchRepository {
  /** The one match for a pair, if analysed. */
  getMatch(candidateId: string, jobId: string): Promise<JobMatch | null>;
  /** All matches for a job — the BD delivery view (pooled candidates scored for this role). */
  listMatchesForJob(jobId: string): Promise<JobMatch[]>;
  /** All matches for a candidate — the career view (my matches across jobs). */
  listMatchesForCandidate(candidateId: string): Promise<JobMatch[]>;
  /** Insert-or-replace, keyed by (candidateId, jobId). Mirrors `upsertDossier`. */
  upsertMatch(match: JobMatch): Promise<JobMatch>;
}
