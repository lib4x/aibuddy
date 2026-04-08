/**
 * MCP Tool Provider — abstracts MCP server connection lifecycle.
 *
 * Server: connects via mcpClientManager, discovers tools, filters by permission
 * Desktop: no-op initially, future local MCP support
 */

import type { ToolSet } from "ai";

export interface McpToolProvider {
  /** Connect to authorized MCP servers and return filtered tools */
  connectAndGetTools(userId: string, taskId: string): Promise<ToolSet | undefined>;
  /** Disconnect MCP servers for a task */
  disconnect(taskId: string): Promise<void>;
}

/** No-op provider for platforms without MCP support */
export function createNoOpMcpToolProvider(): McpToolProvider {
  return {
    async connectAndGetTools() {
      return undefined;
    },
    async disconnect() {},
  };
}
