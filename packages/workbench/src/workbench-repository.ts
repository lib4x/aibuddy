import type {
  Company,
  CompanyDossier,
  CultureDimension,
  DataStatus,
  Opportunity,
  OpportunityStage,
  Provenance,
  Signal,
  SignalImpact,
  SignalType,
} from "@aibuddy/common";

/** Insert shape for a new company. Only `name` is required; unknowns stay null/empty. */
export interface NewCompanyData {
  name: string;
  unifiedSocialCreditCode?: string;
  aliases?: string[];
  domain?: string;
  industry?: string;
  stage?: string;
  city?: string;
  district?: string;
  headcount?: number;
  foundedYear?: number;
  investors?: string[];
  description?: string;
  status?: DataStatus;
}

/** Patch for an existing company. Only listed fields are written. */
export interface UpdateCompanyPatch extends Partial<NewCompanyData> {
  score?: number;
  /** Soft assessment written by enrichment (public research). */
  culture?: CultureDimension[];
  /** Company-intel coach: link the interactive intel task backing this company (find-or-create + resume). */
  intelTaskId?: string | null;
}

export interface NewSignalData {
  companyId: string;
  type: SignalType;
  impact: SignalImpact;
  occurredAt: string;
  /** ISO timestamp; repo stores as-is. */
  discoveredAt: string;
  title: string;
  detail: string;
  impliedRoles: string[];
  dedupeKey: string;
  provenance: Provenance;
}

export interface NewOpportunityData {
  companyId: string;
  signalId: string;
  signalType: SignalType;
  title: string;
  summary: string;
  discoveredAt: string;
  source: string;
  signalStrength: number;
  freshness: number;
  fit: number;
  fitPending: boolean;
  relatedRoles: string[];
  estimatedFee?: { min: number; max: number; currency: string };
  stage: OpportunityStage;
}

/**
 * Data access for the workbench domain (companies / signals / opportunities).
 *
 * Reads back the radar + 360; writes power the "signal → auto-file" ingestion
 * loop. The repo stays dumb — dedupe, entity-resolution choice, scoring, and
 * opportunity creation are the service's job.
 */
export interface WorkbenchRepository {
  // ── Companies: read ──
  listCompanies(): Promise<Company[]>;
  listCompaniesByStatus(status: DataStatus): Promise<Company[]>;
  getCompany(companyId: string): Promise<Company | null>;
  getDossier(companyId: string): Promise<CompanyDossier | null>;
  /** Insert-or-replace the 1:1 deep dossier. Used by enrichment. */
  upsertDossier(dossier: CompanyDossier): Promise<CompanyDossier>;

  // ── Companies: entity-resolution lookups + write ──
  findCompanyByCreditCode(creditCode: string): Promise<Company | null>;
  findCompanyByDomain(domain: string): Promise<Company | null>;
  /** Case-insensitive name / alias match; may return several candidates. */
  findCompaniesByName(name: string): Promise<Company[]>;
  createCompany(data: NewCompanyData): Promise<Company>;
  updateCompany(companyId: string, patch: UpdateCompanyPatch): Promise<Company>;
  /** Hard-delete a company; cascades to its signals + opportunities. Used by review-reject. */
  deleteCompany(companyId: string): Promise<void>;

  // ── Signals ──
  listSignalsByCompany(companyId: string): Promise<Signal[]>;
  findSignalByDedupeKey(dedupeKey: string): Promise<Signal | null>;
  createSignal(data: NewSignalData): Promise<Signal>;

  // ── Opportunities ──
  listOpportunities(): Promise<Opportunity[]>;
  getOpportunity(opportunityId: string): Promise<Opportunity | null>;
  createOpportunity(data: NewOpportunityData): Promise<Opportunity>;
  /** Set (or clear) the owner + claimedAt; returns the updated row. */
  setOpportunityOwner(opportunityId: string, ownerId: string | null): Promise<Opportunity>;
}
