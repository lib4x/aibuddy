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
  /** Connected MCP server names for a task — lets tool-discovery attribute each namespaced tool to
   *  its server (for the per-server defer rule). Empty when no MCP servers are connected. */
  getServerNames(taskId: string): Promise<string[]>;
  /** Disconnect MCP servers for a task */
  disconnect(taskId: string): Promise<void>;
}

/** No-op provider for platforms without MCP support */
export function createNoOpMcpToolProvider(): McpToolProvider {
  return {
    async connectAndGetTools() {
      return undefined;
    },
    async getServerNames() {
      return [];
    },
    async disconnect() {},
  };
}
