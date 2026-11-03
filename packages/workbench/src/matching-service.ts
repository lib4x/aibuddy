import { randomUUID } from "node:crypto";

import type {
  AdvanceInterviewSessionInput,
  Candidate,
  CandidateListItem,
  CompanyTalentFlow,
  ExtractCandidateInput,
  FinishInterviewSessionInput,
  InterviewSession,
  InterviewSessionReport,
  JobDetail,
  JobListItem,
  JobMatch,
  JobPosting,
  SaveJobMatchInput,
  ScoredCandidate,
  StartInterviewSessionInput,
  UpsertJobInput,
  WorkbenchJobDetail,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
import type { ApplyResumeSuggestionResult, JobMatchCoachPatch } from "@aibuddy/tool";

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

/**
 * A match pass that has been `matching` longer than this is orphaned: its driving task was
 * deleted / aborted / crashed (or the server restarted) before `finalizeMatch` could run, so the
 * callback-based cleanup never fired. Reads self-heal such a record to `pending` — this is the
 * time-based backstop for the fact that the in-flight flag's only other clearer is a task callback.
 */
const MATCH_STALE_MS = 5 * 60 * 1000;

/** True for a `matching` record whose pass has clearly died (no save within the TTL). */
function isStaleMatching(match: JobMatch): boolean {
  return match.status === "matching" && Date.now() - new Date(match.updatedAt).getTime() > MATCH_STALE_MS;
}

/**
 * An empty match skeleton — the fallback base when a caller needs a record and none exists yet.
 * Defaults to `pending`, NOT `matching`: `beginMatch` explicitly sets `matching` and `saveJobMatch`
 * sets `ready`, so the only paths that inherit this default are the coach fallbacks (patchCoach /
 * startInterviewSession). `pending` keeps those from minting a phantom "分析中" record that spins
 * until the 5-minute stale-heal.
 */
function emptyMatch(candidateId: string, jobId: string, now: string): JobMatch {
  return {
    id: randomUUID(),
    candidateId,
    jobId,
    status: "pending",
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

/** Map a resume-extraction result to a candidate insert. Owner + source mark it self-owned. */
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
    // Extraction leaves project sub-fields optional (lenient for the agent); normalize to the
    // strict CandidateProject shape here so the domain / DB layer sees complete rows.
    projects: input.projects?.map((p) => ({
      name: p.name,
      url: p.url,
      role: p.role,
      period: p.period ?? "",
      intro: p.intro ?? "",
      facts: p.facts ?? [],
      highlights: p.highlights ?? [],
      stack: p.stack ?? [],
    })),
    highlights: input.highlights,
    certifications: input.certifications,
    languages: input.languages,
    links: input.links,
    positioning: input.positioning,
    practices: input.practices,
    interests: input.interests,
    expectedSalary: input.expectedSalary,
    intent: input.intent ?? "medium",
    source: "self",
    status: "ready",
  };
}

/**
 * The matching / delivery side of the recruiting domain — candidate pool (incl.
 * the logged-in user's own resume), job postings, and the candidate↔job match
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
  /** Create or replace the user's own profile from a resume extraction / manual edit. */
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
  /** 人才流动 for a company — inflow (prior employers) + outflow (next employers), from resume adjacency. */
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
  /**
   * Apply one or more stored express suggestions against a single candidate snapshot, writing once.
   * Each edit needs an unambiguous source-text match; already-applied ids are idempotent no-ops.
   * Sequential + single-write so concurrent apply calls can't lose an edit.
   */
  applyResumeSuggestions(
    candidateId: string,
    jobId: string,
    suggestionIds: string[],
  ): Promise<ApplyResumeSuggestionResult[]>;
  /** Undo one applied express suggestion — restore the original text where the applied text now sits. */
  revertResumeSuggestion(
    candidateId: string,
    jobId: string,
    suggestionId: string,
  ): Promise<ApplyResumeSuggestionResult>;
  startInterviewSession(
    candidateId: string,
    jobId: string,
    input: StartInterviewSessionInput,
  ): Promise<InterviewSession>;
  advanceInterviewSession(
    candidateId: string,
    jobId: string,
    input: AdvanceInterviewSessionInput,
  ): Promise<InterviewSession>;
  finishInterviewSession(
    candidateId: string,
    jobId: string,
    input: FinishInterviewSessionInput,
  ): Promise<InterviewSessionReport>;
  /** Merge career job-coach fields (phase / resume suggestions / interview / report / taskId) onto the match. */
  patchCoach(candidateId: string, jobId: string, patch: JobMatchCoachPatch): Promise<JobMatch>;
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

  // Self-heal an orphaned `matching` flag on read: a pass stuck past the TTL (task deleted /
  // aborted / crashed) is reverted to `pending`, so the UI stops spinning and re-analysis is
  // unblocked. Time-based backstop to finalizeMatch's callback-based cleanup; a no-op otherwise.
  async function healStaleMatch(match: JobMatch | null): Promise<JobMatch | null> {
    if (!match || !isStaleMatching(match)) return match;
    const healed = await matches.upsertMatch({ ...match, status: "pending", updatedAt: new Date().toISOString() });
    log.warn("matching.match.stale_reconciled", { candidateId: match.candidateId, jobId: match.jobId });
    return healed;
  }

  function replaceOnce(value: string | undefined, before: string, after: string): { value?: string; hits: number } {
    if (!value) return { value, hits: 0 };
    const hits = value.split(before).length - 1;
    return { value: hits === 1 ? value.replace(before, after) : value, hits };
  }

  /**
   * Replace `before` with `after` at exactly one location across the candidate's résumé text fields.
   * Shared by apply (before→after) and revert (after→before). Throws if the source text is missing or
   * ambiguous, so a stale/duplicated suggestion can never silently no-op. Returns the patched fields
   * plus the location touched — the caller persists.
   */
  function editResumeText(
    candidate: Candidate,
    before: string,
    after: string,
  ): {
    summary: string;
    headline: string;
    highlights: string[];
    experience: Candidate["experience"];
    location: string;
  } {
    const locations: Array<{ location: string; patch: () => void }> = [];
    let summary = candidate.summary;
    let headline = candidate.headline;
    const highlights = [...candidate.highlights];
    const experience = candidate.experience.map((entry) => ({
      ...entry,
      projects: entry.projects ? [...entry.projects] : undefined,
    }));

    const summaryResult = replaceOnce(summary, before, after);
    if (summaryResult.hits === 1)
      locations.push({ location: "summary", patch: () => (summary = summaryResult.value ?? summary) });
    else if (summaryResult.hits > 1)
      locations.push(
        ...Array.from({ length: summaryResult.hits }, () => ({ location: "summary", patch: () => undefined })),
      );

    const headlineResult = replaceOnce(headline, before, after);
    if (headlineResult.hits === 1)
      locations.push({ location: "headline", patch: () => (headline = headlineResult.value ?? headline) });
    else if (headlineResult.hits > 1)
      locations.push(
        ...Array.from({ length: headlineResult.hits }, () => ({ location: "headline", patch: () => undefined })),
      );

    highlights.forEach((value, index) => {
      const result = replaceOnce(value, before, after);
      for (let hit = 0; hit < result.hits; hit += 1) {
        locations.push({
          location: `highlights[${index}]`,
          patch: () => (highlights[index] = result.value ?? value),
        });
      }
    });
    experience.forEach((entry, expIndex) => {
      const summaryMatch = replaceOnce(entry.summary, before, after);
      for (let hit = 0; hit < summaryMatch.hits; hit += 1) {
        locations.push({
          location: `experience[${expIndex}].summary`,
          patch: () => (entry.summary = summaryMatch.value),
        });
      }
      entry.projects?.forEach((value, projectIndex) => {
        const result = replaceOnce(value, before, after);
        for (let hit = 0; hit < result.hits; hit += 1) {
          locations.push({
            location: `experience[${expIndex}].projects[${projectIndex}]`,
            patch: () => {
              if (entry.projects) entry.projects[projectIndex] = result.value ?? value;
            },
          });
        }
      });
    });

    if (locations.length === 0) throw AppError.validation("Suggestion source text no longer exists in the resume");
    if (locations.length > 1) throw AppError.validation("Suggestion source text is ambiguous in the resume");
    locations[0].patch();
    return { summary, headline, highlights, experience, location: locations[0].location };
  }

  function gradeFor(score: number): string {
    if (score >= 90) return "A";
    if (score >= 85) return "A-";
    if (score >= 80) return "B+";
    if (score >= 75) return "B";
    if (score >= 70) return "B-";
    if (score >= 65) return "C+";
    if (score >= 60) return "C";
    return "D";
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
      const match = viewerCandidateId ? await healStaleMatch(await matches.getMatch(viewerCandidateId, jobId)) : null;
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
      // A pass is genuinely in flight — don't spawn a second task, just report state. A STALE
      // `matching` (orphaned task) is NOT in flight: fall through and restart the analysis.
      if (existing?.status === "matching" && !isStaleMatching(existing)) return { started: false, match: existing };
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

    async applyResumeSuggestions(candidateId, jobId, suggestionIds): Promise<ApplyResumeSuggestionResult[]> {
      await requireJob(jobId);
      const candidate = await requireCandidate(candidateId);
      const match = await matches.getMatch(candidateId, jobId);
      if (!match) throw AppError.notFound("Job match not found");

      // Fold every edit into one running candidate snapshot, then write ONCE — so two concurrent
      // apply calls can't each read the original and clobber the other's edit (lost update).
      let working = candidate;
      const results: ApplyResumeSuggestionResult[] = [];
      const applied = new Set<string>();
      for (const suggestionId of suggestionIds) {
        if (applied.has(suggestionId)) continue; // de-dupe repeated ids within one call
        const suggestion = match.resumeSuggestions?.find((item) => item.id === suggestionId);
        if (!suggestion) throw AppError.notFound(`Resume suggestion not found: ${suggestionId}`);
        if (suggestion.kind !== "express" || !suggestion.before) {
          throw AppError.validation("Only an express suggestion with source text can be applied");
        }
        applied.add(suggestionId);
        // Idempotent: an already-applied edit is a no-op, not a "source text no longer exists" error.
        if (suggestion.applied) {
          results.push({ suggestionId, before: suggestion.before, after: suggestion.after, location: "unchanged" });
          continue;
        }
        const edit = editResumeText(working, suggestion.before, suggestion.after);
        working = {
          ...working,
          summary: edit.summary,
          headline: edit.headline,
          highlights: edit.highlights,
          experience: edit.experience,
        };
        results.push({ suggestionId, before: suggestion.before, after: suggestion.after, location: edit.location });
      }

      await candidates.updateCandidate(candidateId, {
        summary: working.summary,
        headline: working.headline,
        highlights: working.highlights,
        experience: working.experience,
      });
      const nextSuggestions = match.resumeSuggestions?.map((s) => (applied.has(s.id) ? { ...s, applied: true } : s));
      await matches.upsertMatch({
        ...match,
        resumeSuggestions: nextSuggestions,
        coachPhase: "resume",
        updatedAt: new Date().toISOString(),
      });
      log.info("matching.coach.resume_applied", { candidateId, jobId, count: results.length });
      return results;
    },

    async revertResumeSuggestion(candidateId, jobId, suggestionId): Promise<ApplyResumeSuggestionResult> {
      await requireJob(jobId);
      const candidate = await requireCandidate(candidateId);
      const match = await matches.getMatch(candidateId, jobId);
      if (!match) throw AppError.notFound("Job match not found");
      const suggestion = match.resumeSuggestions?.find((item) => item.id === suggestionId);
      if (!suggestion) throw AppError.notFound("Resume suggestion not found");
      if (suggestion.kind !== "express" || !suggestion.before) {
        throw AppError.validation("Only an express suggestion with source text can be reverted");
      }
      // Idempotent: reverting something never applied is a no-op, not a text-search failure.
      if (!suggestion.applied) {
        return { suggestionId, before: suggestion.after, after: suggestion.before, location: "unchanged" };
      }

      // Undo is apply run backwards: restore the original `before` where the applied `after` now sits.
      const edit = editResumeText(candidate, suggestion.after, suggestion.before);
      await candidates.updateCandidate(candidateId, {
        summary: edit.summary,
        headline: edit.headline,
        highlights: edit.highlights,
        experience: edit.experience,
      });
      const nextSuggestions = match.resumeSuggestions?.map((s) =>
        s.id === suggestionId ? { ...s, applied: false } : s,
      );
      await matches.upsertMatch({ ...match, resumeSuggestions: nextSuggestions, updatedAt: new Date().toISOString() });
      log.info("matching.coach.resume_reverted", { candidateId, jobId, suggestionId, location: edit.location });
      return { suggestionId, before: suggestion.after, after: suggestion.before, location: edit.location };
    },

    async startInterviewSession(candidateId, jobId, input): Promise<InterviewSession> {
      await requireCandidate(candidateId);
      await requireJob(jobId);
      const now = new Date().toISOString();
      const base = (await matches.getMatch(candidateId, jobId)) ?? emptyMatch(candidateId, jobId, now);
      if (base.interviewSession?.status === "active" && !input.replaceActive) {
        throw AppError.validation("An interview session is already active; resume it or explicitly replace it");
      }
      const session: InterviewSession = {
        id: randomUUID(),
        status: "active",
        mode: input.mode,
        roundType: input.roundType,
        interviewerRole: input.interviewerRole,
        difficulty: input.difficulty,
        targetQuestionCount: input.targetQuestionCount,
        pendingQuestion: { id: randomUUID(), ...input.firstQuestion },
        turns: [],
        startedAt: now,
        updatedAt: now,
      };
      await matches.upsertMatch({ ...base, coachPhase: "mock", interviewSession: session, updatedAt: now });
      log.info("matching.coach.interview_session_started", { candidateId, jobId, sessionId: session.id });
      return session;
    },

    async advanceInterviewSession(candidateId, jobId, input): Promise<InterviewSession> {
      const match = await matches.getMatch(candidateId, jobId);
      const current = match?.interviewSession;
      if (!match || !current) throw AppError.notFound("Interview session not found");
      if (current.status !== "active") throw AppError.validation("Interview session is not active");
      if (!current.pendingQuestion) throw AppError.validation("Interview session has no pending question");
      if (input.outcome === "answered" && !input.answer?.trim()) {
        throw AppError.validation("An answered interview turn requires the candidate's answer");
      }
      const now = new Date().toISOString();
      const next: InterviewSession = {
        ...current,
        mode: input.mode ?? current.mode,
        difficulty: input.difficulty ?? current.difficulty,
        targetQuestionCount: input.targetQuestionCount ?? current.targetQuestionCount,
        turns: [
          ...current.turns,
          {
            question: current.pendingQuestion,
            outcome: input.outcome,
            answer: input.answer,
            assessment: input.assessment,
          },
        ],
        pendingQuestion: input.nextQuestion ? { id: randomUUID(), ...input.nextQuestion } : undefined,
        updatedAt: now,
      };
      await matches.upsertMatch({ ...match, interviewSession: next, updatedAt: now });
      log.info("matching.coach.interview_session_advanced", {
        candidateId,
        jobId,
        sessionId: next.id,
        turnCount: next.turns.length,
      });
      return next;
    },

    async finishInterviewSession(candidateId, jobId, input): Promise<InterviewSessionReport> {
      const match = await matches.getMatch(candidateId, jobId);
      const current = match?.interviewSession;
      if (!match || !current) throw AppError.notFound("Interview session not found");
      if (current.status !== "active") {
        throw AppError.validation("Interview session is already completed");
      }
      const questionIds = new Set(current.turns.map((turn) => turn.question.id));
      if (input.questionReviews.some((review) => !questionIds.has(review.questionId))) {
        throw AppError.validation("Question review references a turn outside the current interview session");
      }
      const questionCount = current.turns.filter((turn) => turn.question.source !== "follow_up").length;
      const report: InterviewSessionReport = {
        grade: gradeFor(input.overallScore),
        overallScore: input.overallScore,
        summary: input.summary,
        dimensions: input.dimensions,
        questionReviews: input.questionReviews,
        strengths: input.strengths,
        risks: input.risks,
        improvements: input.improvements,
        nextDrills: input.nextDrills,
        questionCount,
      };
      const now = new Date().toISOString();
      const completed: InterviewSession = {
        ...current,
        status: "completed",
        pendingQuestion: undefined,
        updatedAt: now,
        completedAt: now,
      };
      await matches.upsertMatch({
        ...match,
        coachPhase: "reviewed",
        interviewSession: completed,
        interviewSessionReport: report,
        updatedAt: now,
      });
      log.info("matching.coach.interview_session_finished", {
        candidateId,
        jobId,
        sessionId: completed.id,
        questionCount,
        overallScore: report.overallScore,
      });
      return report;
    },

    async patchCoach(candidateId: string, jobId: string, patch: JobMatchCoachPatch): Promise<JobMatch> {
      await requireCandidate(candidateId);
      await requireJob(jobId);
      const now = new Date().toISOString();
      const base = (await matches.getMatch(candidateId, jobId)) ?? emptyMatch(candidateId, jobId, now);
      const merged: JobMatch = { ...base, ...patch, updatedAt: now };
      const saved = await matches.upsertMatch(merged);
      log.info("matching.coach.patched", { candidateId, jobId, coachPhase: patch.coachPhase });
      return saved;
    },

    async getMatch(candidateId: string, jobId: string): Promise<JobMatch | null> {
      return healStaleMatch(await matches.getMatch(candidateId, jobId));
    },

    async listMatchesForJob(jobId: string): Promise<JobMatch[]> {
      // Heal orphaned `matching` rows so BD job-detail badges stop showing a stuck "分析中"
      // (parity with listMatchesForCandidate / getJobDetail).
      const list = await matches.listMatchesForJob(jobId);
      return Promise.all(list.map(async (m) => (await healStaleMatch(m)) ?? m));
    },

    async listMatchesForCandidate(candidateId: string): Promise<JobMatch[]> {
      const list = await matches.listMatchesForCandidate(candidateId);
      // Heal any orphaned `matching` rows so the list badges stop showing a stuck "分析中".
      return Promise.all(list.map(async (m) => (await healStaleMatch(m)) ?? m));
    },
  };
}
