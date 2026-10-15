import assert from "node:assert/strict";
import { test } from "node:test";

import type { AdminSystemMcpServer, McpTransportConfig } from "@aibuddy/common";
import { adminCreateMcpServerSchema, adminUpdateMcpServerSchema } from "@aibuddy/common";

import type { AdminMcpRepository } from "@/repositories/admin-mcp-repository";

import { createAdminMcpServerService, validateMcpPublication } from "./admin-mcp-server-service";

const entry: Omit<AdminSystemMcpServer, "oauth"> = {
  id: "test",
  name: "test",
  displayName: "Test",
  description: "",
  icon: "",
  author: "",
  transport: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer {{apiKey}}" } },
  authType: "api_key",
  authSchema: [{ key: "apiKey", label: "API Key", type: "password", required: true }],
  enabled: false,
  sortOrder: 0,
  updatedAt: 0,
};
function setup(initial = entry) {
  const writes: unknown[] = [];
  let tested: McpTransportConfig | undefined;
  const repo: AdminMcpRepository = {
    list: async () => [initial],
    find: async () => initial,
    findByName: async () => null,
    create: async (value) => {
      writes.push(value);
      return { id: "new", name: value.name };
    },
    update: async (_id, value) => {
      writes.push(value);
    },
  };
  const service = createAdminMcpServerService(repo, async (value) => {
    tested = value;
    return { tools: ["search"] };
  });
  return { service, writes, getTested: () => tested };
}
test("new connectors default unpublished; stable identifiers cannot be edited", () => {
  const parsed = adminCreateMcpServerSchema.parse(entry);
  assert.equal(parsed.enabled, false);
  assert.equal(adminCreateMcpServerSchema.safeParse({ ...entry, enabled: true }).success, false);
  assert.equal(adminUpdateMcpServerSchema.safeParse({ name: "renamed" }).success, false);
  assert.equal(
    adminCreateMcpServerSchema.safeParse({ ...entry, authSchema: [entry.authSchema[0], entry.authSchema[0]] }).success,
    false,
  );
});
test("publishing requires valid credential mappings and OAuth readiness", () => {
  assert.doesNotThrow(() => validateMcpPublication(entry, false));
  assert.throws(() => validateMcpPublication({ ...entry, authSchema: [] }, false), /credential fields/);
  assert.throws(
    () => validateMcpPublication({ ...entry, transport: { type: "http", url: "https://example.com" } }, false),
    /Map required credential/,
  );
  assert.throws(() => validateMcpPublication({ ...entry, authType: "none" }, false), /Unknown credential/);
  assert.throws(() => validateMcpPublication({ ...entry, authType: "oauth" }, false), /OAuth provider/);
  assert.doesNotThrow(() =>
    validateMcpPublication(
      { authType: "oauth", authSchema: [], transport: { type: "http", url: "https://example.com" } },
      true,
    ),
  );
});
test("unpublishing works even when an existing configuration is incomplete", async () => {
  const { service, writes } = setup({ ...entry, enabled: true, authSchema: [] });
  await service.updateSystemMcpServer("test", { enabled: false });
  assert.deepEqual(writes, [{ enabled: false }]);
});
test("published edits are validated and all display metadata is persisted", async () => {
  const { service, writes } = setup({ ...entry, enabled: true });
  await assert.rejects(service.updateSystemMcpServer("test", { authSchema: [] }), /credential fields/);
  assert.equal(writes.length, 0);
  const metadata = { description: "Updated", icon: "data:image/png;base64,abc", author: "Author", sortOrder: 3 };
  await service.updateSystemMcpServer("test", metadata);
  assert.deepEqual(writes, [metadata]);
});
test("test credentials are injected only into temporary connection config, never persisted", async () => {
  const { service, writes, getTested } = setup();
  await service.testSystemMcpServer({
    authType: "api_key",
    transport: entry.transport,
    credentials: { apiKey: "temporary" },
  });
  assert.deepEqual(getTested(), {
    type: "http",
    url: "https://example.com/mcp",
    headers: { Authorization: "Bearer temporary" },
  });
  assert.equal(writes.length, 0);
  assert.equal(entry.transport.type === "http" && entry.transport.headers?.Authorization, "Bearer {{apiKey}}");
  await assert.rejects(
    service.testSystemMcpServer({ authType: "api_key", transport: entry.transport, credentials: {} }),
    /test credentials/,
  );
});
