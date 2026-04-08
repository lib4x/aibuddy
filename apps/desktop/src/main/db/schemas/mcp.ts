import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const mcpServer = sqliteTable("mcp_server", {
  id: text("id").primaryKey(),
  name: text("name").notNull().unique(),
  displayName: text("display_name").notNull(),
  description: text("description"),
  icon: text("icon"),
  transportType: text("transport_type").notNull(), // "sse" | "http" | "stdio"
  transport: text("transport"), // JSON McpTransportConfig
  scope: text("scope").default("user").notNull(), // "system" | "user"
  enabled: integer("enabled").default(1).notNull(),
  sortOrder: integer("sort_order").default(0).notNull(),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
});

export const mcpServerTool = sqliteTable(
  "mcp_server_tool",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    inputSchema: text("input_schema"), // JSON
    category: text("category"), // "interactive" | "read_only"
    discoveredAt: integer("discovered_at").notNull(),
  },
  (t) => [index("mcp_server_tool_server_idx").on(t.serverId)],
);

export const mcpToolSetting = sqliteTable(
  "mcp_tool_setting",
  {
    id: text("id").primaryKey(),
    serverId: text("server_id").notNull(),
    toolName: text("tool_name").notNull(),
    permission: text("permission").default("ask").notNull(), // "always_allow" | "ask" | "never"
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("mcp_tool_setting_server_idx").on(t.serverId, t.toolName)],
);
