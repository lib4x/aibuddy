import type {
  McpDiscoveredTool,
  McpServer,
  McpToolPermission,
  McpToolSetting,
  McpTransportConfig,
} from "@aibuddy/common";

import type { McpServerListData, McpServerToolsData } from "../../contracts/mcp.contract";
import type { RequestFn } from "../request";

export function createMcpModule(request: RequestFn) {
  return {
    listServers: () => request<McpServerListData>("/api/mcp-servers"),

    getServer: (id: string) => request<McpServer>(`/api/mcp-servers/${id}`),

    addServer: (input: {
      name: string;
      displayName: string;
      description?: string;
      icon?: string;
      transport: McpTransportConfig;
    }) =>
      request<McpServer>("/api/mcp-servers", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    updateServer: (
      id: string,
      updates: { displayName?: string; description?: string; icon?: string; transport?: McpTransportConfig },
    ) =>
      request<McpServer>(`/api/mcp-servers/${id}`, {
        method: "PATCH",
        body: JSON.stringify(updates),
      }),

    setServerEnabled: (id: string, enabled: boolean) =>
      request<McpServer>(`/api/mcp-servers/${id}/enabled`, {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      }),

    removeServer: (id: string) => request<void>(`/api/mcp-servers/${id}`, { method: "DELETE" }),

    installServer: (input: { mcpServerId: string; credentials?: Record<string, string> }) =>
      request<{ tools: string[] }>("/api/mcp-servers/install", {
        method: "POST",
        body: JSON.stringify(input),
      }),

    discoverTools: async (serverId: string) => {
      const res = await request<{ tools: McpDiscoveredTool[] }>(`/api/mcp-servers/${serverId}/tools`, {
        method: "POST",
      });
      return res.tools ?? [];
    },

    discoverTransport: (transport: McpTransportConfig) =>
      request<{ tools: string[] }>("/api/mcp-servers/discover", {
        method: "POST",
        body: JSON.stringify({ transport }),
      }),

    saveCredential: (input: { mcpServerId: string; credentials: Record<string, string> }) =>
      request<{ saved: boolean }>("/api/mcp-servers/credentials", {
        method: "PUT",
        body: JSON.stringify(input),
      }),

    deleteCredential: (mcpServerId: string) =>
      request<void>(`/api/mcp-servers/credentials?mcpServerId=${mcpServerId}`, {
        method: "DELETE",
      }),

    listServerTools: (serverId: string) => request<McpServerToolsData>(`/api/mcp-servers/${serverId}/tools`),

    refreshServerTools: (serverId: string) =>
      request<McpServerToolsData>(`/api/mcp-servers/${serverId}/tools/refresh`, {
        method: "POST",
      }),

    updateToolSettings: (serverId: string, settings: { toolName: string; permission: McpToolPermission }[]) =>
      request<McpToolSetting[]>(`/api/mcp-servers/${serverId}/tools/settings`, {
        method: "PUT",
        body: JSON.stringify({ settings }),
      }),
  };
}
