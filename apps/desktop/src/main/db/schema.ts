import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

// ============================================================================
// Task
// ============================================================================

export const task = sqliteTable("task", {
  id: text("id").primaryKey(),
  title: text("title"),
  messageCount: integer("message_count").default(0).notNull(),
  isActive: integer("is_active").default(1).notNull(),
  isPinned: integer("is_pinned").default(0).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
  lastMessageAt: integer("last_message_at"),
  projectId: text("project_id"),
});

// ============================================================================
// Message
// ============================================================================

export const message = sqliteTable(
  "message",
  {
    id: text("id").primaryKey(),
    taskId: text("task_id").notNull(),
    role: text("role").notNull(),
    parts: text("parts"),
    metadata: text("metadata"),
    compression: text("compression"),
    sequenceNumber: integer("sequence_number").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [index("message_task_sequence_idx").on(t.taskId, t.sequenceNumber)],
);

// ============================================================================
// API Key (BYOK — encrypted with safeStorage)
// ============================================================================

export const apiKey = sqliteTable("api_key", {
  id: text("id").primaryKey(),
  provider: text("provider").notNull().unique(),
  encryptedKey: text("encrypted_key").notNull(),
  baseUrl: text("base_url"),
  enabled: integer("enabled").default(1).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

// ============================================================================
// User Skill (enable/disable state)
// ============================================================================

export const userSkill = sqliteTable(
  "user_skill",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    source: text("source").default("user").notNull(),
    enabled: integer("enabled").default(1).notNull(),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("user_skill_name_source_idx").on(t.name, t.source)],
);

// ============================================================================
// Model
// ============================================================================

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
  threshold: real("threshold").default(0.8).notNull(),
  minTier: text("min_tier").default("pro").notNull(),
  capabilities: text("capabilities").default("{}").notNull(),
  enabled: integer("enabled").default(1).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
});
