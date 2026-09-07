import { and, asc, desc, eq, exists, gte, inArray, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import type {
  Candidate,
  CandidateListItem,
  CompanyTalentFlow,
  JobMatch,
  JobPosting,
  TalentFlow,
} from "@aibuddy/common";
import type {
  CandidateRepository,
  CandidateSearchFilter,
  JobMatchRepository,
  JobRepository,
  NewCandidateData,
  NewJobData,
  UpdateCandidatePatch,
  UpdateJobPatch,
} from "@aibuddy/workbench";

import type { Database } from "@/db";
import {
  candidate,
  candidateActivitySignal,
  candidateEducation,
  candidateExperience,
  candidateProject,
  candidateSkill,
  candidateTouch,
  jobMatch,
  jobPosting,
} from "@/db/schemas";
import {
  toCandidate,
  toCandidateActivitySignal,
  toCandidateListItem,
  toCandidateTouch,
  toCandidateUpdate,
  toEducationEntry,
  toEducationRows,
  toExperienceEntry,
  toExperienceRows,
  toJob,
  toJobMatch,
  toJobUpdate,
  toNewCandidate,
  toNewJob,
  toNewJobMatch,
  toProject,
  toProjectRows,
  toSkillRating,
  toSkillRows,
} from "@/mappers/talent-mapper";

type CandidateRow = typeof candidate.$inferSelect;

/** jsonb containment predicate: `column @> ["value"]` — GIN-indexed facet search. */
function containsFacet(column: AnyPgColumn, value: string): SQL {
  return sql`${column} @> ${JSON.stringify([value])}::jsonb`;
}

/** Group rows by a derived key, preserving input order within each group. */
function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const map = new Map<K, T[]>();
  for (const item of items) {
    const k = key(item);
    const arr = map.get(k);
    if (arr) arr.push(item);
    else map.set(k, [item]);
  }
  return map;
}

/** How many child rows the list-card timeline previews (most-recent-first by ordinal). */
const EXPERIENCE_PREVIEW_CAP = 2;
const EDUCATION_PREVIEW_CAP = 1;

