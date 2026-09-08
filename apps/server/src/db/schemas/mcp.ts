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
    minTier: varchar("min_tier", { length: 20 }).default("free").notNull(),
    authType: varchar("auth_type", { length: 16 }).default("none").notNull(),
    authSchema: jsonb("auth_schema"),
    enabled: boolean("enabled").default(true).notNull(),
    sortOrder: integer("sort_order").default(0).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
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
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("mcp_cred_user_id_idx").on(t.userId),
    index("mcp_cred_server_id_idx").on(t.mcpServerId),
    uniqueIndex("mcp_cred_user_server_idx").on(t.userId, t.mcpServerId),
  ],
);

// ============================================================================
// MCP Server Tool (discovered tools, shared across users)
// ============================================================================

export const mcpServerTool = pgTable(
  "mcp_server_tool",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    mcpServerId: uuid("mcp_server_id")
      .notNull()
      .references(() => mcpServer.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 128 }).notNull(),
    description: text("description"),
    inputSchema: jsonb("input_schema"),
    category: varchar("category", { length: 32 }),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("mcp_tool_server_id_idx").on(t.mcpServerId),
    uniqueIndex("mcp_tool_server_name_idx").on(t.mcpServerId, t.name),
  ],
);

// ============================================================================
// User MCP Tool Setting (per-user, per-tool permission)
// ============================================================================

export const userMcpTool = pgTable(
  "user_mcp_tool",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    mcpServerId: uuid("mcp_server_id")
      .notNull()
      .references(() => mcpServer.id, { onDelete: "cascade" }),
    toolName: varchar("tool_name", { length: 128 }).notNull(),
    permission: varchar("permission", { length: 32 }).default("always_allow").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("user_tool_setting_user_idx").on(t.userId),
    index("user_tool_setting_server_idx").on(t.mcpServerId),
    uniqueIndex("user_tool_setting_user_server_tool_idx").on(t.userId, t.mcpServerId, t.toolName),
  ],
);

// ============================================================================
// Relations
// ============================================================================

export const mcpServerRelations = relations(mcpServer, ({ one, many }) => ({
  user: one(user, { fields: [mcpServer.userId], references: [user.id] }),
  project: one(project, { fields: [mcpServer.projectId], references: [project.id] }),
  userCredentials: many(mcpServerCredential),
  tools: many(mcpServerTool),
  toolSettings: many(userMcpTool),
}));

export const mcpServerCredentialRelations = relations(mcpServerCredential, ({ one }) => ({
  user: one(user, { fields: [mcpServerCredential.userId], references: [user.id] }),
  mcpServer: one(mcpServer, { fields: [mcpServerCredential.mcpServerId], references: [mcpServer.id] }),
}));

export const mcpServerToolRelations = relations(mcpServerTool, ({ one }) => ({
  mcpServer: one(mcpServer, { fields: [mcpServerTool.mcpServerId], references: [mcpServer.id] }),
}));

export const userMcpToolRelations = relations(userMcpTool, ({ one }) => ({
  user: one(user, { fields: [userMcpTool.userId], references: [user.id] }),
  mcpServer: one(mcpServer, { fields: [userMcpTool.mcpServerId], references: [mcpServer.id] }),
}));
