import type {
  Company,
  CompanyDossier,
  CompanyEngagement,
  CompanyPersonRef,
  CompanyRef,
  CompanyRegistration,
  CompanyRelation,
  CompanyScope,
  CultureDimension,
  DataStatus,
  Opportunity,
  Provenance,
  Signal,
  SignalImpact,
  SignalType,
} from "@aibuddy/common";
import type { NewCompanyData, NewOpportunityData, NewSignalData, UpdateCompanyPatch } from "@aibuddy/workbench";

import type { company, companyDossier, companyRegistration, opportunity, signal } from "@/db/schemas";

type CompanyRow = typeof company.$inferSelect;
type DossierRow = typeof companyDossier.$inferSelect;
type RegistrationRow = typeof companyRegistration.$inferSelect;
type SignalRow = typeof signal.$inferSelect;
type OpportunityRow = typeof opportunity.$inferSelect;

/** The normalized company extras (child tables), assembled onto a full Company. */
export interface CompanyExtras {
  registration?: CompanyRegistration | null;
  benefits?: string[];
  values?: string[];
}

/** company_registration row → CompanyRegistration (drops nulls to undefined). */
export function toCompanyRegistration(row: RegistrationRow): CompanyRegistration {
  return {
    legalRepresentative: row.legalRepresentative ?? undefined,
    entityType: row.entityType ?? undefined,
    status: row.status ?? undefined,
    registeredCapital: row.registeredCapital ?? undefined,
    registeredAddress: row.registeredAddress ?? undefined,
    businessTerm: row.businessTerm ?? undefined,
    region: row.region ?? undefined,
    foundedDate: row.foundedDate ?? undefined,
    approvalDate: row.approvalDate ?? undefined,
    registrationAuthority: row.registrationAuthority ?? undefined,
    businessScope: row.businessScope ?? undefined,
    stockCode: row.stockCode ?? undefined,
    workSchedule: row.workSchedule ?? undefined,
    headcountLabel: row.headcountLabel ?? undefined,
  };
}

type CompanyInsert = typeof company.$inferInsert;
type SignalInsert = typeof signal.$inferInsert;
type OpportunityInsert = typeof opportunity.$inferInsert;
type DossierInsert = typeof companyDossier.$inferInsert;

