import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { user } from "./user";

// ============================================================================
// Model
// ============================================================================

export const model = pgTable(
  "model",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: varchar("slug", { length: 100 }).notNull().unique(),
    name: varchar("name", { length: 200 }).notNull(),
    description: text("description"),
    provider: varchar("provider", { length: 50 }).notNull(),
    gatewayModelId: varchar("gateway_model_id", { length: 200 }),
    providers: jsonb("providers").default([]).notNull(),
    contextWindow: integer("context_window").default(128000).notNull(),
    maxOutput: integer("max_output").default(4096).notNull(),
    inputPrice: real("input_price").default(0).notNull(),
    outputPrice: real("output_price").default(0).notNull(),
    cacheWritePrice: real("cache_write_price").default(0).notNull(),
    cacheReadPrice: real("cache_read_price").default(0).notNull(),
    threshold: real("threshold").default(0.8).notNull(),
    // Capability is not tier-scoped: models are universally accessible. Floor defaults to
    // "free" so every tier passes the (dormant) minTier gate. See isTierAccessible.
    minTier: varchar("min_tier", { length: 20 }).default("free").notNull(),
    capabilities: jsonb("capabilities").default({}).notNull(),
    // 思考档位 (ReasoningEffort)。模型属性,非前端逐轮开关。"none" = 不思考。
    reasoningEffort: varchar("reasoning_effort", { length: 20 }).default("none").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("model_slug_idx").on(t.slug),
    index("model_provider_idx").on(t.provider),
    index("model_enabled_idx").on(t.enabled),
    index("model_min_tier_idx").on(t.minTier),
    index("model_sort_order_idx").on(t.sortOrder),
  ],
);

// ============================================================================
// Tier Config
// ============================================================================

export const tierConfig = pgTable(
  "tier_config",
  {
    tier: varchar("tier", { length: 20 }).primaryKey(),
    displayName: varchar("display_name", { length: 50 }),
    description: text("description"),
    defaultModelId: uuid("default_model_id").references(() => model.id),
    compactionModelId: uuid("compaction_model_id").references(() => model.id),
    allowedTools: jsonb("allowed_tools").$type<string[]>().default([]).notNull(),
    maxSteps: integer("max_steps").default(30).notNull(),
    // Credit allotment granted per refill period. `refillPeriod` sets the cadence:
    // "daily" (free tier — resets every day, drives return visits) or "monthly" (paid).
    monthlyCredits: integer("monthly_credits").default(0).notNull(),
    refillPeriod: varchar("refill_period", { length: 20 }).default("monthly").notNull(),
    creditRate: real("credit_rate").default(1000).notNull(),
    overageStrategy: varchar("overage_strategy", { length: 20 }).default("block").notNull(),
    overageLimit: integer("overage_limit").default(0).notNull(),
    isDefault: boolean("is_default").default(false).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [index("tier_config_is_default_idx").on(t.isDefault)],
);

// ============================================================================
// User API Key
// ============================================================================

export const userApiKey = pgTable(
  "user_api_key",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: varchar("provider", { length: 50 }).notNull(),
    apiKey: text("api_key").notNull(),
    baseUrl: varchar("base_url", { length: 500 }),
    enabled: boolean("enabled").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("api_key_user_id_idx").on(t.userId),
    index("api_key_provider_idx").on(t.provider),
    uniqueIndex("api_key_user_provider_idx").on(t.userId, t.provider),
  ],
);

// ============================================================================
// User Model (BYOK)
// ============================================================================

export const userModel = pgTable(
  "user_model",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    provider: varchar("provider", { length: 50 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    contextWindow: integer("context_window").default(128000).notNull(),
    maxOutput: integer("max_output").default(4096).notNull(),
    inputPrice: real("input_price").default(0).notNull(),
    outputPrice: real("output_price").default(0).notNull(),
    cacheWritePrice: real("cache_write_price").default(0).notNull(),
    cacheReadPrice: real("cache_read_price").default(0).notNull(),
    // 思考档位 (ReasoningEffort)。BYOK 用户在自己的模型行上配置。"none" = 不思考。
    reasoningEffort: varchar("reasoning_effort", { length: 20 }).default("none").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("user_model_user_id_idx").on(t.userId),
    uniqueIndex("user_model_user_provider_slug_idx").on(t.userId, t.provider, t.slug),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const modelRelations = relations(model, ({ many }) => ({
  tierConfigsAsDefault: many(tierConfig, { relationName: "defaultModel" }),
  tierConfigsAsCompaction: many(tierConfig, { relationName: "compactionModel" }),
}));

export const tierConfigRelations = relations(tierConfig, ({ one }) => ({
  defaultModel: one(model, {
    fields: [tierConfig.defaultModelId],
    references: [model.id],
    relationName: "defaultModel",
  }),
  compactionModel: one(model, {
    fields: [tierConfig.compactionModelId],
    references: [model.id],
    relationName: "compactionModel",
  }),
}));

export const userApiKeyRelations = relations(userApiKey, ({ one }) => ({
  user: one(user, { fields: [userApiKey.userId], references: [user.id] }),
}));

export const userModelRelations = relations(userModel, ({ one }) => ({
  user: one(user, { fields: [userModel.userId], references: [user.id] }),
}));
