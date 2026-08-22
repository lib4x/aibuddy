import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const model = sqliteTable("model", {
  id: text("id").primaryKey(),
  slug: text("slug").unique().notNull(),
  name: text("name").notNull(),
  description: text("description"),
  provider: text("provider").notNull(),
  providers: text("providers").default("[]").notNull(),
  contextWindow: integer("context_window").default(128000).notNull(),
  maxOutput: integer("max_output").default(4096).notNull(),
  inputPrice: real("input_price").default(0).notNull(),
  outputPrice: real("output_price").default(0).notNull(),
  cacheWritePrice: real("cache_write_price").default(0).notNull(),
  cacheReadPrice: real("cache_read_price").default(0).notNull(),
  threshold: real("threshold").default(0.8).notNull(),
  minTier: text("min_tier").default("pro").notNull(),
  capabilities: text("capabilities").default("{}").notNull(),
  // 思考档位 (ReasoningEffort)。模型属性,非前端逐轮开关。"none" = 不思考。
  reasoningEffort: text("reasoning_effort").default("none").notNull(),
  enabled: integer("enabled").default(1).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
});
