import { boolean, doublePrecision, index, integer, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

// ============================================================================
// Model Usage — product-lane metering of every model interaction.
// See docs/model-interaction-observability-design.md.
//
// Append-only; one row per ModelInteraction emitted at the @aibuddy/ai boundary
// and the agent-loop step hook. `user_id` nullable = unattributed (the
// "bell"). No foreign keys on purpose: metering must never fail because a
// referenced row was pruned or attribution is missing.
// ============================================================================

export const modelUsage = pgTable(
  "model_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Idempotency key for downstream billing dedup (Phase 2). Nullable for now.
    requestId: varchar("request_id", { length: 128 }),
    userId: text("user_id"),
    source: varchar("source", { length: 32 }).notNull(),
    // text (not uuid FK): metering tolerates any id shape and never joins-block.
    taskId: text("task_id"),
    conversationId: text("conversation_id"),
    provider: varchar("provider", { length: 64 }).notNull(),
    modelId: varchar("model_id", { length: 128 }).notNull(),
    byok: boolean("byok").default(false).notNull(),
    inputTokens: integer("input_tokens").default(0).notNull(),
    outputTokens: integer("output_tokens").default(0).notNull(),
    totalTokens: integer("total_tokens").default(0).notNull(),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    reasoningTokens: integer("reasoning_tokens"),
    outcome: varchar("outcome", { length: 16 }).notNull(),
    errorKind: varchar("error_kind", { length: 64 }),
    durationMs: integer("duration_ms"),
    // Model cost in USD, priced at write time from the `model` price table (so a later price
    // change never rewrites history). Null = model missing from the price table, or a row
    // written before this column existed.
    costUsd: doublePrecision("cost_usd"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // Per-user activity over time — heatmap / totals / streaks.
    index("model_usage_user_created_idx").on(t.userId, t.createdAt),
    // Per-source cost — "which feature spends the most".
    index("model_usage_source_created_idx").on(t.source, t.createdAt),
    index("model_usage_task_idx").on(t.taskId),
  ],
);
