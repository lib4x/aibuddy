import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import type { KnowledgeSection } from "@aibuddy/common";

// Knowledge base — clean-Markdown document store (agentic search, no vectors),
// the SQLite mirror of the server's `knowledge_document`. One document = one
// Markdown body + a derived heading `outline` + a `summary`. Two scopes share the
// table: `system` (owner_id NULL, workspace-shared) + `personal` (owner_id = user
// id). Only `ready` docs are visible to the agent; ownership/visibility live in
// the service. `outline` is JSON stored as text.
export const knowledgeDocument = sqliteTable(
  "knowledge_document",
  {
    id: text("id").primaryKey(),
    scope: text("scope").notNull().default("personal"),
    ownerId: text("owner_id"),
    title: text("title").notNull(),
    source: text("source"),
    summary: text("summary"),
    markdown: text("markdown").notNull().default(""),
    outline: text("outline", { mode: "json" }).$type<KnowledgeSection[]>().notNull(),
    status: text("status").notNull().default("pending"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [
    index("knowledge_document_scope_idx").on(t.scope, t.status, t.createdAt),
    index("knowledge_document_owner_idx").on(t.ownerId, t.createdAt),
  ],
);
