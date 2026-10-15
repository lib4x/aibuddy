import { integer, jsonb, pgTable, timestamp, uuid } from "drizzle-orm/pg-core";

import type { StudioCase, StudioRun, StudioSpec, StudioVersion } from "@aibuddy/common";

import { agent } from "./agent";
import { chatConversation } from "./chat";

export const agentStudio = pgTable("agent_studio", {
  agentId: uuid("agent_id")
    .primaryKey()
    .references(() => agent.id, { onDelete: "cascade" }),
  revision: integer("revision").notNull().default(0),
  draft: jsonb("draft").$type<StudioSpec>().notNull(),
  cases: jsonb("cases").$type<StudioCase[]>().notNull().default([]),
  runs: jsonb("runs").$type<StudioRun[]>().notNull().default([]),
  versions: jsonb("versions").$type<StudioVersion[]>().notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const studioPreview = pgTable("studio_preview", {
  conversationId: uuid("conversation_id")
    .primaryKey()
    .references(() => chatConversation.id, { onDelete: "cascade" }),
  agentId: uuid("agent_id")
    .notNull()
    .references(() => agent.id, { onDelete: "cascade" }),
  spec: jsonb("spec").$type<StudioSpec>().notNull(),
});
