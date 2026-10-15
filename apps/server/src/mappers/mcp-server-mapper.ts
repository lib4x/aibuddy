import type { McpAuthType, McpServer, McpServerTool, McpToolSetting } from "@aibuddy/common";

import type { mcpServer, mcpServerTool, userMcpTool } from "@/db/schemas";

type McpServerRow = typeof mcpServer.$inferSelect;
type McpServerToolRow = typeof mcpServerTool.$inferSelect;
type UserMcpToolRow = typeof userMcpTool.$inferSelect;

// ---- DB -> API ----

export function toMcpServer(
  row: McpServerRow,
  {
    installed = false,
    authorized = false,
    includeTransport = false,
    enabled,
  }: {
    installed?: boolean;
    authorized?: boolean;
    includeTransport?: boolean;
    /** Override the enabled flag — system servers pass the per-user credential.enabled; user servers fall back to row.enabled. */
    enabled?: boolean;
  } = {},
): McpServer {
  const transport = row.transport as { type: string };
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName ?? row.name,
    description: row.description,
    icon: row.icon,
    author: row.author,
    transportType: transport.type as McpServer["transportType"],
    transport: includeTransport ? (row.transport as McpServer["transport"]) : undefined,
    scope: row.scope as McpServer["scope"],
    projectId: row.projectId,
    minTier: row.minTier,
    authType: row.authType as McpAuthType,
    authSchema: row.authSchema as McpServer["authSchema"],
    published: row.scope === "system" ? row.enabled : undefined,
    installed,
    authorized,
    enabled: enabled ?? row.enabled,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.getTime(),
  };
}

// ---- McpServerTool: DB -> API ----

export function toMcpServerTool(row: McpServerToolRow): McpServerTool {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    inputSchema: row.inputSchema as McpServerTool["inputSchema"],
    category: row.category as McpServerTool["category"],
    discoveredAt: row.discoveredAt.getTime(),
  };
}

// ---- UserMcpToolSetting: DB -> API ----

export function toMcpToolSetting(row: UserMcpToolRow): McpToolSetting {
  return {
    toolName: row.toolName,
    permission: row.permission as McpToolSetting["permission"],
  };
}
