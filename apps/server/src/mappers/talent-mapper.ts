import type {
  Candidate,
  CandidateActivitySignal,
  CandidateLink,
  CandidateListItem,
  CandidateProject,
  CandidateSource,
  CandidateStatus,
  CandidateSummary,
  CandidateTouch,
  Confidence,
  CulturePreference,
  DataStatus,
  EducationEntry,
  EmploymentType,
  EngineeringPractice,
  ExperienceEntry,
  IntentLevel,
  InterviewSessionReport,
  JobMatch,
  JobMatchStatus,
  JobPosting,
  LabeledText,
  SalaryRange,
  SignalType,
  SkillRating,
} from "@aibuddy/common";
import type { NewCandidateData, NewJobData, UpdateCandidatePatch, UpdateJobPatch } from "@aibuddy/workbench";

import type {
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

type CandidateRow = typeof candidate.$inferSelect;
type ExperienceRow = typeof candidateExperience.$inferSelect;
type EducationRow = typeof candidateEducation.$inferSelect;
type SkillRow = typeof candidateSkill.$inferSelect;
type ProjectRow = typeof candidateProject.$inferSelect;
type TouchRow = typeof candidateTouch.$inferSelect;
type ActivitySignalRow = typeof candidateActivitySignal.$inferSelect;
type JobRow = typeof jobPosting.$inferSelect;
type JobMatchRow = typeof jobMatch.$inferSelect;

type CandidateInsert = typeof candidate.$inferInsert;
type ExperienceInsert = typeof candidateExperience.$inferInsert;
type EducationInsert = typeof candidateEducation.$inferInsert;
type SkillInsert = typeof candidateSkill.$inferInsert;
type ProjectInsert = typeof candidateProject.$inferInsert;
type JobInsert = typeof jobPosting.$inferInsert;
type JobMatchInsert = typeof jobMatch.$inferInsert;

/** The normalized child collections, mapped to API shapes and ready to compose onto a full Candidate. */
export interface CandidateChildren {
  experience: ExperienceEntry[];
  education: EducationEntry[];
  skills: SkillRating[];
  projects: CandidateProject[];
  touches: CandidateTouch[];
  activitySignals: CandidateActivitySignal[];
}

/** The jsonb `data` blob of a job_match row — everything not stored as a column. */
type JobMatchData = Omit<
  JobMatch,
  | "id"
  | "candidateId"
  | "jobId"
  | "status"
  | "score"
  | "confidence"
  | "verdict"
  | "coachTaskId"
  | "createdAt"
  | "updatedAt"
>;
type LegacyJobMatchData = JobMatchData & { mockReport?: InterviewSessionReport };

// ── Candidate: main row (the lean summary) ──

/** Main `candidate` row → the lean `CandidateSummary` (no child-table joins). */
export function toCandidateSummary(row: CandidateRow): CandidateSummary {
  return {
    id: row.id,
    ownerUserId: row.ownerUserId ?? undefined,
    name: row.name,
    headline: row.headline,
    currentCompany: row.currentCompany,
    currentCompanyId: row.currentCompanyId ?? undefined,
    gender: (row.gender as CandidateSummary["gender"]) ?? undefined,
    age: row.age ?? undefined,
    city: row.city,
    years: row.years,
    func: row.func,
    industry: row.industry,
    phone: row.phone ?? undefined,
    email: row.email ?? undefined,
    wechat: row.wechat ?? undefined,
    summary: row.summary,
    aiPortrait: row.aiPortrait ?? undefined,
    skillsInferred: row.skillsInferred,
    highlights: row.highlights as string[],
    certifications: row.certifications as string[],
    languages: row.languages as string[],
    attachments: row.attachments as string[],
    links: row.links as CandidateLink[],
    positioning: row.positioning as LabeledText[],
    practices: row.practices as EngineeringPractice[],
    interests: row.interests as string[],
    culturePreferences: row.culturePreferences as CulturePreference[],
    risks: row.risks as string[],
    similar: row.similar as string[],
    tags: row.tags as string[],
    currentComp: (row.currentComp as SalaryRange | null) ?? undefined,
    expectedSalary: (row.expectedSalary as SalaryRange | null) ?? undefined,
    expectationPct: row.expectationPct ?? undefined,
    marketPct: row.marketPct ?? undefined,
    intent: row.intent as IntentLevel,
    intentNote: row.intentNote ?? undefined,
    jobSearchStatus: row.jobSearchStatus ?? undefined,
    source: row.source as CandidateSource,
    sourceNote: row.sourceNote ?? undefined,
    status: row.status as CandidateStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Compose the full `Candidate` = lean summary + the five normalized child collections. */
export function toCandidate(row: CandidateRow, children: CandidateChildren): Candidate {
  return { ...toCandidateSummary(row), ...children };
}

/** The capped child-collection preview attached to a talent-pool list row. */
export interface CandidatePreview {
  experiencePreview: ExperienceEntry[];
  educationPreview: EducationEntry[];
  touchCount: number;
  latestTouch?: CandidateTouch;
}

/** Compose a `CandidateListItem` = lean summary + the capped preview (see repository for the batched read). */
export function toCandidateListItem(row: CandidateRow, preview: CandidatePreview): CandidateListItem {
  return { ...toCandidateSummary(row), ...preview };
}

// ── Candidate: child rows → API shapes ──

export function toExperienceEntry(row: ExperienceRow): ExperienceEntry {
  return {
    period: row.period,
    company: row.company,
    companyId: row.companyId ?? undefined,
    title: row.title,
    summary: row.summary ?? undefined,
    department: row.department ?? undefined,
    teamSize: row.teamSize ?? undefined,
    reportsTo: row.reportsTo ?? undefined,
    compensation: row.compensation ?? undefined,
    leaveReason: row.leaveReason ?? undefined,
    stack: row.stack as string[],
    projects: row.projects as string[],
    achievements: row.achievements as string[],
    interviewIntel: (row.interviewIntel as ExperienceEntry["interviewIntel"]) ?? undefined,
  };
}

export function toEducationEntry(row: EducationRow): EducationEntry {
  return { school: row.school, degree: row.degree, year: row.year };
}

export function toSkillRating(row: SkillRow): SkillRating {
  return { name: row.name, level: row.level };
}

export function toProject(row: ProjectRow): CandidateProject {
  return {
    name: row.name,
    url: row.url ?? undefined,
    role: row.role ?? undefined,
    period: row.period,
    intro: row.intro,
    facts: row.facts as LabeledText[],
    highlights: row.highlights as CandidateProject["highlights"],
    achievements: row.achievements as string[],
    stack: row.stack as string[],
  };
}

export function toCandidateTouch(row: TouchRow): CandidateTouch {
  return { date: row.date, consultant: row.consultant, summary: row.summary, outcome: row.outcome };
}

export function toCandidateActivitySignal(row: ActivitySignalRow): CandidateActivitySignal {
  return { occurredAt: row.occurredAt, detail: row.detail, strength: row.strength };
}

// ── Candidate: API shapes → insert rows ──

/** Main-row insert. Child collections are written separately (see `to*Rows`). */
export function toNewCandidate(data: NewCandidateData): CandidateInsert {
  return {
    ownerUserId: data.ownerUserId ?? null,
    name: data.name,
    headline: data.headline ?? "",
    currentCompany: data.currentCompany ?? "",
    currentCompanyId: data.currentCompanyId ?? null,
    gender: data.gender ?? null,
    age: data.age ?? null,
    city: data.city ?? "",
    years: data.years ?? 0,
    func: data.func ?? "",
    industry: data.industry ?? "",
    phone: data.phone ?? null,
    email: data.email ?? null,
    wechat: data.wechat ?? null,
    summary: data.summary ?? "",
    aiPortrait: data.aiPortrait ?? null,
    skillsInferred: data.skillsInferred ?? false,
    highlights: data.highlights ?? [],
    certifications: data.certifications ?? [],
    languages: data.languages ?? [],
    links: data.links ?? [],
    positioning: data.positioning ?? [],
    practices: data.practices ?? [],
    interests: data.interests ?? [],
    risks: data.risks ?? [],
    currentComp: data.currentComp ?? null,
    expectedSalary: data.expectedSalary ?? null,
    marketPct: data.marketPct ?? null,
    expectationPct: data.expectationPct ?? null,
    intent: data.intent ?? "medium",
    intentNote: data.intentNote ?? null,
    tags: data.tags ?? [],
    source: data.source ?? "pool",
    sourceNote: data.sourceNote ?? null,
    status: data.status ?? "shallow",
  };
}

/** Only defined MAIN-ROW fields are written (child collections handled by the repository). */
export function toCandidateUpdate(patch: UpdateCandidatePatch): Partial<CandidateInsert> {
  const u: Partial<CandidateInsert> = { updatedAt: new Date() };
  if (patch.name !== undefined) u.name = patch.name;
  if (patch.headline !== undefined) u.headline = patch.headline;
  if (patch.currentCompany !== undefined) u.currentCompany = patch.currentCompany;
  if (patch.currentCompanyId !== undefined) u.currentCompanyId = patch.currentCompanyId;
  if (patch.gender !== undefined) u.gender = patch.gender;
  if (patch.age !== undefined) u.age = patch.age;
  if (patch.city !== undefined) u.city = patch.city;
  if (patch.years !== undefined) u.years = patch.years;
  if (patch.func !== undefined) u.func = patch.func;
  if (patch.industry !== undefined) u.industry = patch.industry;
  if (patch.phone !== undefined) u.phone = patch.phone;
  if (patch.email !== undefined) u.email = patch.email;
  if (patch.wechat !== undefined) u.wechat = patch.wechat;
  if (patch.summary !== undefined) u.summary = patch.summary;
  if (patch.aiPortrait !== undefined) u.aiPortrait = patch.aiPortrait;
  if (patch.skillsInferred !== undefined) u.skillsInferred = patch.skillsInferred;
  if (patch.highlights !== undefined) u.highlights = patch.highlights;
  if (patch.certifications !== undefined) u.certifications = patch.certifications;
  if (patch.languages !== undefined) u.languages = patch.languages;
  if (patch.links !== undefined) u.links = patch.links;
  if (patch.positioning !== undefined) u.positioning = patch.positioning;
  if (patch.practices !== undefined) u.practices = patch.practices;
  if (patch.interests !== undefined) u.interests = patch.interests;
  if (patch.currentComp !== undefined) u.currentComp = patch.currentComp;
  if (patch.expectedSalary !== undefined) u.expectedSalary = patch.expectedSalary;
  if (patch.marketPct !== undefined) u.marketPct = patch.marketPct;
  if (patch.expectationPct !== undefined) u.expectationPct = patch.expectationPct;
  if (patch.risks !== undefined) u.risks = patch.risks;
  if (patch.intent !== undefined) u.intent = patch.intent;
  if (patch.intentNote !== undefined) u.intentNote = patch.intentNote;
  if (patch.tags !== undefined) u.tags = patch.tags;
  if (patch.source !== undefined) u.source = patch.source;
  if (patch.sourceNote !== undefined) u.sourceNote = patch.sourceNote;
  if (patch.status !== undefined) u.status = patch.status;
  return u;
}

/** Child-collection insert builders — `ordinal` preserves the authored order. */
export function toExperienceRows(candidateId: string, entries: ExperienceEntry[]): ExperienceInsert[] {
  return entries.map((e, i) => ({
    candidateId,
    ordinal: i,
    period: e.period,
    company: e.company,
    companyId: e.companyId ?? null,
    title: e.title,
    department: e.department ?? null,
    teamSize: e.teamSize ?? null,
    reportsTo: e.reportsTo ?? null,
    compensation: e.compensation ?? null,
    leaveReason: e.leaveReason ?? null,
    summary: e.summary ?? null,
    stack: e.stack ?? [],
    projects: e.projects ?? [],
    achievements: e.achievements ?? [],
    interviewIntel: e.interviewIntel ?? null,
  }));
}

export function toEducationRows(candidateId: string, entries: EducationEntry[]): EducationInsert[] {
  return entries.map((e, i) => ({ candidateId, ordinal: i, school: e.school, degree: e.degree, year: e.year }));
}

export function toSkillRows(candidateId: string, entries: SkillRating[]): SkillInsert[] {
  return entries.map((s, i) => ({ candidateId, ordinal: i, name: s.name, level: s.level }));
}

export function toProjectRows(candidateId: string, entries: CandidateProject[]): ProjectInsert[] {
  return entries.map((p, i) => ({
    candidateId,
    ordinal: i,
    name: p.name,
    url: p.url ?? null,
    role: p.role ?? null,
    period: p.period ?? "",
    intro: p.intro ?? "",
    facts: p.facts ?? [],
    highlights: p.highlights ?? [],
    achievements: p.achievements ?? [],
    stack: p.stack ?? [],
  }));
}

// ── Job posting ──

export function toJob(row: JobRow): JobPosting {
  return {
    id: row.id,
    companyId: row.companyId,
    title: row.title,
    department: row.department,
    city: row.city,
    district: row.district ?? undefined,
    salary: (row.salary as SalaryRange | null) ?? undefined,
    employmentType: (row.employmentType as EmploymentType | null) ?? undefined,
    seniority: row.seniority ?? undefined,
    experience: row.experience ?? undefined,
    openings: row.openings,
    description: row.description,
    responsibilities: row.responsibilities as string[],
    requirements: row.requirements as string[],
    benefits: row.benefits as string[],
    signalId: row.signalId ?? undefined,
    signalType: (row.signalType as SignalType | null) ?? undefined,
    trace: row.trace ?? undefined,
    source: row.source,
    sourceUrl: row.sourceUrl ?? undefined,
    discoveredAt: row.discoveredAt.toISOString(),
    status: row.status as DataStatus,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toNewJob(data: NewJobData): JobInsert {
  return {
    companyId: data.companyId,
    title: data.title,
    department: data.department ?? "",
    city: data.city ?? "",
    district: data.district ?? null,
    salary: data.salary ?? null,
    employmentType: data.employmentType ?? null,
    seniority: data.seniority ?? null,
    experience: data.experience ?? null,
    openings: data.openings ?? 1,
    description: data.description ?? "",
    responsibilities: data.responsibilities ?? [],
    requirements: data.requirements ?? [],
    benefits: data.benefits ?? [],
    signalId: data.signalId ?? null,
    signalType: data.signalType ?? null,
    trace: data.trace ?? null,
    source: data.source,
    sourceUrl: data.sourceUrl ?? null,
    status: data.status ?? "pending",
  };
}

export function toJobUpdate(patch: UpdateJobPatch): Partial<JobInsert> {
  const u: Partial<JobInsert> = { updatedAt: new Date() };
  if (patch.companyId !== undefined) u.companyId = patch.companyId;
  if (patch.title !== undefined) u.title = patch.title;
  if (patch.department !== undefined) u.department = patch.department;
  if (patch.city !== undefined) u.city = patch.city;
  if (patch.district !== undefined) u.district = patch.district;
  if (patch.salary !== undefined) u.salary = patch.salary;
  if (patch.employmentType !== undefined) u.employmentType = patch.employmentType;
  if (patch.seniority !== undefined) u.seniority = patch.seniority;
  if (patch.experience !== undefined) u.experience = patch.experience;
  if (patch.openings !== undefined) u.openings = patch.openings;
  if (patch.description !== undefined) u.description = patch.description;
  if (patch.responsibilities !== undefined) u.responsibilities = patch.responsibilities;
  if (patch.requirements !== undefined) u.requirements = patch.requirements;
  if (patch.benefits !== undefined) u.benefits = patch.benefits;
  if (patch.signalId !== undefined) u.signalId = patch.signalId;
  if (patch.signalType !== undefined) u.signalType = patch.signalType;
  if (patch.trace !== undefined) u.trace = patch.trace;
  if (patch.source !== undefined) u.source = patch.source;
  if (patch.sourceUrl !== undefined) u.sourceUrl = patch.sourceUrl;
  if (patch.status !== undefined) u.status = patch.status;
  return u;
}

// ── Job match ──

export function toJobMatch(row: JobMatchRow): JobMatch {
  const data = row.data as Partial<LegacyJobMatchData>;
  return {
    id: row.id,
    candidateId: row.candidateId,
    jobId: row.jobId,
    status: row.status as JobMatchStatus,
    score: row.score,
    confidence: row.confidence as Confidence,
    verdict: row.verdict,
    dimensions: data.dimensions ?? [],
    requirementHits: data.requirementHits ?? [],
    strengths: data.strengths ?? [],
    gaps: data.gaps ?? [],
    compensationFit: data.compensationFit,
    interview: data.interview,
    careerPath: data.careerPath,
    managerFit: data.managerFit,
    pitch: data.pitch,
    provenance: data.provenance,
    coachTaskId: row.coachTaskId ?? undefined,
    coachPhase: data.coachPhase,
    resumeSuggestions: data.resumeSuggestions,
    interviewSession: data.interviewSession,
    interviewSessionReport: data.interviewSessionReport ?? data.mockReport,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toNewJobMatch(match: JobMatch): JobMatchInsert {
  const { id, candidateId, jobId, status, score, confidence, verdict, coachTaskId, createdAt, updatedAt, ...data } =
    match;
  return {
    id,
    candidateId,
    jobId,
    status,
    score,
    confidence,
    verdict,
    coachTaskId: coachTaskId ?? null,
    data,
    createdAt: new Date(createdAt),
    updatedAt: new Date(updatedAt),
  };
}
