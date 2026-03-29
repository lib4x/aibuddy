import { relations } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

import { project } from "./project";
import { user } from "./user";

// ============================================================================
// MCP Server
// ============================================================================

export const mcpServer = pgTable(
  "mcp_server",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 64 }).notNull(),
    displayName: varchar("display_name", { length: 128 }),
    description: text("description"),
    icon: varchar("icon", { length: 128 }),
    author: varchar("author", { length: 128 }),
    transport: jsonb("transport").notNull(),
    credentials: text("credentials"),
    scope: varchar("scope", { length: 16 }).default("user").notNull(),
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    projectId: uuid("project_id").references(() => project.id, { onDelete: "cascade" }),
    minTier: varchar("min_tier", { length: 20 }).default("pro").notNull(),
    authType: varchar("auth_type", { length: 16 }).default("none").notNull(),
    authSchema: jsonb("auth_schema"),
    enabled: boolean("enabled").default(true).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("mcp_server_scope_idx").on(t.scope),
    index("mcp_server_user_id_idx").on(t.userId),
    index("mcp_server_enabled_idx").on(t.enabled),
    index("mcp_server_sort_order_idx").on(t.sortOrder),
    uniqueIndex("mcp_server_name_scope_user_idx").on(t.name, t.scope, t.userId),
  ],
);

// ============================================================================
// MCP Server Credential
// ============================================================================

export const mcpServerCredential = pgTable(
  "mcp_server_credential",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    mcpServerId: uuid("mcp_server_id")
      .notNull()
      .references(() => mcpServer.id, { onDelete: "cascade" }),
    credentials: text("credentials").notNull(),
    enabled: boolean("enabled").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (t) => [
    index("mcp_cred_user_id_idx").on(t.userId),
    index("mcp_cred_server_id_idx").on(t.mcpServerId),
    uniqueIndex("mcp_cred_user_server_idx").on(t.userId, t.mcpServerId),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const mcpServerRelations = relations(mcpServer, ({ one, many }) => ({
  user: one(user, { fields: [mcpServer.userId], references: [user.id] }),
  project: one(project, { fields: [mcpServer.projectId], references: [project.id] }),
  userCredentials: many(mcpServerCredential),
}));

export const mcpServerCredentialRelations = relations(mcpServerCredential, ({ one }) => ({
  user: one(user, { fields: [mcpServerCredential.userId], references: [user.id] }),
  mcpServer: one(mcpServer, { fields: [mcpServerCredential.mcpServerId], references: [mcpServer.id] }),
}));
