import type {
  AdminCreateMcpServerInput,
  AdminMcpTestResult,
  AdminSystemMcpServer,
  AdminTestMcpServerInput,
  AdminUpdateMcpServerInput,
  McpTransportConfig,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/core";

import { injectCredentials } from "@/lib/inject-credentials";
import { mcpClientManager } from "@/lib/mcp-client-manager";
import { getMcpOAuthConfig } from "@/lib/mcp-oauth-config";
import type { AdminMcpRepository } from "@/repositories/admin-mcp-repository";

export interface AdminMcpServerService {
  listSystemMcpServers(): Promise<AdminSystemMcpServer[]>;
  createSystemMcpServer(data: AdminCreateMcpServerInput): Promise<{ id: string; name: string }>;
  updateSystemMcpServer(id: string, data: AdminUpdateMcpServerInput): Promise<null>;
  testSystemMcpServer(data: AdminTestMcpServerInput): Promise<AdminMcpTestResult>;
}
// Reject broken public templates at publication time, while allowing unfinished drafts.
export function validateMcpPublication(
  server: Pick<AdminSystemMcpServer, "authType" | "authSchema" | "transport">,
  oauthConfigured: boolean,
): void {
  if (server.authType === "oauth" && !oauthConfigured)
    throw AppError.validation("OAuth provider is not configured on the server");
  const fields = server.authSchema;
  if (!["none", "oauth"].includes(server.authType) && !fields.length)
    throw AppError.validation("Add credential fields before publishing");
  const values = server.transport.type === "stdio" ? server.transport.env : server.transport.headers;
  const placeholders = new Set(
    Object.values(values ?? {}).flatMap((value) => [...value.matchAll(/\{\{(\w+)}}/g)].map((match) => match[1])),
  );
  const keys = new Set(["none", "oauth"].includes(server.authType) ? [] : fields.map((field) => field.key));
  if (server.authType === "oauth" && server.transport.type === "stdio")
    throw AppError.validation("OAuth requires HTTP or SSE transport");
  for (const key of placeholders)
    if (!keys.has(key)) throw AppError.validation(`Unknown credential placeholder: ${key}`);
  for (const field of fields)
    if (field.required && !placeholders.has(field.key) && !["none", "oauth"].includes(server.authType))
      throw AppError.validation(`Map required credential ${field.key} in Headers or environment variables`);
}
export function createAdminMcpServerService(
  repo: AdminMcpRepository,
  testConnection: (transport: McpTransportConfig) => Promise<{ tools: string[] }> = (transport) =>
    mcpClientManager.testConnection(transport),
): AdminMcpServerService {
  return {
    async listSystemMcpServers() {
      return (await repo.list()).map((row) => {
        const config = getMcpOAuthConfig(row.name);
        return {
          ...row,
          oauth: { configured: Boolean(config), scope: config?.scope ?? "", callbackPath: "/api/mcp-oauth/callback" },
        };
      });
    },
    async createSystemMcpServer(data) {
      if (await repo.findByName(data.name)) throw AppError.conflict("A connector with this identifier already exists");
      return repo.create(data);
    },
    async updateSystemMcpServer(id, data) {
      const existing = await repo.find(id);
      if (!existing) throw AppError.notFound("System MCP server not found");
      const updated = { ...existing, ...data };
      if (updated.enabled) validateMcpPublication(updated, Boolean(getMcpOAuthConfig(existing.name)));
      await repo.update(id, data);
      return null;
    },
    async testSystemMcpServer(data) {
      const transport = injectCredentials(data.transport, data.credentials);
      if (data.authType === "oauth") {
        if (transport.type === "stdio" || !data.credentials.access_token)
          throw AppError.validation("Provide a temporary access token for OAuth testing");
        transport.headers = { ...transport.headers, Authorization: `Bearer ${data.credentials.access_token}` };
      }
      const values = transport.type === "stdio" ? transport.env : transport.headers;
      if (Object.values(values ?? {}).some((value) => /\{\{\w+}}/.test(value)))
        throw AppError.validation("Supply all test credentials before testing");
      const result = await testConnection(transport);
      return { tools: result.tools, testedAt: Date.now() };
    },
  };
}
