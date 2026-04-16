import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import { task } from "./task";

// ============================================================================
// Agent Team
// ============================================================================

export const team = pgTable(
  "team",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    taskId: uuid("task_id")
      .notNull()
      .references(() => task.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 100 }).notNull(),
    status: varchar("status", { length: 20 }).notNull().default("active"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    completedAt: timestamp("completed_at"),
  },
  (t) => [index("team_task_id_idx").on(t.taskId), index("team_status_idx").on(t.status)],
);

// ============================================================================
// Team Member
// ============================================================================

export const teamMember = pgTable(
  "team_member",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 60 }).notNull(),
    agentType: varchar("agent_type", { length: 60 }).notNull(),
    role: varchar("role", { length: 10 }).notNull().default("member"),
    status: varchar("status", { length: 20 }).notNull().default("idle"),
    modelId: varchar("model_id", { length: 100 }).notNull(),
    streamId: varchar("stream_id", { length: 100 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (t) => [index("team_member_team_id_idx").on(t.teamId)],
);

// ============================================================================
// Team Task (shared work items)
// ============================================================================

export const teamTask = pgTable(
  "team_task",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    title: varchar("title", { length: 120 }).notNull(),
    description: text("description").notNull(),
    status: varchar("status", { length: 20 }).notNull().default("pending"),
    assignedTo: uuid("assigned_to").references(() => teamMember.id, { onDelete: "set null" }),
    dependencies: jsonb("dependencies").notNull().default([]),
    result: jsonb("result"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    claimedAt: timestamp("claimed_at"),
    completedAt: timestamp("completed_at"),
  },
  (t) => [index("team_task_team_id_idx").on(t.teamId), index("team_task_team_status_idx").on(t.teamId, t.status)],
);

// ============================================================================
// Team Message (inter-member communication)
// ============================================================================

export const teamMessage = pgTable(
  "team_message",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id")
      .notNull()
      .references(() => team.id, { onDelete: "cascade" }),
    fromMemberId: varchar("from_member_id", { length: 100 }).notNull(),
    toMemberId: varchar("to_member_id", { length: 100 }).notNull(),
    content: text("content").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    readAt: timestamp("read_at"),
  },
  (t) => [
    index("team_message_team_unread_idx").on(t.teamId, t.readAt),
    index("team_message_to_unread_idx").on(t.toMemberId, t.readAt),
  ],
);
