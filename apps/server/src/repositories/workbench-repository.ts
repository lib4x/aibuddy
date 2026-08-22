import { desc, eq, ilike } from "drizzle-orm";

import type { Company, CompanyDossier, Opportunity, Signal } from "@aibuddy/common";
import type {
  NewCompanyData,
  NewOpportunityData,
  NewSignalData,
  UpdateCompanyPatch,
  WorkbenchRepository,
} from "@aibuddy/workbench";

import type { Database } from "@/db";
import { company, companyDossier, opportunity, signal } from "@/db/schemas";
import {
  toCompany,
  toCompanyUpdate,
  toDossier,
  toNewCompany,
  toNewDossier,
  toNewOpportunity,
  toNewSignal,
  toOpportunity,
  toSignal,
} from "@/mappers/workbench-mapper";

/** Cap on fuzzy name-match candidates handed back for agent adjudication. */
const NAME_MATCH_LIMIT = 10;

export function createWorkbenchRepository(db: Database): WorkbenchRepository {
  return {
    async listCompanies(): Promise<Company[]> {
      const rows = await db.select().from(company).orderBy(desc(company.score));
      return rows.map(toCompany);
    },

    async listCompaniesByStatus(status): Promise<Company[]> {
      const rows = await db.select().from(company).where(eq(company.status, status)).orderBy(desc(company.createdAt));
      return rows.map(toCompany);
    },

    async getCompany(companyId: string): Promise<Company | null> {
      const [row] = await db.select().from(company).where(eq(company.id, companyId)).limit(1);
      return row ? toCompany(row) : null;
    },

    async getDossier(companyId: string): Promise<CompanyDossier | null> {
      const [row] = await db
        .select()
        .from(companyDossier)
        .where(eq(companyDossier.companyId, companyId))
        .limit(1);
      return row ? toDossier(row) : null;
    },

    async upsertDossier(dossier): Promise<CompanyDossier> {
      const row = toNewDossier(dossier);
      const [saved] = await db
        .insert(companyDossier)
        .values(row)
        .onConflictDoUpdate({
          target: companyDossier.companyId,
          set: { data: row.data, status: row.status, updatedAt: row.updatedAt },
        })
        .returning();
      return toDossier(saved);
    },

    async findCompanyByCreditCode(creditCode: string): Promise<Company | null> {
      const [row] = await db
        .select()
        .from(company)
        .where(eq(company.unifiedSocialCreditCode, creditCode))
        .limit(1);
      return row ? toCompany(row) : null;
    },

    async findCompanyByDomain(domain: string): Promise<Company | null> {
      const [row] = await db.select().from(company).where(eq(company.domain, domain)).limit(1);
      return row ? toCompany(row) : null;
    },

    async findCompaniesByName(name: string): Promise<Company[]> {
      const rows = await db
        .select()
        .from(company)
        .where(ilike(company.name, `%${name}%`))
        .limit(NAME_MATCH_LIMIT);
      return rows.map(toCompany);
    },

    async createCompany(data: NewCompanyData): Promise<Company> {
      const [row] = await db.insert(company).values(toNewCompany(data)).returning();
      return toCompany(row);
    },

    async updateCompany(companyId: string, patch: UpdateCompanyPatch): Promise<Company> {
      const [row] = await db
        .update(company)
        .set(toCompanyUpdate(patch))
        .where(eq(company.id, companyId))
        .returning();
      return toCompany(row);
    },

    async deleteCompany(companyId: string): Promise<void> {
      await db.delete(company).where(eq(company.id, companyId));
    },

    async listSignalsByCompany(companyId: string): Promise<Signal[]> {
      const rows = await db
        .select()
        .from(signal)
        .where(eq(signal.companyId, companyId))
        .orderBy(desc(signal.discoveredAt));
      return rows.map(toSignal);
    },

    async findSignalByDedupeKey(dedupeKey: string): Promise<Signal | null> {
      const [row] = await db.select().from(signal).where(eq(signal.dedupeKey, dedupeKey)).limit(1);
      return row ? toSignal(row) : null;
    },

    async createSignal(data: NewSignalData): Promise<Signal> {
      const [row] = await db.insert(signal).values(toNewSignal(data)).returning();
      return toSignal(row);
    },

    async listOpportunities(): Promise<Opportunity[]> {
      const rows = await db.select().from(opportunity).orderBy(desc(opportunity.discoveredAt));
      return rows.map(toOpportunity);
    },

    async createOpportunity(data: NewOpportunityData): Promise<Opportunity> {
      const [row] = await db.insert(opportunity).values(toNewOpportunity(data)).returning();
      return toOpportunity(row);
    },

    async getOpportunity(opportunityId: string): Promise<Opportunity | null> {
      const [row] = await db.select().from(opportunity).where(eq(opportunity.id, opportunityId)).limit(1);
      return row ? toOpportunity(row) : null;
    },

    async setOpportunityOwner(opportunityId: string, ownerId: string | null): Promise<Opportunity> {
      const [row] = await db
        .update(opportunity)
        .set({
          ownerId,
          claimedAt: ownerId ? new Date() : null,
          stage: ownerId ? "claimed" : "radar",
          updatedAt: new Date(),
        })
        .where(eq(opportunity.id, opportunityId))
        .returning();
      return toOpportunity(row);
    },
  };
}
