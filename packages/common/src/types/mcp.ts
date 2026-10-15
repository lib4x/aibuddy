// ============================================================================
// 传输配置
// ============================================================================

interface McpSseTransport {
  type: "sse";
  url: string;
  headers?: Record<string, string>;
}

interface McpHttpTransport {
  type: "http";
  url: string;
  headers?: Record<string, string>;
}

interface McpStdioTransport {
  type: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export type McpTransportConfig = McpSseTransport | McpHttpTransport | McpStdioTransport;

// ============================================================================
// 鉴权
// ============================================================================

export type McpAuthType = "none" | "api_key" | "bearer_token" | "oauth" | "custom";

export interface McpAuthFieldDef {
  key: string;
  label: string;
  type: "string" | "password";
  required: boolean;
  placeholder?: string;
  helpUrl?: string;
}

// ============================================================================
// 客户端可见类型
// ============================================================================

export interface McpServer {
  id: string;
  name: string;
  displayName: string;
  description: string | null;
  icon: string | null;
  author: string | null;
  transportType: McpTransportConfig["type"];
  transport?: McpTransportConfig;
  scope: "system" | "user";
  projectId: string | null;
  minTier: string;
  authType: McpAuthType;
  authSchema: McpAuthFieldDef[] | null;
  /** System catalog visibility; independent of the user’s enabled state. */
  published?: boolean;
  installed: boolean;
  authorized: boolean;
  enabled: boolean;
  sortOrder: number;
  createdAt: number;
}

export type McpToolPermission = "always_allow" | "ask" | "never";

export type McpToolCategory = "interactive" | "read_only";

export interface McpServerTool {
  id: string;
  name: string;
  description: string | null;
  inputSchema: Record<string, unknown> | null;
  category: McpToolCategory | null;
  discoveredAt: number;
}

export interface McpToolSetting {
  toolName: string;
  permission: McpToolPermission;
}

export interface McpServerInput {
  name: string;
  description?: string;
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

// ============================================================================
// 运行时类型（服务端内部）
// ============================================================================

export interface ResolvedMcpServer {
  id: string;
  source: "system" | "user";
  name: string;
  displayName: string;
  icon?: string;
  transport: McpTransportConfig;
  oauthTokens?: {
    access_token: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
    obtained_at?: number;
  };
}

export interface McpToolInfo {
  serverName: string;
  toolName: string;
  qualifiedName: string;
  description: string;
}

/**
 * MCP discovered tool info (for Toolkit detail view)
 */
export interface McpDiscoveredTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown> | null;
  category: McpToolCategory | null;
}

/** Admin projection. Never includes user credentials or installed/authorized flags. */
export interface AdminSystemMcpServer {
  id: string;
  name: string;
  displayName: string;
  description: string;
  icon: string;
  author: string;
  transport: McpTransportConfig;
  authType: McpAuthType;
  authSchema: McpAuthFieldDef[];
  enabled: boolean;
  sortOrder: number;
  updatedAt: number;
  oauth: { configured: boolean; scope: string; callbackPath: string };
}
export interface AdminMcpTestResult {
  tools: string[];
  testedAt: number;
}
