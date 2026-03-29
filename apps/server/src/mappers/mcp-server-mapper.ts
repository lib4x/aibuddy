import type { McpAuthType, McpServer } from "@zapvol/common";

import type { mcpServer } from "@/db/schema";

type McpServerRow = typeof mcpServer.$inferSelect;

// ---- DB -> API ----

export function toMcpServer(
  row: McpServerRow,
  {
    installed = false,
    authorized = false,
    includeTransport = false,
  }: {
    installed?: boolean;
    authorized?: boolean;
    includeTransport?: boolean;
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
    installed,
    authorized,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.getTime(),
  };
}
