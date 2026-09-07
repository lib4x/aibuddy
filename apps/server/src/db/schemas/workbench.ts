import { relations } from "drizzle-orm";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// Workbench — recruiting / BD "opportunity radar". Org-wide shared data
// (companies + signals are not per-user); only an opportunity carries an owner
// (the consultant who claimed it). Types live in @aibuddy/common types/workbench.ts.
//
// Storage split: Tier A identity + score + status are queryable COLUMNS; the
// rich nested assessments (culture / key people / highlights / ...) are jsonb —
// they're read whole, never filtered by sub-field.
// ============================================================================

export const company = pgTable(
  "company",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 255 }).notNull(),
    /** 统一社会信用代码 — the canonical dedupe key for entity resolution. */
    unifiedSocialCreditCode: varchar("unified_social_credit_code", { length: 32 }),
    /** string[] — alternate / former names / abbreviations. */
    aliases: jsonb("aliases").notNull().default([]),
    domain: varchar("domain", { length: 255 }),
    /** Record<string,string> — external profile ids (linkedin, maimai, ...). */
    externalIds: jsonb("external_ids"),

    // Tier A identity facts (structured source values)
    industry: varchar("industry", { length: 120 }).notNull().default(""),
    stage: varchar("stage", { length: 60 }).notNull().default(""),
    city: varchar("city", { length: 120 }).notNull().default(""),
    district: varchar("district", { length: 120 }),
    headcount: integer("headcount"),
    foundedYear: integer("founded_year"),
    /** string[] — investors. */
    investors: jsonb("investors").notNull().default([]),
    description: text("description").notNull().default(""),
    /** { label, value }[] — freeform 360-header highlight rows. */
    highlights: jsonb("highlights").notNull().default([]),

    /** Aggregate 商机分 (0-100). null before any signal is scored. */
    score: integer("score"),

    // Soft assessments (jsonb)
    /** CultureDimension[] */
    culture: jsonb("culture").notNull().default([]),
    /** CompanyPersonRef[] */
    keyPeople: jsonb("key_people").notNull().default([]),
    /** CompanyEngagement[] */
    engagements: jsonb("engagements").notNull().default([]),

    // Relations
    /** CompanyRef | null */
    parent: jsonb("parent"),
    relationToParent: varchar("relation_to_parent", { length: 32 }),
    scope: varchar("scope", { length: 16 }),

    status: varchar("status", { length: 16 }).notNull().default("pending"),
    /** Company-intel coach: the interactive intel task backing this company — reused on reopen
     *  (find-or-create + resume). Null = never opened. */
    intelTaskId: uuid("intel_task_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("company_credit_code_idx").on(t.unifiedSocialCreditCode),
    index("company_score_idx").on(t.score),
    index("company_industry_idx").on(t.industry),
    index("company_intel_task_idx").on(t.intelTaskId),
  ],
);

// Deep 360 dossier (Tier C/D). 1:1 with company; fetched only for the detail
// page. The whole dossier is a single jsonb blob — never queried by sub-field.
export const companyDossier = pgTable("company_dossier", {
  companyId: uuid("company_id")
    .primaryKey()
    .references(() => company.id, { onDelete: "cascade" }),
  /** CompanyDossier (minus companyId/status/updatedAt, which are columns). */
  data: jsonb("data").notNull(),
  status: varchar("status", { length: 16 }).notNull().default("pending"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ── 工商信息 (1:1) — 结构化列,不用大 jsonb。整读核验数据,详情页展示。 ──
export const companyRegistration = pgTable("company_registration", {
  companyId: uuid("company_id")
    .primaryKey()
    .references(() => company.id, { onDelete: "cascade" }),
  /** 法定代表人 */
  legalRepresentative: varchar("legal_representative", { length: 255 }),
  /** 企业类型,如「股份有限公司（上市）」 */
  entityType: varchar("entity_type", { length: 255 }),
  /** 经营状态,如「存续」 */
  status: varchar("status", { length: 60 }),
  /** 注册资本(含币种,原样) */
  registeredCapital: varchar("registered_capital", { length: 120 }),
  /** 注册地址 */
  registeredAddress: varchar("registered_address", { length: 500 }),
  /** 营业期限 */
  businessTerm: varchar("business_term", { length: 120 }),
  /** 所属地区(省) */
  region: varchar("region", { length: 120 }),
  /** 成立时间(完整日期) */
  foundedDate: varchar("founded_date", { length: 32 }),
  /** 核准日期 */
  approvalDate: varchar("approval_date", { length: 32 }),
  /** 登记机关 */
  registrationAuthority: varchar("registration_authority", { length: 255 }),
  /** 经营范围(长文本) */
  businessScope: text("business_scope"),
  /** 股票代码(上市) */
  stockCode: varchar("stock_code", { length: 32 }),
  /** 工作时间 */
  workSchedule: varchar("work_schedule", { length: 255 }),
  /** 规模区间(展示用),如「100-499人」 */
  headcountLabel: varchar("headcount_label", { length: 60 }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

// ── 公司福利 (1:N) ──
export const companyBenefit = pgTable(
  "company_benefit",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => company.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull().default(0),
    /** 福利名,如「五险一金」「股票期权」 */
    name: varchar("name", { length: 120 }).notNull(),
  },
  (t) => [index("company_benefit_company_id_idx").on(t.companyId)],
);

// ── 企业价值观 (1:N) ──
export const companyValue = pgTable(
  "company_value",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => company.id, { onDelete: "cascade" }),
    ordinal: integer("ordinal").notNull().default(0),
    /** 价值观条目,如「长期主义」 */
    text: varchar("text", { length: 255 }).notNull(),
  },
  (t) => [index("company_value_company_id_idx").on(t.companyId)],
);

export const signal = pgTable(
  "signal",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => company.id, { onDelete: "cascade" }),
    type: varchar("type", { length: 16 }).notNull(),
    impact: varchar("impact", { length: 16 }).notNull(),
    /** ISO date string as recorded; may be partial (kept as text, display-facing). */
    occurredAt: varchar("occurred_at", { length: 32 }).notNull(),
    /** When WE detected it — the real timestamp freshness scoring reads. */
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).defaultNow().notNull(),
    title: varchar("title", { length: 500 }).notNull(),
    detail: text("detail").notNull().default(""),
    /** string[] — job titles this signal implies demand for. */
    impliedRoles: jsonb("implied_roles").notNull().default([]),
    /** Idempotency key — same source event never creates a duplicate signal. */
    dedupeKey: varchar("dedupe_key", { length: 255 }).notNull().unique(),
    /** Provenance { source, confidence, evidence?, sourceUrl?, fetchedAt }. */
    provenance: jsonb("provenance").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("signal_company_id_idx").on(t.companyId), index("signal_discovered_at_idx").on(t.discoveredAt)],
);

