import type { McpDiscoveredTool, McpServer, McpServerInput, McpTransportConfig } from "@zapvol/common";

export interface McpServerListData {
  system: McpServer[];
  user: McpServer[];
}

export interface McpService {
  listServers(): Promise<McpServerListData>;
  getServer(id: string): Promise<McpServer>;
  addServer(input: { name: string; displayName: string; transport: McpTransportConfig }): Promise<McpServer>;
  updateServer(id: string, updates: { displayName?: string; transport?: McpTransportConfig }): Promise<McpServer>;
  removeServer(id: string): Promise<void>;
  installServer(input: { mcpServerId: string; credentials?: Record<string, string> }): Promise<{ tools: string[] }>;
  discoverTools(serverId: string): Promise<McpDiscoveredTool[]>;
  discoverTransport(transport: McpTransportConfig): Promise<{ tools: string[] }>;
  saveCredential(input: { mcpServerId: string; credentials: Record<string, string> }): Promise<{ saved: boolean }>;
  deleteCredential(mcpServerId: string): Promise<void>;
}
