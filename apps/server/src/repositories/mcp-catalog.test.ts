import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";

import type { Database } from "@/db";
import * as schema from "@/db/schemas";
import { toMcpServer } from "@/mappers/mcp-server-mapper";

import { createMcpRepository } from "./mcp-repository";

test("catalog visibility includes this user's existing installs alongside published servers", async () => {
  const queries: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(
    async (sql, params) => {
      queries.push({ sql, params });
      return { rows: [] };
    },
    { schema },
  );
  await createMcpRepository(db as unknown as Database).listServers("catalog-owner");
  const query = queries.find((query) => query.sql.includes('from "mcp_server"'));
  assert.ok(query);
  assert.match(query.sql, /"enabled" = \$\d+ or/);
  assert.match(
    query.sql,
    /in \(select "mcp_server_id" from "mcp_server_credential" where "mcp_server_credential"\."user_id" =/,
  );
  assert.equal(query.params.filter((value) => value === "catalog-owner").length, 2);
});
test("unpublished status does not overwrite an installed user's enabled setting", () => {
  const row = {
    id: "server",
    name: "server",
    displayName: "Server",
    scope: "system",
    enabled: false,
    transport: { type: "http", url: "https://example.com" },
    createdAt: new Date(),
    updatedAt: new Date(),
  } as typeof schema.mcpServer.$inferSelect;
  const mapped = toMcpServer(row, { installed: true, authorized: true, enabled: true });
  assert.equal(mapped.published, false);
  assert.equal(mapped.enabled, true);
  assert.equal(mapped.installed, true);
});
