import { relations } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar } from "drizzle-orm/pg-core";

import type { CompanyFinancials, CompanyHeadquarters, PersonWorkHistoryEntry } from "@aibuddy/common";

import { task } from "./task";
import { user } from "./user";

// ============================================================================
// Resource — Person
// ============================================================================

export const resourcePerson = pgTable(
  "resource_person",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => task.id, { onDelete: "set null" }),
    url: varchar("url", { length: 2048 }).notNull(),
    title: varchar("title", { length: 512 }).notNull(),
    name: varchar("name", { length: 255 }),
    avatarUrl: varchar("avatar_url", { length: 2048 }),
    location: varchar("location", { length: 255 }),
    summary: text("summary"),
    highlights: jsonb("highlights").$type<string[]>(),
    workHistory: jsonb("work_history").$type<PersonWorkHistoryEntry[]>(),
    source: varchar("source", { length: 64 }).notNull(),
    sourceQuery: varchar("source_query", { length: 1024 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("resource_person_user_url_idx").on(t.userId, t.url),
    index("resource_person_user_id_idx").on(t.userId),
    index("resource_person_name_idx").on(t.name),
    index("resource_person_source_idx").on(t.userId, t.source),
  ],
);

// ============================================================================
// Resource — Company
// ============================================================================

export const resourceCompany = pgTable(
  "resource_company",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    taskId: uuid("task_id").references(() => task.id, { onDelete: "set null" }),
    url: varchar("url", { length: 2048 }).notNull(),
    title: varchar("title", { length: 512 }).notNull(),
    name: varchar("name", { length: 255 }),
    logoUrl: varchar("logo_url", { length: 2048 }),
    description: text("description"),
    foundedYear: integer("founded_year"),
    summary: text("summary"),
    highlights: jsonb("highlights").$type<string[]>(),
    workforce: integer("workforce"),
    headquarters: jsonb("headquarters").$type<CompanyHeadquarters>(),
    financials: jsonb("financials").$type<CompanyFinancials>(),
    webTrafficMonthly: integer("web_traffic_monthly"),
    source: varchar("source", { length: 64 }).notNull(),
    sourceQuery: varchar("source_query", { length: 1024 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    uniqueIndex("resource_company_user_url_idx").on(t.userId, t.url),
    index("resource_company_user_id_idx").on(t.userId),
    index("resource_company_name_idx").on(t.name),
    index("resource_company_source_idx").on(t.userId, t.source),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const resourcePersonRelations = relations(resourcePerson, ({ one }) => ({
  user: one(user, { fields: [resourcePerson.userId], references: [user.id] }),
  task: one(task, { fields: [resourcePerson.taskId], references: [task.id] }),
}));

export const resourceCompanyRelations = relations(resourceCompany, ({ one }) => ({
  user: one(user, { fields: [resourceCompany.userId], references: [user.id] }),
  task: one(task, { fields: [resourceCompany.taskId], references: [task.id] }),
}));
