import type {
  Candidate,
  CandidateListItem,
  Company,
  CompanyDetail,
  CompanyTalentFlow,
  JobPosting,
  Opportunity,
  ReviewQueueItem,
  SaveCompanyResearchInput,
  SaveDossierSectionInput,
  WorkbenchJobDetail,
} from "@aibuddy/common";

/**
 * Workbench (recruiting BD radar) read + claim surface. Companies + signals are
 * org-wide shared; only an opportunity carries an owner. Scoring is derived at
 * the edge via the shared `scoreOpportunity` (in @aibuddy/common) — the client
 * receives raw scoring inputs.
 */
export interface WorkbenchClient {
  /** All tracked companies. The radar joins these with opportunities client-side. */
  listCompanies(): Promise<Company[]>;
  /** The 360 payload: company + deep dossier (null before enriched) + signals. */
  getCompanyDetail(id: string): Promise<CompanyDetail>;
  /**
   * Find-or-create the interactive company-intel coach task for this company (reopen = resume).
   * `seed` — a scoped「AI 补齐」prompt — becomes a new task's kickoff; `created` tells the caller
   * whether to also send the seed as a fresh turn (existing task) or let the kickoff carry it.
   */
  openIntel(id: string, seed?: string): Promise<{ taskId: string; created: boolean }>;
  /** Real job postings for the company — the 招聘信息 section on the 360. */
  listCompanyJobs(id: string): Promise<JobPosting[]>;
  /** 人才流动 for the company — inflow (prior employers) + outflow (next employers), from resume adjacency. */
  getTalentFlow(id: string): Promise<CompanyTalentFlow>;
  /** BD job detail: posting + company + sibling openings + pooled candidates scored for it. */
  getJobDetail(id: string): Promise<WorkbenchJobDetail>;

  /** The talent pool for the BD talents list — summary + capped experience/education/touch preview. */
  listTalents(): Promise<CandidateListItem[]>;
  /** A candidate's full profile for the talent detail. */
  getTalent(id: string): Promise<Candidate>;
  /** AI 人才画像 — (re)generate the candidate's portrait from their structured profile; persists + returns the updated candidate. */
  regeneratePortrait(id: string): Promise<Candidate>;
  /** 人工补齐 — save a dossier section from a manual form; flips the section to `confirmed`. Returns the updated company. */
  saveDossierSection(id: string, input: SaveDossierSectionInput): Promise<Company>;
  /** 人工补齐 · insight/pitch — save 商机结论 + 开场白 from a manual form (saveCompanyResearch path). */
  saveCompanyResearch(id: string, input: SaveCompanyResearchInput): Promise<Company>;
  /** All opportunities (raw scoring inputs; composite computed client-side). */
  listOpportunities(): Promise<Opportunity[]>;
  /** Claim an opportunity for a consultant; returns the updated opportunity. */
  claimOpportunity(id: string, ownerId: string): Promise<Opportunity>;

  /** The `needs_review` companies + the signals that filed them, for human review. */
  listReviewQueue(): Promise<ReviewQueueItem[]>;
  /** Confirm an auto-filed company's identity. */
  confirmCompany(id: string): Promise<Company>;
  /** Reject (delete) an auto-filed company + its signals/opportunities. */
  rejectCompany(id: string): Promise<void>;
}