export function createCandidateRepository(db: Database): CandidateRepository {
  /** Read the five normalized child collections and compose the full Candidate. */
  async function assembleFromRow(row: CandidateRow): Promise<Candidate> {
    const [experience, education, skills, projects, touches, activitySignals] = await Promise.all([
      db
        .select()
        .from(candidateExperience)
        .where(eq(candidateExperience.candidateId, row.id))
        .orderBy(asc(candidateExperience.ordinal)),
      db
        .select()
        .from(candidateEducation)
        .where(eq(candidateEducation.candidateId, row.id))
        .orderBy(asc(candidateEducation.ordinal)),
      db
        .select()
        .from(candidateSkill)
        .where(eq(candidateSkill.candidateId, row.id))
        .orderBy(asc(candidateSkill.ordinal)),
      db
        .select()
        .from(candidateProject)
        .where(eq(candidateProject.candidateId, row.id))
        .orderBy(asc(candidateProject.ordinal)),
      db
        .select()
        .from(candidateTouch)
        .where(eq(candidateTouch.candidateId, row.id))
        .orderBy(asc(candidateTouch.ordinal)),
      db
        .select()
        .from(candidateActivitySignal)
        .where(eq(candidateActivitySignal.candidateId, row.id))
        .orderBy(asc(candidateActivitySignal.ordinal)),
    ]);
    return toCandidate(row, {
      experience: experience.map(toExperienceEntry),
      education: education.map(toEducationEntry),
      skills: skills.map(toSkillRating),
      projects: projects.map(toProject),
      touches: touches.map(toCandidateTouch),
      activitySignals: activitySignals.map(toCandidateActivitySignal),
    });
  }

  /**
   * Attach the capped child-collection preview each pool row needs (top experience/
   * education for the card timeline + touch count/latest). One batched read per
   * collection over the whole row set — never an N+1, never a full per-row join —
   * then capped/grouped in memory. Bounded by the pool size the caller already
   * fetched, so it scales with the visible list, not the whole child tables.
   */
  async function attachPreviews(rows: CandidateRow[]): Promise<CandidateListItem[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const [expRows, eduRows, touchRows] = await Promise.all([
      db
        .select()
        .from(candidateExperience)
        .where(inArray(candidateExperience.candidateId, ids))
        .orderBy(asc(candidateExperience.candidateId), asc(candidateExperience.ordinal)),
      db
        .select()
        .from(candidateEducation)
        .where(inArray(candidateEducation.candidateId, ids))
        .orderBy(asc(candidateEducation.candidateId), asc(candidateEducation.ordinal)),
      db
        .select()
        .from(candidateTouch)
        .where(inArray(candidateTouch.candidateId, ids))
        .orderBy(asc(candidateTouch.candidateId), asc(candidateTouch.ordinal)),
    ]);
    const expBy = groupBy(expRows, (r) => r.candidateId);
    const eduBy = groupBy(eduRows, (r) => r.candidateId);
    const touchBy = groupBy(touchRows, (r) => r.candidateId);
    return rows.map((row) => {
      // ordinal 0 = most recent (resume order) → slice the head for the preview.
      const touches = touchBy.get(row.id) ?? [];
      return toCandidateListItem(row, {
        experiencePreview: (expBy.get(row.id) ?? []).slice(0, EXPERIENCE_PREVIEW_CAP).map(toExperienceEntry),
        educationPreview: (eduBy.get(row.id) ?? []).slice(0, EDUCATION_PREVIEW_CAP).map(toEducationEntry),
        touchCount: touches.length,
        latestTouch: touches.length ? toCandidateTouch(touches[0]) : undefined,
      });
    });
  }

  return {
    async listCandidates(): Promise<CandidateListItem[]> {
      const rows = await db.select().from(candidate).orderBy(desc(candidate.updatedAt));
      return attachPreviews(rows);
    },

    async searchCandidates(filter: CandidateSearchFilter): Promise<CandidateListItem[]> {
      const conds: SQL[] = [];
      if (filter.func) conds.push(eq(candidate.func, filter.func));
      if (filter.city) conds.push(eq(candidate.city, filter.city));
      if (filter.industry) conds.push(eq(candidate.industry, filter.industry));
      if (filter.intent) conds.push(eq(candidate.intent, filter.intent));
      if (filter.status) conds.push(eq(candidate.status, filter.status));
      if (filter.minYears !== undefined) conds.push(gte(candidate.years, filter.minYears));
      if (filter.tag) conds.push(containsFacet(candidate.tags, filter.tag));
      if (filter.certification) conds.push(containsFacet(candidate.certifications, filter.certification));
      if (filter.language) conds.push(containsFacet(candidate.languages, filter.language));
      // Child-table facets via EXISTS — index-backed, no row fan-out.
      if (filter.skill) {
        const skillConds = [eq(candidateSkill.candidateId, candidate.id), eq(candidateSkill.name, filter.skill)];
        if (filter.minSkillLevel !== undefined) skillConds.push(gte(candidateSkill.level, filter.minSkillLevel));
        conds.push(
          exists(
            db
              .select({ x: sql`1` })
              .from(candidateSkill)
              .where(and(...skillConds)),
          ),
        );
      }
      if (filter.pastCompanyId) {
        conds.push(
          exists(
            db
              .select({ x: sql`1` })
              .from(candidateExperience)
              .where(
                and(
                  eq(candidateExperience.candidateId, candidate.id),
                  eq(candidateExperience.companyId, filter.pastCompanyId),
                ),
              ),
          ),
        );
      }
      if (filter.school) {
        conds.push(
          exists(
            db
              .select({ x: sql`1` })
              .from(candidateEducation)
              .where(
                and(eq(candidateEducation.candidateId, candidate.id), eq(candidateEducation.school, filter.school)),
              ),
          ),
        );
      }
      const rows = await db
        .select()
        .from(candidate)
        .where(conds.length ? and(...conds) : undefined)
        .orderBy(desc(candidate.updatedAt));
      return attachPreviews(rows);
    },

    async getCandidate(candidateId: string): Promise<Candidate | null> {
      const [row] = await db.select().from(candidate).where(eq(candidate.id, candidateId)).limit(1);
      return row ? assembleFromRow(row) : null;
    },

    async findCandidateByOwner(ownerUserId: string): Promise<Candidate | null> {
      const [row] = await db.select().from(candidate).where(eq(candidate.ownerUserId, ownerUserId)).limit(1);
      return row ? assembleFromRow(row) : null;
    },

    async createCandidate(data: NewCandidateData): Promise<Candidate> {
      const row = await db.transaction(async (tx) => {
        const [created] = await tx.insert(candidate).values(toNewCandidate(data)).returning();
        if (data.experience?.length)
          await tx.insert(candidateExperience).values(toExperienceRows(created.id, data.experience));
        if (data.education?.length)
          await tx.insert(candidateEducation).values(toEducationRows(created.id, data.education));
        if (data.skills?.length) await tx.insert(candidateSkill).values(toSkillRows(created.id, data.skills));
        if (data.projects?.length) await tx.insert(candidateProject).values(toProjectRows(created.id, data.projects));
        return created;
      });
      return assembleFromRow(row);
    },

    async updateCandidate(candidateId: string, patch: UpdateCandidatePatch): Promise<Candidate> {
      const row = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(candidate)
          .set(toCandidateUpdate(patch))
          .where(eq(candidate.id, candidateId))
          .returning();
        // Segmented maintenance: replace only the child collections the patch carries.
        if (patch.experience !== undefined) {
          await tx.delete(candidateExperience).where(eq(candidateExperience.candidateId, candidateId));
          if (patch.experience.length)
            await tx.insert(candidateExperience).values(toExperienceRows(candidateId, patch.experience));
        }
        if (patch.education !== undefined) {
          await tx.delete(candidateEducation).where(eq(candidateEducation.candidateId, candidateId));
          if (patch.education.length)
            await tx.insert(candidateEducation).values(toEducationRows(candidateId, patch.education));
        }
        if (patch.skills !== undefined) {
          await tx.delete(candidateSkill).where(eq(candidateSkill.candidateId, candidateId));
          if (patch.skills.length) await tx.insert(candidateSkill).values(toSkillRows(candidateId, patch.skills));
        }
        if (patch.projects !== undefined) {
          await tx.delete(candidateProject).where(eq(candidateProject.candidateId, candidateId));
          if (patch.projects.length)
            await tx.insert(candidateProject).values(toProjectRows(candidateId, patch.projects));
        }
        return updated;
      });
      return assembleFromRow(row);
    },

    async getTalentFlow(companyId: string): Promise<CompanyTalentFlow> {
      // Resumes are stored newest-first (ordinal 0 = current job). Around an anchor
      // row (company_id = X): the SMALLER ordinal (LAG) is the NEWER employer — where
      // the person went after X (outflow); the LARGER ordinal (LEAD) is the OLDER
      // employer — where they came from before X (inflow). One pass, windowed per
      // candidate; grouped + capped per direction.
      const rows = await db.execute<{
        dir: "inflow" | "outflow";
        company: string;
        company_id: string | null;
        cnt: number;
      }>(sql`
        WITH ex AS (
          SELECT
            ${candidateExperience.companyId} AS anchor_id,
            LAG(${candidateExperience.company})    OVER w AS next_company,
            LAG(${candidateExperience.companyId})  OVER w AS next_company_id,
            LEAD(${candidateExperience.company})   OVER w AS prev_company,
            LEAD(${candidateExperience.companyId}) OVER w AS prev_company_id
          FROM ${candidateExperience}
          WINDOW w AS (
            PARTITION BY ${candidateExperience.candidateId}
            ORDER BY ${candidateExperience.ordinal}
          )
        )
        SELECT 'inflow' AS dir, prev_company AS company, prev_company_id AS company_id, COUNT(*)::int AS cnt
          FROM ex WHERE anchor_id = ${companyId} AND prev_company IS NOT NULL AND prev_company <> ''
          GROUP BY prev_company, prev_company_id
        UNION ALL
        SELECT 'outflow' AS dir, next_company AS company, next_company_id AS company_id, COUNT(*)::int AS cnt
          FROM ex WHERE anchor_id = ${companyId} AND next_company IS NOT NULL AND next_company <> ''
          GROUP BY next_company, next_company_id
        ORDER BY cnt DESC
      `);
      const edges = (dir: "inflow" | "outflow"): TalentFlow[] =>
        rows
          .filter((r) => r.dir === dir)
          .slice(0, 8)
          .map((r) => ({ company: r.company, companyId: r.company_id, count: r.cnt }));
      return { inflow: edges("inflow"), outflow: edges("outflow") };
    },
  };
}

