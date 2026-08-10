import { sql } from "drizzle-orm";

import type { ResourceRepository } from "@aibuddy/backend";

import type { Database } from "@/db";
import { resourceCompany, resourcePerson } from "@/db/schemas";
import { toResourceCompany, toResourcePerson } from "@/mappers/resource-mapper";

// A single INSERT ... ON CONFLICT command cannot touch the same conflict target
// row twice (Postgres 21000). Since a batch upserts under one userId, the conflict
// target (userId, url) collapses to url — so collapse same-url rows, keeping the
// last occurrence (matches upsert "later wins" if applied sequentially).
function dedupeByUrl<T extends { url: string }>(items: T[]): T[] {
  return [...new Map(items.map((item) => [item.url, item])).values()];
}

export function createResourceRepository(db: Database): ResourceRepository {
  return {
    // -- Person --

    async upsertPerson(userId, taskId, data) {
      const [row] = await db
        .insert(resourcePerson)
        .values({
          userId,
          taskId,
          url: data.url,
          title: data.title,
          name: data.name ?? null,
          avatarUrl: data.avatarUrl ?? null,
          location: data.location ?? null,
          summary: data.summary ?? null,
          highlights: data.highlights ?? null,
          workHistory: data.workHistory ?? null,
          source: data.source,
          sourceQuery: data.sourceQuery,
        })
        .onConflictDoUpdate({
          target: [resourcePerson.userId, resourcePerson.url],
          set: {
            title: sql`EXCLUDED.title`,
            name: sql`COALESCE(EXCLUDED.name, ${resourcePerson.name})`,
            avatarUrl: sql`COALESCE(EXCLUDED.avatar_url, ${resourcePerson.avatarUrl})`,
            location: sql`COALESCE(EXCLUDED.location, ${resourcePerson.location})`,
            summary: sql`COALESCE(EXCLUDED.summary, ${resourcePerson.summary})`,
            highlights: sql`COALESCE(EXCLUDED.highlights, ${resourcePerson.highlights})`,
            workHistory: sql`COALESCE(EXCLUDED.work_history, ${resourcePerson.workHistory})`,
            sourceQuery: sql`EXCLUDED.source_query`,
            updatedAt: new Date(),
          },
        })
        .returning();

      return toResourcePerson(row);
    },

    async upsertPersonBatch(userId, taskId, data) {
      const deduped = dedupeByUrl(data);
      if (deduped.length === 0) return [];

      const rows = await db
        .insert(resourcePerson)
        .values(
          deduped.map((d) => ({
            userId,
            taskId,
            url: d.url,
            title: d.title,
            name: d.name ?? null,
            location: d.location ?? null,
            summary: d.summary ?? null,
            highlights: d.highlights ?? null,
            workHistory: d.workHistory ?? null,
            source: d.source,
            sourceQuery: d.sourceQuery,
          })),
        )
        .onConflictDoUpdate({
          target: [resourcePerson.userId, resourcePerson.url],
          set: {
            title: sql`EXCLUDED.title`,
            name: sql`COALESCE(EXCLUDED.name, ${resourcePerson.name})`,
            avatarUrl: sql`COALESCE(EXCLUDED.avatar_url, ${resourcePerson.avatarUrl})`,
            location: sql`COALESCE(EXCLUDED.location, ${resourcePerson.location})`,
            summary: sql`COALESCE(EXCLUDED.summary, ${resourcePerson.summary})`,
            highlights: sql`COALESCE(EXCLUDED.highlights, ${resourcePerson.highlights})`,
            workHistory: sql`COALESCE(EXCLUDED.work_history, ${resourcePerson.workHistory})`,
            sourceQuery: sql`EXCLUDED.source_query`,
            updatedAt: new Date(),
          },
        })
        .returning();

      return rows.map(toResourcePerson);
    },

    // -- Company --

    async upsertCompany(userId, taskId, data) {
      const [row] = await db
        .insert(resourceCompany)
        .values({
          userId,
          taskId,
          url: data.url,
          title: data.title,
          name: data.name ?? null,
          logoUrl: data.logoUrl ?? null,
          description: data.description ?? null,
          foundedYear: data.foundedYear ?? null,
          summary: data.summary ?? null,
          highlights: data.highlights ?? null,
          workforce: data.workforce ?? null,
          headquarters: data.headquarters ?? null,
          financials: data.financials ?? null,
          webTrafficMonthly: data.webTrafficMonthly ?? null,
          source: data.source,
          sourceQuery: data.sourceQuery,
        })
        .onConflictDoUpdate({
          target: [resourceCompany.userId, resourceCompany.url],
          set: {
            title: sql`EXCLUDED.title`,
            name: sql`COALESCE(EXCLUDED.name, ${resourceCompany.name})`,
            logoUrl: sql`COALESCE(EXCLUDED.logo_url, ${resourceCompany.logoUrl})`,
            description: sql`COALESCE(EXCLUDED.description, ${resourceCompany.description})`,
            foundedYear: sql`COALESCE(EXCLUDED.founded_year, ${resourceCompany.foundedYear})`,
            summary: sql`COALESCE(EXCLUDED.summary, ${resourceCompany.summary})`,
            highlights: sql`COALESCE(EXCLUDED.highlights, ${resourceCompany.highlights})`,
            workforce: sql`COALESCE(EXCLUDED.workforce, ${resourceCompany.workforce})`,
            headquarters: sql`COALESCE(EXCLUDED.headquarters, ${resourceCompany.headquarters})`,
            financials: sql`COALESCE(EXCLUDED.financials, ${resourceCompany.financials})`,
            webTrafficMonthly: sql`COALESCE(EXCLUDED.web_traffic_monthly, ${resourceCompany.webTrafficMonthly})`,
            sourceQuery: sql`EXCLUDED.source_query`,
            updatedAt: new Date(),
          },
        })
        .returning();

      return toResourceCompany(row);
    },

    async upsertCompanyBatch(userId, taskId, data) {
      const deduped = dedupeByUrl(data);
      if (deduped.length === 0) return [];

      const rows = await db
        .insert(resourceCompany)
        .values(
          deduped.map((d) => ({
            userId,
            taskId,
            url: d.url,
            title: d.title,
            name: d.name ?? null,
            description: d.description ?? null,
            foundedYear: d.foundedYear ?? null,
            summary: d.summary ?? null,
            highlights: d.highlights ?? null,
            workforce: d.workforce ?? null,
            headquarters: d.headquarters ?? null,
            financials: d.financials ?? null,
            webTrafficMonthly: d.webTrafficMonthly ?? null,
            source: d.source,
            sourceQuery: d.sourceQuery,
          })),
        )
        .onConflictDoUpdate({
          target: [resourceCompany.userId, resourceCompany.url],
          set: {
            title: sql`EXCLUDED.title`,
            name: sql`COALESCE(EXCLUDED.name, ${resourceCompany.name})`,
            logoUrl: sql`COALESCE(EXCLUDED.logo_url, ${resourceCompany.logoUrl})`,
            description: sql`COALESCE(EXCLUDED.description, ${resourceCompany.description})`,
            foundedYear: sql`COALESCE(EXCLUDED.founded_year, ${resourceCompany.foundedYear})`,
            summary: sql`COALESCE(EXCLUDED.summary, ${resourceCompany.summary})`,
            highlights: sql`COALESCE(EXCLUDED.highlights, ${resourceCompany.highlights})`,
            workforce: sql`COALESCE(EXCLUDED.workforce, ${resourceCompany.workforce})`,
            headquarters: sql`COALESCE(EXCLUDED.headquarters, ${resourceCompany.headquarters})`,
            financials: sql`COALESCE(EXCLUDED.financials, ${resourceCompany.financials})`,
            webTrafficMonthly: sql`COALESCE(EXCLUDED.web_traffic_monthly, ${resourceCompany.webTrafficMonthly})`,
            sourceQuery: sql`EXCLUDED.source_query`,
            updatedAt: new Date(),
          },
        })
        .returning();

      return rows.map(toResourceCompany);
    },
  };
}
