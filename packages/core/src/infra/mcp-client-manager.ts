/**
 * MCP client lifecycle management — shared by server and desktop.
 *
 * Wraps `@ai-sdk/mcp`'s `createMCPClient`. Transport-agnostic: connects over
 * sse / http (remote, used by the server) and **stdio** (local child process,
 * used by desktop for user-installed servers like `npx chrome-devtools-mcp`).
 * This is generic Node — it runs identically in the server process and the
 * Electron main process. Each host creates its own instance via the factory.
 */

import { createMCPClient } from "@ai-sdk/mcp";
import { Experimental_StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import type { ToolSet } from "ai";

import type { McpDiscoveredTool, McpToolCategory, McpTransportConfig, ResolvedMcpServer } from "@aibuddy/common";

import { getLogger } from "@aibuddy/logger";

const log = getLogger("mcp-client");

type MCPClient = Awaited<ReturnType<typeof createMCPClient>>;
type SdkTransport = Parameters<typeof createMCPClient>[0]["transport"];

interface ConnectedClient {
  client: MCPClient;
  server: ResolvedMcpServer;
}

const CONNECT_TIMEOUT_MS = 30_000;

/**
 * Circuit-breaker cooldown for connect failures. A server that just failed to
 * connect (unreachable, bad config, timed out) is skipped for this window so a
 * single dead server doesn't cost CONNECT_TIMEOUT_MS on every agent run.
 * Per-instance in-memory; cleared on a later successful connect or restart.
 */
const CONNECT_FAILURE_COOLDOWN_MS = 60_000;

/**
 * MCP connection manager. A superset of `@aibuddy/http`'s `McpClientBridge`
 * (`discoverTools` + `testConnection`), so an instance can be injected as the
 * route `mcpClient` as well as drive the agent tool provider.
 */
export interface McpClientManager {
  /** Connect all MCP servers for a session (task, chat, team, …). */
  connect(sessionId: string, servers: ResolvedMcpServer[]): Promise<void>;
  /** All tools from the session's connected servers, namespaced `${server.name}_${tool}`. */
  getTools(sessionId: string): Promise<ToolSet>;
  /** Connected server names for a session (in-memory, no round-trip). */
  getServerNames(sessionId: string): string[];
  /** Disconnect all of a session's MCP connections. */
  disconnect(sessionId: string): Promise<void>;
  /** One-shot connect → discover tools → close (toolkit detail page). */
  discoverTools(server: ResolvedMcpServer): Promise<{ tools: McpDiscoveredTool[] }>;
  /** Test a transport config (the "Test" button). */
  testConnection(transport: McpTransportConfig): Promise<{ tools: string[] }>;
}

async function toSdkTransport(server: ResolvedMcpServer): Promise<SdkTransport> {
  const config = server.transport;

  // Merge OAuth token into headers if present
  const oauthHeaders = server.oauthTokens?.access_token
    ? { Authorization: `Bearer ${server.oauthTokens.access_token}` }
    : undefined;

  switch (config.type) {
    case "sse":
      return { type: "sse" as const, url: config.url, headers: { ...config.headers, ...oauthHeaders } };
    case "http":
      return { type: "http" as const, url: config.url, headers: { ...config.headers, ...oauthHeaders } };
    case "stdio": {
      return new Experimental_StdioMCPTransport({
        command: config.command,
        args: config.args,
        env: config.env,
      });
    }
  }
}

/**
 * Infer tool category from MCP tool annotations / _meta.
 *
 * MCP spec annotations: readOnlyHint, destructiveHint, openWorldHint (boolean).
 * Also checks _meta.category for explicit categorization.
 */
function inferToolCategory(meta?: Record<string, unknown>): McpToolCategory | null {
  if (!meta) return null;

  // Explicit category from _meta
  if (meta.category === "interactive" || meta.category === "read_only") {
    return meta.category;
  }

  // MCP protocol annotations (maybe nested under annotations or at top level)
  const annotations = (meta.annotations ?? meta) as Record<string, unknown>;

  if (annotations.readOnlyHint === true) return "read_only";
  if (annotations.destructiveHint === true) return "interactive";

  // If openWorldHint is true (side effects outside known scope), treat as interactive
  if (annotations.openWorldHint === true) return "interactive";

  return null;
}

export function createMcpClientManager(): McpClientManager {
  const clients = new Map<string, ConnectedClient>();
  /** serverId -> timestamp of last connect failure (circuit breaker). */
  const connectFailures = new Map<string, number>();

  return {
    async connect(sessionId: string, servers: ResolvedMcpServer[]): Promise<void> {
      const now = Date.now();

      await Promise.allSettled(
        servers.map(async (server) => {
          // Circuit breaker: skip servers that recently failed so one dead
          // server doesn't cost CONNECT_TIMEOUT_MS on every run during cooldown.
          const failedAt = connectFailures.get(server.id);
          if (failedAt !== undefined && now - failedAt < CONNECT_FAILURE_COOLDOWN_MS) {
            log.warn("mcp.connect_skipped_cooldown", { sessionId, server: server.name });
            return;
          }

          const key = `${sessionId}:${server.id}`;
          try {
            const transport = await toSdkTransport(server);
            const client = await Promise.race([
              createMCPClient({ transport }),
              new Promise<never>((_, reject) =>
                setTimeout(() => reject(new Error(`MCP connect timeout: ${server.name}`)), CONNECT_TIMEOUT_MS),
              ),
            ]);

            clients.set(key, { client, server });
            connectFailures.delete(server.id);
            log.info("mcp.connected", { sessionId, server: server.name });
          } catch (error) {
            connectFailures.set(server.id, Date.now());
            log.warn("mcp.connect_failed", { sessionId, server: server.name, error });
          }
        }),
      );
    },

    async getTools(sessionId: string): Promise<ToolSet> {
      const tools: ToolSet = {};
      const prefix = `${sessionId}:`;
      const entries = [...clients].filter(([key]) => key.startsWith(prefix));

      // Fetch each server's tool schema in parallel — client.tools() is a
      // network round-trip per server, so serial awaits stack their latencies.
      await Promise.all(
        entries.map(async ([, { client, server }]) => {
          try {
            const mcpTools = await client.tools();
            for (const [name, tool] of Object.entries(mcpTools)) {
              const sdkTool = tool as ToolSet[string] & { execute?: (...args: unknown[]) => Promise<unknown> };

              // Wrap execute to catch MCP runtime errors (network, auth, etc.)
              // so they become tool results instead of crashing the agent stream
              if (sdkTool.execute) {
                const original = sdkTool.execute;
                sdkTool.execute = async (...args: unknown[]) => {
                  try {
                    return await original(...args);
                  } catch (error) {
                    log.warn("mcp.tool_exec_failed", { sessionId, server: server.name, tool: name, error });
                    const msg = error instanceof Error ? error.message : String(error);
                    return `[MCP Error] Tool "${name}" from "${server.name}" failed: ${msg}`;
                  }
                };
              }

              tools[`${server.name}_${name}`] = sdkTool;
            }
          } catch (error) {
            log.warn("mcp.tools_failed", { sessionId, server: server.name, error });
          }
        }),
      );

      return tools;
    },

    getServerNames(sessionId: string): string[] {
      const prefix = `${sessionId}:`;
      const names = new Set<string>();
      for (const [key, { server }] of clients) {
        if (key.startsWith(prefix)) names.add(server.name);
      }
      return [...names];
    },

    async disconnect(sessionId: string): Promise<void> {
      const prefix = `${sessionId}:`;
      const keysToRemove: string[] = [];
      for (const [key, { client, server }] of clients) {
        if (!key.startsWith(prefix)) continue;
        keysToRemove.push(key);
        try {
          await client.close();
          log.info("mcp.disconnected", { sessionId, server: server.name });
        } catch {
          // ignore close errors
        }
      }
      for (const key of keysToRemove) {
        clients.delete(key);
      }
    },

    async discoverTools(server: ResolvedMcpServer): Promise<{ tools: McpDiscoveredTool[] }> {
      let client: MCPClient | null = null;
      try {
        log.info("mcp.discover_start", { server: server.name, transportType: server.transport.type });
        const sdkTransport = await toSdkTransport(server);
        client = await Promise.race([
          createMCPClient({ transport: sdkTransport }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Connection timeout")), CONNECT_TIMEOUT_MS),
          ),
        ]);

        const mcpTools = await client.tools();
        const tools: McpDiscoveredTool[] = Object.entries(mcpTools).map(([name, tool]) => {
          const t = tool as ToolSet[string] & {
            inputSchema?: unknown;
            _meta?: Record<string, unknown>;
          };
          return {
            name,
            description: (t as { description?: string }).description ?? "",
            inputSchema:
              t.inputSchema && typeof t.inputSchema === "object" ? (t.inputSchema as Record<string, unknown>) : null,
            category: inferToolCategory(t._meta),
          };
        });

        log.info("mcp.discover_success", { server: server.name, toolCount: tools.length });
        return { tools };
      } catch (error) {
        log.error("mcp.discover_failed", {
          server: server.name,
          error: error instanceof Error ? error.message : error,
        });
        throw error;
      } finally {
        if (client) {
          await client.close().catch(() => {});
        }
      }
    },

    async testConnection(transport: McpTransportConfig): Promise<{ tools: string[] }> {
      let client: MCPClient | null = null;
      try {
        const sdkTransport = await toSdkTransport({
          id: "",
          source: "user",
          name: "test",
          displayName: "test",
          transport,
        });
        client = await Promise.race([
          createMCPClient({ transport: sdkTransport }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error("Connection timeout")), CONNECT_TIMEOUT_MS),
          ),
        ]);

        const tools = await client.tools();
        return { tools: Object.keys(tools) };
      } finally {
        if (client) {
          await client.close().catch(() => {});
        }
      }
    },
  };
}
