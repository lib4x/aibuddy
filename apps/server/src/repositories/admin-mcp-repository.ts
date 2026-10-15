import { and, eq } from "drizzle-orm";

import type { AdminCreateMcpServerInput, AdminSystemMcpServer, AdminUpdateMcpServerInput } from "@aibuddy/common";

import type { Database } from "@/db";
import { mcpServer } from "@/db/schemas";
import { toAdminMcpServer } from "@/mappers/admin-mcp-mapper";

type Entry = Omit<AdminSystemMcpServer, "oauth">;
export interface AdminMcpRepository {
  list(): Promise<Entry[]>;
  find(id: string): Promise<Entry | null>;
  findByName(name: string): Promise<Entry | null>;
  create(input: AdminCreateMcpServerInput): Promise<{ id: string; name: string }>;
  update(id: string, input: AdminUpdateMcpServerInput): Promise<void>;
}
export function createAdminMcpRepository(db: Database): AdminMcpRepository {
  return {
    async list() {
      const rows = await db.query.mcpServer.findMany({
        where: eq(mcpServer.scope, "system"),
        orderBy: (s, { asc }) => [asc(s.sortOrder), asc(s.name)],
      });
      return rows.map(toAdminMcpServer);
    },
    async find(id) {
      const row = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.id, id), eq(mcpServer.scope, "system")),
      });
      return row ? toAdminMcpServer(row) : null;
    },
    async findByName(name) {
      const row = await db.query.mcpServer.findFirst({
        where: and(eq(mcpServer.name, name), eq(mcpServer.scope, "system")),
      });
      return row ? toAdminMcpServer(row) : null;
    },
    async create(input) {
      const [row] = await db
        .insert(mcpServer)
        .values({ ...input, scope: "system", enabled: false })
        .returning({ id: mcpServer.id, name: mcpServer.name });
      return row;
    },
    async update(id, input) {
      await db
        .update(mcpServer)
        .set({ ...input, updatedAt: new Date() })
        .where(and(eq(mcpServer.id, id), eq(mcpServer.scope, "system")));
    },
  };
}
