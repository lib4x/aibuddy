import type {
  CompanyFinancials,
  CompanyHeadquarters,
  PersonWorkHistoryEntry,
  ResourceCompany,
  ResourcePerson,
} from "@aibuddy/common";

import type { resourceCompany, resourcePerson } from "@/db/schemas";

// ---- Internal row types ----

type PersonRow = typeof resourcePerson.$inferSelect;
type CompanyRow = typeof resourceCompany.$inferSelect;

// ---- DB → API ----

export function toResourcePerson(row: PersonRow): ResourcePerson {
  return {
    id: row.id,
    userId: row.userId,
    taskId: row.taskId,
    url: row.url,
    title: row.title,
    name: row.name,
    avatarUrl: row.avatarUrl,
    location: row.location,
    summary: row.summary,
    highlights: (row.highlights as string[] | null) ?? null,
    workHistory: (row.workHistory as PersonWorkHistoryEntry[] | null) ?? null,
    source: row.source,
    sourceQuery: row.sourceQuery,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}

export function toResourceCompany(row: CompanyRow): ResourceCompany {
  return {
    id: row.id,
    userId: row.userId,
    taskId: row.taskId,
    url: row.url,
    title: row.title,
    name: row.name,
    logoUrl: row.logoUrl,
    description: row.description,
    foundedYear: row.foundedYear,
    summary: row.summary,
    highlights: (row.highlights as string[] | null) ?? null,
    workforce: row.workforce,
    headquarters: (row.headquarters as CompanyHeadquarters | null) ?? null,
    financials: (row.financials as CompanyFinancials | null) ?? null,
    webTrafficMonthly: row.webTrafficMonthly,
    source: row.source,
    sourceQuery: row.sourceQuery,
    createdAt: row.createdAt.getTime(),
    updatedAt: row.updatedAt.getTime(),
  };
}
