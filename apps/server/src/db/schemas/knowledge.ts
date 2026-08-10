import { index, jsonb, pgTable, text, timestamp, uuid, varchar } from "drizzle-orm/pg-core";

import type { KnowledgeSection } from "@aibuddy/common";

// ============================================================================
// Knowledge base — clean-Markdown document store (agentic search, no vectors).
//
// One document = one Markdown body + a derived heading `outline` + a `summary`.
// The agent navigates it with read_doc / grep_docs / read_section; there is no
// chunk table and no pgvector.
//
// Two scopes share this table: `system` (owner_id NULL, workspace-shared,
// admin-reviewed) + `personal` (owner_id = user id, user-reviewed). No FK —
// ownership + visibility are enforced in the service. Only `ready` docs are
// visible to the agent.
// ============================================================================

export const knowledgeDocument = pgTable(
  "knowledge_document",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scope: varchar("scope", { length: 16 }).notNull().default("personal"),
    /** null for `system`; the user id for `personal`. */
    ownerId: text("owner_id"),
    title: text("title").notNull(),
    /** Original source reference (upload name, URL). */
    source: text("source"),
    /** 1–2 line overview rendered into the agent's KB map. */
    summary: text("summary"),
    /** The clean Markdown body — grep_docs searches it, read_section reads it. */
    markdown: text("markdown").notNull().default(""),
    /** Derived heading outline (anchors + line ranges + sizes). */
    outline: jsonb("outline").$type<KnowledgeSection[]>().notNull().default([]),
    status: varchar("status", { length: 16 }).notNull().default("pending"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    // Agent-visibility + review queues filter on (scope, status).
    index("knowledge_document_scope_idx").on(t.scope, t.status, t.createdAt),
    index("knowledge_document_owner_idx").on(t.ownerId, t.createdAt),
  ],
);
