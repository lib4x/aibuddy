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

/** Raw resolved server data from DB — before OAuth refresh or credential injection */
export interface RawResolvedServer {
  id: string;
  name: string;
  displayName: string;
  icon?: string;
  scope: "system" | "user";
  transport: McpTransportConfig;
  authType: string;
  /** Raw credential content (JSON string). null if no credential. */
  credentialContent: string | null;
  credentialId: string | null;
  credentialUpdatedAt: Date | null;
  /** For user-scope servers that have embedded credentials */
  embeddedCredentials: string | null;
}

export interface McpRepository {
  // ── Server CRUD ──
  listServers(userId: string): Promise<McpServerListData>;
  getServer(userId: string, id: string): Promise<McpServer | null>;
  addServer(
    userId: string,
    input: { name: string; displayName: string; description?: string; icon?: string; transport: McpTransportConfig },
  ): Promise<McpServer>;
  updateServer(
    userId: string,
    id: string,
    updates: {
      name?: string;
      displayName?: string;
      description?: string;
      icon?: string;
      command?: string;
      args?: string[];
      env?: Record<string, string>;
      enabled?: boolean;
      transport?: McpTransportConfig;
    },
  ): Promise<McpServer>;
  /**
   * Toggle a server's per-user enabled state (non-destructive — credentials retained).
   * User scope → mcpServer.enabled; system scope → the user's credential.enabled.
   */
  setServerEnabled(userId: string, id: string, enabled: boolean): Promise<McpServer>;
  removeServer(userId: string, id: string): Promise<void>;

  // ── Install / Credentials ──
  installServer(userId: string, mcpServerId: string, credentials?: Record<string, string>): Promise<McpServer>;
  saveCredential(userId: string, mcpServerId: string, credentials: Record<string, string>): Promise<void>;
  deleteCredential(userId: string, mcpServerId: string): Promise<void>;
  /** Persist refreshed OAuth tokens back to credential store */
  updateCredentialContent(credentialId: string, content: string): Promise<void>;

  // ── Resolve (raw — no OAuth refresh, no credential injection) ──
  resolveServerRaw(userId: string, serverId: string): Promise<RawResolvedServer>;

  // ── Tools ──
  listServerTools(serverId: string): Promise<McpServerTool[]>;
  syncTools(serverId: string, discovered: McpDiscoveredTool[]): Promise<McpServerTool[]>;

  // ── Tool settings ──
  getToolSettings(userId: string, serverId: string): Promise<McpToolSetting[]>;
  updateToolSettings(
    userId: string,
    serverId: string,
    settings: { toolName: string; permission: McpToolPermission }[],
  ): Promise<McpToolSetting[]>;
  loadUserToolPermissions(
    userId: string,
    servers: { id: string; name: string }[],
  ): Promise<Map<string, McpToolPermission>>;
}