export const opportunity = pgTable(
  "opportunity",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: uuid("company_id")
      .notNull()
      .references(() => company.id, { onDelete: "cascade" }),
    /** The signal that surfaced this opportunity (nullable — may be manually created). */
    signalId: uuid("signal_id").references(() => signal.id, { onDelete: "set null" }),
    signalType: varchar("signal_type", { length: 16 }).notNull(),
    title: varchar("title", { length: 500 }).notNull(),
    summary: text("summary").notNull().default(""),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).defaultNow().notNull(),
    source: varchar("source", { length: 255 }).notNull().default(""),

    // Scoring inputs (0-100); composite total is derived, never stored.
    signalStrength: integer("signal_strength").notNull().default(0),
    freshness: integer("freshness").notNull().default(0),
    fit: integer("fit").notNull().default(0),
    fitPending: boolean("fit_pending").notNull().default(false),

    /** string[] — related role/job title keys. */
    relatedRoles: jsonb("related_roles").notNull().default([]),
    /** { min, max, currency } | null */
    estimatedFee: jsonb("estimated_fee"),

    stage: varchar("stage", { length: 16 }).notNull().default("radar"),
    /** Consultant who claimed it. null = unclaimed. */
    ownerId: text("owner_id").references(() => user.id, { onDelete: "set null" }),
    claimedAt: timestamp("claimed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("opportunity_company_id_idx").on(t.companyId),
    index("opportunity_stage_idx").on(t.stage),
    index("opportunity_owner_id_idx").on(t.ownerId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const companyRelations = relations(company, ({ one, many }) => ({
  dossier: one(companyDossier, { fields: [company.id], references: [companyDossier.companyId] }),
  registration: one(companyRegistration, { fields: [company.id], references: [companyRegistration.companyId] }),
  benefits: many(companyBenefit),
  values: many(companyValue),
  signals: many(signal),
  opportunities: many(opportunity),
}));

export const companyRegistrationRelations = relations(companyRegistration, ({ one }) => ({
  company: one(company, { fields: [companyRegistration.companyId], references: [company.id] }),
}));

export const companyBenefitRelations = relations(companyBenefit, ({ one }) => ({
  company: one(company, { fields: [companyBenefit.companyId], references: [company.id] }),
}));

export const companyValueRelations = relations(companyValue, ({ one }) => ({
  company: one(company, { fields: [companyValue.companyId], references: [company.id] }),
}));

export const companyDossierRelations = relations(companyDossier, ({ one }) => ({
  company: one(company, { fields: [companyDossier.companyId], references: [company.id] }),
}));

export const signalRelations = relations(signal, ({ one }) => ({
  company: one(company, { fields: [signal.companyId], references: [company.id] }),
}));

export const opportunityRelations = relations(opportunity, ({ one }) => ({
  company: one(company, { fields: [opportunity.companyId], references: [company.id] }),
  signal: one(signal, { fields: [opportunity.signalId], references: [signal.id] }),
}));
