import assert from "node:assert/strict";
import { test } from "node:test";

import { createMcpServerSchema, mcpTransportSchema, updateMcpServerSchema } from "./mcp";

test("connector create preserves HTTP transport and metadata", () => {
  const input = {
    name: "custom",
    displayName: "My connector",
    description: "Search documents",
    icon: "data:image/png;base64,abc",
    transport: { type: "http", url: "https://example.com/mcp", headers: { Authorization: "Bearer test" } },
  };
  assert.deepEqual(createMcpServerSchema.parse(input), input);
});
test("legacy stdio create remains accepted", () => {
  assert.equal(createMcpServerSchema.parse({ name: "legacy", command: "npx" }).command, "npx");
  assert.equal(createMcpServerSchema.safeParse({ name: "missing" }).success, false);
});
test("editing preserves SSE and permits clearing metadata", () => {
  const input = {
    displayName: "Updated",
    description: "",
    icon: "",
    transport: { type: "sse", url: "https://example.com/sse" },
  };
  assert.deepEqual(updateMcpServerSchema.parse(input), input);
});
test("invalid imported transports are rejected", () => {
  for (const input of [
    { type: "http", url: "file:///tmp/test" },
    { type: "stdio", command: " " },
    { type: "http", url: "https://example.com", headers: { token: 42 } },
  ])
    assert.equal(mcpTransportSchema.safeParse(input).success, false);
});
