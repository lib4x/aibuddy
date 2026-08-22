/**
 * Server MCP client manager — a single process-wide instance of the shared
 * `@aibuddy/core` manager (the generic `@ai-sdk/mcp` connection layer). Injected
 * into the `/api/mcp-servers` route as the `mcpClient` bridge and used by the
 * server tool provider.
 */

import { createMcpClientManager } from "@aibuddy/core";

export const mcpClientManager = createMcpClientManager();
