/**
 * Compaction audit tables.
 *
 * Two tables with 1:N relationship:
 *   - `compaction_production`:  records of compaction-artifact production events
 *     (C2 Ct LLM compress / C1 dedup placeholder / D1 drop placeholder / Cr round summary)
 *   - `compaction_application`: records of when a produced artifact is applied to a prefix
 *     (setup phase decisions in prepareRoundMessages + step-time activations in stepCompactor)
 *
 * Designed for observability — Phase R replay does NOT write application records
 * (it's "continuation of past decision", not a new action). Only new activations are recorded.
 *
 * See marketing doc § 整体执行模型 → 压缩审计 + walkthrough doc §11.
 */

import { relations } from "drizzle-orm";
import { index, integer, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { task } from "./task";

// ============================================================================
// compaction_production — 压缩物生产事件
// ============================================================================

export const compactionProduction = pgTable(
  "compaction_production",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** 该压缩物源于哪轮(round-scoped 才有,如 Cr) */
    assistantId: uuid("assistant_id"),

    productionType: varchar("production_type", { length: 32 }).notNull(),
    triggeredBy: varchar("triggered_by", { length: 32 }).notNull(),

    /** Raw 数据引用(JSONB:RawDataRef discriminated union) */
    rawDataRef: jsonb("raw_data_ref"),
    rawSizeBytes: integer("raw_size_bytes"),
    /** 内联压缩后内容(< 5K typically) */
    compactedData: jsonb("compacted_data"),
    compactedSizeBytes: integer("compacted_size_bytes"),

    toolCallId: text("tool_call_id"),
    toolName: text("tool_name"),
    metadata: jsonb("metadata"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [
    index("compaction_production_task_id_idx").on(t.taskId, t.createdAt),
    index("compaction_production_assistant_id_idx").on(t.assistantId, t.productionType),
    index("compaction_production_tool_call_id_idx").on(t.toolCallId),
  ],
);

// ============================================================================
// compaction_application — 压缩物应用事件
// ============================================================================

export const compactionApplication = pgTable(
  "compaction_application",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    /** 应用发生在哪轮 */
    assistantId: uuid("assistant_id"),

    applicationType: varchar("application_type", { length: 32 }).notNull(),
    triggeredBy: varchar("triggered_by", { length: 32 }).notNull(),

    /** 哪个 step(stepCompactor stepIndex);setup phase 为 NULL */
    stepIndex: integer("step_index"),
    /** 'setup' / 'phase_4_cr' / 'phase_4_5_k_recent' / 'phase_5_d1' */
    phase: varchar("phase", { length: 24 }),
    /** 同一 step 内顺序(0-based);setup phase 为 NULL */
    seqInStep: integer("seq_in_step"),

    /**
     * 指向所应用的压缩物(production_id FK)。
     * setOnDelete null:产物被清除时 application 仍保留(audit 完整性优先)。
     * NULL 表示应用不指向单个 production(如 setup_dropped 是整 round drop 决策)。
     */
    productionId: uuid("production_id").references(() => compactionProduction.id, { onDelete: "set null" }),

    tokensBefore: integer("tokens_before"),
    tokensAfter: integer("tokens_after"),

    metadata: jsonb("metadata"),
    appliedAt: timestamp("applied_at").defaultNow().notNull(),
  },
  (t) => [
    index("compaction_application_task_id_idx").on(t.taskId, t.appliedAt),
    index("compaction_application_step_idx").on(t.taskId, t.assistantId, t.stepIndex, t.seqInStep),
    index("compaction_application_production_id_idx").on(t.productionId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const compactionProductionRelations = relations(compactionProduction, ({ one, many }) => ({
  task: one(task, { fields: [compactionProduction.taskId], references: [task.id] }),
  applications: many(compactionApplication),
}));

export const compactionApplicationRelations = relations(compactionApplication, ({ one }) => ({
  task: one(task, { fields: [compactionApplication.taskId], references: [task.id] }),
  production: one(compactionProduction, {
    fields: [compactionApplication.productionId],
    references: [compactionProduction.id],
  }),
}));
