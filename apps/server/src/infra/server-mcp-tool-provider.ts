import { createMcpToolProvider, type McpService, type McpToolProvider } from "@aibuddy/core";

import { mcpClientManager } from "@/lib/mcp-client-manager";

/**
 * Server MCP tool provider — the shared `@aibuddy/core` provider bound to the
 * server's process-wide client manager. Kept as a named wrapper so the agent
 * runtime call sites (task-runner, chat-orchestrator) stay unchanged.
 */
export function createServerMcpToolProvider(mcpService: McpService): McpToolProvider {
  return createMcpToolProvider(mcpService, mcpClientManager);
}