export function toCompany(row: CompanyRow, extras?: CompanyExtras): Company {
  return {
    id: row.id,
    name: row.name,
    unifiedSocialCreditCode: row.unifiedSocialCreditCode ?? undefined,
    aliases: row.aliases as string[],
    domain: row.domain ?? undefined,
    externalIds: (row.externalIds as Record<string, string> | null) ?? undefined,
    industry: row.industry,
    stage: row.stage,
    city: row.city,
    district: row.district ?? undefined,
    headcount: row.headcount ?? null,
    foundedYear: row.foundedYear ?? null,
    investors: row.investors as string[],
    description: row.description,
    highlights: row.highlights as Company["highlights"],
    score: row.score ?? null,
    culture: row.culture as CultureDimension[],
    keyPeople: row.keyPeople as CompanyPersonRef[],
    engagements: row.engagements as CompanyEngagement[],
    registration: extras?.registration ?? undefined,
    benefits: extras?.benefits ?? [],
    values: extras?.values ?? [],
    parent: (row.parent as CompanyRef | null) ?? undefined,
    relationToParent: (row.relationToParent as CompanyRelation | null) ?? undefined,
    scope: (row.scope as CompanyScope | null) ?? undefined,
    status: row.status as DataStatus,
    intelTaskId: row.intelTaskId ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toDossier(row: DossierRow): CompanyDossier {
  // `data` holds every dossier field except the columns (companyId/status/updatedAt).
  const data = row.data as Omit<CompanyDossier, "companyId" | "status" | "updatedAt">;
  return {
    ...data,
    companyId: row.companyId,
    status: row.status as DataStatus,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toSignal(row: SignalRow): Signal {
  return {
    id: row.id,
    companyId: row.companyId,
    type: row.type as SignalType,
    impact: row.impact as SignalImpact,
    occurredAt: row.occurredAt,
    discoveredAt: row.discoveredAt.toISOString(),
    title: row.title,
    detail: row.detail,
    impliedRoles: row.impliedRoles as string[],
    dedupeKey: row.dedupeKey,
    provenance: row.provenance as Provenance,
  };
}

// ── API/service input → DB insert ──

export function toNewCompany(data: NewCompanyData): CompanyInsert {
  return {
    name: data.name,
    unifiedSocialCreditCode: data.unifiedSocialCreditCode ?? null,
    aliases: data.aliases ?? [],
    domain: data.domain ?? null,
    industry: data.industry ?? "",
    stage: data.stage ?? "",
    city: data.city ?? "",
    district: data.district ?? null,
    headcount: data.headcount ?? null,
    foundedYear: data.foundedYear ?? null,
    investors: data.investors ?? [],
    description: data.description ?? "",
    status: data.status ?? "pending",
  };
}

/** Only defined fields are written (undefined keys are skipped). */
export function toCompanyUpdate(patch: UpdateCompanyPatch): Partial<CompanyInsert> {
  const u: Partial<CompanyInsert> = { updatedAt: new Date() };
  if (patch.name !== undefined) u.name = patch.name;
  if (patch.unifiedSocialCreditCode !== undefined) u.unifiedSocialCreditCode = patch.unifiedSocialCreditCode;
  if (patch.aliases !== undefined) u.aliases = patch.aliases;
  if (patch.domain !== undefined) u.domain = patch.domain;
  if (patch.industry !== undefined) u.industry = patch.industry;
  if (patch.stage !== undefined) u.stage = patch.stage;
  if (patch.city !== undefined) u.city = patch.city;
  if (patch.district !== undefined) u.district = patch.district;
  if (patch.headcount !== undefined) u.headcount = patch.headcount;
  if (patch.foundedYear !== undefined) u.foundedYear = patch.foundedYear;
  if (patch.investors !== undefined) u.investors = patch.investors;
  if (patch.description !== undefined) u.description = patch.description;
  if (patch.status !== undefined) u.status = patch.status;
  if (patch.score !== undefined) u.score = patch.score;
  if (patch.culture !== undefined) u.culture = patch.culture;
  if (patch.intelTaskId !== undefined) u.intelTaskId = patch.intelTaskId;
  return u;
}

export function toNewDossier(dossier: CompanyDossier): DossierInsert {
  // `data` holds every dossier field except the columns (companyId/status/updatedAt).
  const { companyId, status, updatedAt, ...data } = dossier;
  return { companyId, data, status, updatedAt: new Date(updatedAt) };
}

export function toNewSignal(data: NewSignalData): SignalInsert {
  return {
    companyId: data.companyId,
    type: data.type,
    impact: data.impact,
    occurredAt: data.occurredAt,
    discoveredAt: new Date(data.discoveredAt),
    title: data.title,
    detail: data.detail,
    impliedRoles: data.impliedRoles,
    dedupeKey: data.dedupeKey,
    provenance: data.provenance,
  };
}

export function toNewOpportunity(data: NewOpportunityData): OpportunityInsert {
  return {
    companyId: data.companyId,
    signalId: data.signalId,
    signalType: data.signalType,
    title: data.title,
    summary: data.summary,
    discoveredAt: new Date(data.discoveredAt),
    source: data.source,
    signalStrength: data.signalStrength,
    freshness: data.freshness,
    fit: data.fit,
    fitPending: data.fitPending,
    relatedRoles: data.relatedRoles,
    estimatedFee: data.estimatedFee ?? null,
    stage: data.stage,
  };
}

export function toOpportunity(row: OpportunityRow): Opportunity {
  return {
    id: row.id,
    companyId: row.companyId,
    signalId: row.signalId ?? undefined,
    signalType: row.signalType as SignalType,
    title: row.title,
    summary: row.summary,
    discoveredAt: row.discoveredAt.toISOString(),
    source: row.source,
    signalStrength: row.signalStrength,
    freshness: row.freshness,
    fit: row.fit,
    fitPending: row.fitPending,
    relatedRoles: row.relatedRoles as string[],
    estimatedFee: (row.estimatedFee as Opportunity["estimatedFee"]) ?? undefined,
    stage: row.stage as Opportunity["stage"],
    ownerId: row.ownerId ?? null,
    claimedAt: row.claimedAt?.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
