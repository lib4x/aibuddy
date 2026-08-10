import { and, eq } from "drizzle-orm";

import { AppError } from "@aibuddy/backend";

import { createLogger } from "@/lib/logger";
import type { Database } from "@/db";
import { mcpServer } from "@/db/schemas";

const log = createLogger("admin-mcp-server");

export function createAdminMcpServerService(db: Database) {
  return {
    async listSystemMcpServers() {
      return db.query.mcpServer.findMany({
        where: eq(mcpServer.scope, "system"),
        orderBy: (s, { asc }) => asc(s.sortOrder),
      });
    },

    async createSystemMcpServer(data: Record<string, unknown>) {
      const [row] = await db
        .insert(mcpServer)
        .values({ ...data, scope: "system" } as typeof mcpServer.$inferInsert)
        .returning();
      log.info("admin.mcpServer.created", { mcpServerId: row.id, name: row.name });

      return { id: row.id, name: row.name };
    },

    async updateSystemMcpServer(id: string, data: Record<string, unknown>) {
      const existing = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, id), eq(mcpServer.scope, "system")),
      });
      if (!existing) {
        log.error("admin.mcpServer.notFound", { mcpServerId: id });
        throw AppError.notFound("System MCP server not found");
      }

      await db
        .update(mcpServer)
        .set({ ...data, updatedAt: new Date() } as Partial<typeof mcpServer.$inferInsert>)
        .where(eq(mcpServer.id, id));
      log.info("admin.mcpServer.updated", { mcpServerId: id });

      return null;
    },
  };
}
