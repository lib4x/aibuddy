import type {
  McpDiscoveredTool,
  McpServer,
  McpServerTool,
  McpToolPermission,
  McpToolSetting,
  McpTransportConfig,
} from "@aibuddy/common";

export interface McpServerListData {
  system: McpServer[];
  user: McpServer[];
}

export interface McpServerToolsData {
  tools: McpServerTool[];
  settings: McpToolSetting[];
}

export interface McpClient {
  listServers(): Promise<McpServerListData>;
  getServer(id: string): Promise<McpServer>;
  addServer(input: {
    name: string;
    displayName: string;
    description?: string;
    icon?: string;
    transport: McpTransportConfig;
  }): Promise<McpServer>;
  updateServer(
    id: string,
    updates: { displayName?: string; description?: string; icon?: string; transport?: McpTransportConfig },
  ): Promise<McpServer>;
  /** Toggle enabled state (non-destructive — credentials retained). Uninstall is a separate action. */
  setServerEnabled(id: string, enabled: boolean): Promise<McpServer>;
  removeServer(id: string): Promise<void>;
  installServer(input: { mcpServerId: string; credentials?: Record<string, string> }): Promise<{ tools: string[] }>;
  discoverTools(serverId: string): Promise<McpDiscoveredTool[]>;
  discoverTransport(transport: McpTransportConfig): Promise<{ tools: string[] }>;
  saveCredential(input: { mcpServerId: string; credentials: Record<string, string> }): Promise<{ saved: boolean }>;
  deleteCredential(mcpServerId: string): Promise<void>;
  listServerTools(serverId: string): Promise<McpServerToolsData>;
  refreshServerTools(serverId: string): Promise<McpServerToolsData>;
  updateToolSettings(
    serverId: string,
    settings: { toolName: string; permission: McpToolPermission }[],
  ): Promise<McpToolSetting[]>;
}
