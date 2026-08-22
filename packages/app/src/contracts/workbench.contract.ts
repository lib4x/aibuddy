import type { Company, CompanyDetail, Opportunity, ReviewQueueItem } from "@aibuddy/common";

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
  /** Kick off a public-web enrichment pass (company-enrich skill); returns the 360 with the dossier flagged `enriching`. Idempotent while a pass is in flight. */
  enrichCompany(id: string): Promise<CompanyDetail>;
  /** Kick off a targeted deep-enrichment pass (company-deep-enrich skill, reads the company's own public careers site) that fills the `public_exhausted` sections (org / hiring / reputation). Same guard as enrich. */
  deepEnrichCompany(id: string): Promise<CompanyDetail>;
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