export function createJobRepository(db: Database): JobRepository {
  return {
    async listJobs(): Promise<JobPosting[]> {
      const rows = await db.select().from(jobPosting).orderBy(desc(jobPosting.discoveredAt));
      return rows.map(toJob);
    },

    async getJob(jobId: string): Promise<JobPosting | null> {
      const [row] = await db.select().from(jobPosting).where(eq(jobPosting.id, jobId)).limit(1);
      return row ? toJob(row) : null;
    },

    async listJobsByCompany(companyId: string): Promise<JobPosting[]> {
      const rows = await db
        .select()
        .from(jobPosting)
        .where(eq(jobPosting.companyId, companyId))
        .orderBy(desc(jobPosting.discoveredAt));
      return rows.map(toJob);
    },

    async createJob(data: NewJobData): Promise<JobPosting> {
      const [row] = await db.insert(jobPosting).values(toNewJob(data)).returning();
      return toJob(row);
    },

    async updateJob(jobId: string, patch: UpdateJobPatch): Promise<JobPosting> {
      const [row] = await db.update(jobPosting).set(toJobUpdate(patch)).where(eq(jobPosting.id, jobId)).returning();
      return toJob(row);
    },
  };
}

export function createJobMatchRepository(db: Database): JobMatchRepository {
  return {
    async getMatch(candidateId: string, jobId: string): Promise<JobMatch | null> {
      const [row] = await db
        .select()
        .from(jobMatch)
        .where(and(eq(jobMatch.candidateId, candidateId), eq(jobMatch.jobId, jobId)))
        .limit(1);
      return row ? toJobMatch(row) : null;
    },

    async listMatchesForJob(jobId: string): Promise<JobMatch[]> {
      const rows = await db.select().from(jobMatch).where(eq(jobMatch.jobId, jobId)).orderBy(desc(jobMatch.score));
      return rows.map(toJobMatch);
    },

    async listMatchesForCandidate(candidateId: string): Promise<JobMatch[]> {
      const rows = await db
        .select()
        .from(jobMatch)
        .where(eq(jobMatch.candidateId, candidateId))
        .orderBy(desc(jobMatch.updatedAt));
      return rows.map(toJobMatch);
    },

    async upsertMatch(match: JobMatch): Promise<JobMatch> {
      const row = toNewJobMatch(match);
      const [saved] = await db
        .insert(jobMatch)
        .values(row)
        .onConflictDoUpdate({
          target: [jobMatch.candidateId, jobMatch.jobId],
          // Keep the existing id + createdAt; refresh the analysis columns + blob.
          set: {
            status: row.status,
            score: row.score,
            confidence: row.confidence,
            verdict: row.verdict,
            data: row.data,
            coachTaskId: row.coachTaskId,
            updatedAt: row.updatedAt,
          },
        })
        .returning();
      return toJobMatch(saved);
    },
  };
}
