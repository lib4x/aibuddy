import { randomUUID } from "node:crypto";

import type {
  Candidate,
  CandidateListItem,
  CompanyTalentFlow,
  ExtractCandidateInput,
  JobDetail,
  JobListItem,
  JobMatch,
  JobPosting,
  SaveJobMatchInput,
  ScoredCandidate,
  UpsertJobInput,
  WorkbenchJobDetail,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

import type {
  CandidateRepository,
  CandidateSearchFilter,
  CompanyLookup,
  JobMatchRepository,
  JobRepository,
  NewCandidateData,
} from "./matching-repository";

const log = getLogger("matching-service");

export interface MatchingDeps {
  candidates: CandidateRepository;
  jobs: JobRepository;
  matches: JobMatchRepository;
  /** Optional company lookup — when provided, the job detail carries the owning company's basic info. */
  companies?: CompanyLookup;
}

/** A pending/in-flight match with everything empty — begin creates it, save fills it. */
function emptyMatch(candidateId: string, jobId: string, now: string): JobMatch {
  return {
    id: randomUUID(),
    candidateId,
    jobId,
    status: "matching",
    score: 0,
    dimensions: [],
    requirementHits: [],
    strengths: [],
    gaps: [],
    verdict: "",
    confidence: "low",
    createdAt: now,
    updatedAt: now,
  };
}

/** Map a résumé-extraction result to a candidate insert. Owner + source mark it self-owned. */
function toSelfCandidate(userId: string, input: ExtractCandidateInput): NewCandidateData {
  return {
    ownerUserId: userId,
    name: input.name,
    headline: input.headline,
    currentCompany: input.currentCompany,
    gender: input.gender,
    age: input.age,
    city: input.city,
    years: input.years,
    func: input.func,
    industry: input.industry,
    phone: input.phone,
    email: input.email,
    wechat: input.wechat,
    summary: input.summary,
    experience: input.experience,
    education: input.education,
    skills: input.skills,
    highlights: input.highlights,
    certifications: input.certifications,
    languages: input.languages,
    expectedSalary: input.expectedSalary,
    intent: input.intent ?? "medium",
    source: "self",
    status: "ready",
  };
}

/**
 * The matching / delivery side of the recruiting domain — candidate pool (incl.
 * the logged-in user's own résumé), job postings, and the candidate↔job match
 * engine. Dual of `WorkbenchService`.
 *
 * The match lifecycle mirrors company enrichment exactly: `beginMatch` guards a
 * single in-flight analysis and flips the record to `matching`; an agent pass
 * then calls `saveJobMatch`; the client polls until `ready`. One
 * `match(candidateId, jobId)` engine serves career (the caller's own candidate),
 * BD delivery (a pooled candidate), and coaching (any candidate) alike — the
 * surface differs only in WHICH candidate id it passes and which sections it reads.
 */
export interface MatchingService {
  // ── Candidate (career anchor + BD pool) ──
  /** The logged-in user's own profile, or null if they haven't created one yet. */
  getMyCandidate(userId: string): Promise<Candidate | null>;
  /** Create or replace the user's own profile from a résumé extraction / manual edit. */
  saveMyCandidate(userId: string, input: ExtractCandidateInput): Promise<Candidate>;
  getCandidate(candidateId: string): Promise<Candidate>;
  /** Talent-pool list rows (summary + capped experience/education/touch preview). */
  listCandidates(): Promise<CandidateListItem[]>;
  /** Faceted talent search — by skill / past employer / school / tag / cert / language / scalars. */
  searchCandidates(filter: CandidateSearchFilter): Promise<CandidateListItem[]>;

  // ── Job posting (shared spine) ──
  /** Browsable jobs, each with a light company summary for the list card. */
  listJobs(): Promise<JobListItem[]>;
  /** Real job postings for one company — the 招聘信息 on the workbench 360. */
  listJobsByCompany(companyId: string): Promise<JobPosting[]>;
  /** BD job detail: posting + owning company + sibling openings + pooled candidates scored for it. */
  getWorkbenchJobDetail(jobId: string): Promise<WorkbenchJobDetail>;
  /** 人才流动 for a company — inflow (prior employers) + outflow (next employers), from résumé adjacency. */
  getTalentFlow(companyId: string): Promise<CompanyTalentFlow>;
  /** The career job-detail payload: the posting + the viewer's match (null before analysis). */
  getJobDetail(jobId: string, viewerCandidateId?: string): Promise<JobDetail>;
  /** Create (no id) or update (with id) a posting — the ingestion primitive the agent calls. */
  upsertJob(input: UpsertJobInput): Promise<JobPosting>;

  // ── Match lifecycle (mirrors enrichment) ──
  /**
   * Mark a (candidate, job) match `matching` so the UI shows "分析中" and a second
   * trigger is a no-op while a pass is in flight. Idempotent: `started: false` when
   * one is already running. Creates a pending record if none exists.
   */
  beginMatch(candidateId: string, jobId: string): Promise<{ started: boolean; match: JobMatch }>;
  /** Clear a stuck `matching` flag when the pass ended without calling `saveJobMatch`. */
  finalizeMatch(candidateId: string, jobId: string): Promise<void>;
  /** Save an agent's match analysis — merges into the record and flips it to `ready`. */
  saveJobMatch(input: SaveJobMatchInput): Promise<JobMatch>;
  getMatch(candidateId: string, jobId: string): Promise<JobMatch | null>;
  /** BD delivery: pooled candidates scored for one job. */
  listMatchesForJob(jobId: string): Promise<JobMatch[]>;
  /** Career: my matches across jobs. */
  listMatchesForCandidate(candidateId: string): Promise<JobMatch[]>;
}

export function createMatchingService(deps: MatchingDeps): MatchingService {
  const { candidates, jobs, matches, companies } = deps;

  async function requireCandidate(candidateId: string): Promise<Candidate> {
    const candidate = await candidates.getCandidate(candidateId);
    if (!candidate) throw AppError.notFound("Candidate not found");
    return candidate;
  }

  async function requireJob(jobId: string): Promise<JobPosting> {
    const job = await jobs.getJob(jobId);
    if (!job) throw AppError.notFound("Job not found");
    return job;
  }

  return {
    async getMyCandidate(userId: string): Promise<Candidate | null> {
      return candidates.findCandidateByOwner(userId);
    },

    async saveMyCandidate(userId: string, input: ExtractCandidateInput): Promise<Candidate> {
      const existing = await candidates.findCandidateByOwner(userId);
      if (existing) {
        const updated = await candidates.updateCandidate(existing.id, toSelfCandidate(userId, input));
        log.info("matching.candidate.updated", { candidateId: existing.id, userId });
        return updated;
      }
      const created = await candidates.createCandidate(toSelfCandidate(userId, input));
      log.info("matching.candidate.created", { candidateId: created.id, userId });
      return created;
    },

    async getCandidate(candidateId: string): Promise<Candidate> {
      return requireCandidate(candidateId);
    },

    async listCandidates(): Promise<CandidateListItem[]> {
      return candidates.listCandidates();
    },

    async searchCandidates(filter: CandidateSearchFilter): Promise<CandidateListItem[]> {
      return candidates.searchCandidates(filter);
    },

    async listJobs(): Promise<JobListItem[]> {
      const list = await jobs.listJobs();
      if (!companies) return list.map((job) => ({ job, company: null }));
      // One company fetch per distinct id (汇川 appears twice); attach the brief to each posting.
      const ids = [...new Set(list.map((j) => j.companyId))];
      const pairs = await Promise.all(ids.map(async (id) => [id, await companies.getCompany(id)] as const));
      const byId = new Map(pairs);
      return list.map((job) => ({ job, company: byId.get(job.companyId) ?? null }));
    },

    async listJobsByCompany(companyId: string): Promise<JobPosting[]> {
      return jobs.listJobsByCompany(companyId);
    },

    async getWorkbenchJobDetail(jobId: string): Promise<WorkbenchJobDetail> {
      const job = await requireJob(jobId);
      const company = companies ? await companies.getCompany(job.companyId) : null;
      const siblings = (await jobs.listJobsByCompany(job.companyId)).filter((j) => j.id !== jobId);
      const matchRows = await matches.listMatchesForJob(jobId);
      const scored = (
        await Promise.all(
          matchRows.map(async (m): Promise<ScoredCandidate | null> => {
            const candidate = await candidates.getCandidate(m.candidateId);
            return candidate ? { candidate, match: m } : null;
          }),
        )
      ).filter((x): x is ScoredCandidate => x !== null);
      return { job, company, siblings, matches: scored };
    },

    async getTalentFlow(companyId: string): Promise<CompanyTalentFlow> {
      return candidates.getTalentFlow(companyId);
    },

    async getJobDetail(jobId: string, viewerCandidateId?: string): Promise<JobDetail> {
      const job = await requireJob(jobId);
      const match = viewerCandidateId ? await matches.getMatch(viewerCandidateId, jobId) : null;
      const company = companies ? await companies.getCompany(job.companyId) : null;
      return { job, match, company };
    },

    async upsertJob(input: UpsertJobInput): Promise<JobPosting> {
      const { id, ...fields } = input;
      if (id) {
        const existing = await jobs.getJob(id);
        if (!existing) throw AppError.notFound("Job not found");
        const updated = await jobs.updateJob(id, fields);
        log.info("matching.job.updated", { jobId: id });
        return updated;
      }
      const created = await jobs.createJob({ ...fields, status: "needs_review" });
      log.info("matching.job.created", { jobId: created.id, companyId: created.companyId });
      return created;
    },

    async beginMatch(candidateId: string, jobId: string): Promise<{ started: boolean; match: JobMatch }> {
      await requireCandidate(candidateId);
      await requireJob(jobId);
      const existing = await matches.getMatch(candidateId, jobId);
      // A pass is already in flight — don't spawn a second task, just report state.
      if (existing?.status === "matching") return { started: false, match: existing };
      const now = new Date().toISOString();
      const base = existing ?? emptyMatch(candidateId, jobId, now);
      const match: JobMatch = { ...base, status: "matching", updatedAt: now };
      const saved = await matches.upsertMatch(match);
      log.info("matching.match.started", { candidateId, jobId });
      return { started: true, match: saved };
    },

    async finalizeMatch(candidateId: string, jobId: string): Promise<void> {
      const existing = await matches.getMatch(candidateId, jobId);
      // saveJobMatch already moved it off `matching` (→ `ready`) on success — nothing to do.
      if (existing?.status !== "matching") return;
      // The pass ended WITHOUT saving (agent error / tool not in loadout / no output).
      // Revert to `pending` — NOT `ready` — so the UI shows the retryable "生成分析" prompt
      // instead of a false, empty "analysed" state. (Mirrors finalizeEnrichment using a
      // non-success status, not a fake-complete one.)
      await matches.upsertMatch({ ...existing, status: "pending", updatedAt: new Date().toISOString() });
      log.warn("matching.match.finalized_without_save", { candidateId, jobId });
    },

    async saveJobMatch(input: SaveJobMatchInput): Promise<JobMatch> {
      const { candidateId, jobId } = input;
      if (!candidateId || !jobId) throw AppError.validation("candidateId and jobId are required");
      await requireCandidate(candidateId);
      await requireJob(jobId);

      const now = new Date().toISOString();
      const base = (await matches.getMatch(candidateId, jobId)) ?? emptyMatch(candidateId, jobId, now);
      const merged: JobMatch = {
        ...base,
        candidateId,
        jobId,
        status: "ready",
        score: input.score,
        dimensions: input.dimensions,
        requirementHits: input.requirementHits,
        strengths: input.strengths,
        gaps: input.gaps,
        compensationFit: input.compensationFit ?? base.compensationFit,
        verdict: input.verdict,
        confidence: input.confidence,
        interview: input.interview ?? base.interview,
        careerPath: input.careerPath ?? base.careerPath,
        managerFit: input.managerFit ?? base.managerFit,
        pitch: input.pitch ?? base.pitch,
        updatedAt: now,
      };
      const saved = await matches.upsertMatch(merged);
      log.info("matching.match.saved", { candidateId, jobId, score: input.score });
      return saved;
    },

    async getMatch(candidateId: string, jobId: string): Promise<JobMatch | null> {
      return matches.getMatch(candidateId, jobId);
    },

    async listMatchesForJob(jobId: string): Promise<JobMatch[]> {
      return matches.listMatchesForJob(jobId);
    },

    async listMatchesForCandidate(candidateId: string): Promise<JobMatch[]> {
      return matches.listMatchesForCandidate(candidateId);
    },
  };
}
