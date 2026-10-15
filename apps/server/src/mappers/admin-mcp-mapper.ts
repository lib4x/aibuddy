import type { AdminSystemMcpServer } from "@aibuddy/common";
import { mcpAuthFieldSchema, mcpAuthTypeSchema, mcpTransportSchema } from "@aibuddy/common";

import type { mcpServer } from "@/db/schemas";

type McpServerRow = typeof mcpServer.$inferSelect;
export function toAdminMcpServer(row: McpServerRow): Omit<AdminSystemMcpServer, "oauth"> {
  return {
    id: row.id,
    name: row.name,
    displayName: row.displayName ?? row.name,
    description: row.description ?? "",
    icon: row.icon ?? "",
    author: row.author ?? "",
    transport: mcpTransportSchema.parse(row.transport),
    authType: mcpAuthTypeSchema.parse(row.authType),
    authSchema: mcpAuthFieldSchema.array().parse(row.authSchema ?? []),
    enabled: row.enabled,
    sortOrder: row.sortOrder,
    updatedAt: row.updatedAt.getTime(),
  };
}
