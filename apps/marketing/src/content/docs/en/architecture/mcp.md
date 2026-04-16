---
title: MCP Integration
description:
  Model Context Protocol runtime tool bridging — connection lifecycle, credential system, permission filtering, and
  agent integration
lang: en
order: 7
---

## Overview

[MCP (Model Context Protocol)](https://modelcontextprotocol.io/) extends the agent with third-party tools at runtime —
no code deployment required. External MCP servers expose tool schemas that the subsystem bridges into the AI SDK
`ToolSet`, making them callable by the LLM identically to built-in tools.

Platform abstraction is handled by the `McpToolProvider` interface (`@zapvol/backend/src/infra/mcp-tool-provider.ts`):
the server uses `createServerMcpToolProvider()` for the full lifecycle, while desktop uses `createNoOpMcpToolProvider()`
(MCP tools are not yet available on desktop).

![MCP Architecture](/docs/images/mcp-architecture.svg)

---

## Infrastructure Layers

| Layer              | Module                                           | Responsibility                                                          |
| ------------------ | ------------------------------------------------ | ----------------------------------------------------------------------- |
| McpToolProvider    | `@zapvol/backend/src/infra/mcp-tool-provider.ts` | Platform abstraction — `connectAndGetTools()` / `disconnect()`          |
| MCP Client Manager | `apps/server/src/lib/mcp-client-manager.ts`      | Connection lifecycle — transport, discovery, error wrapping             |
| MCP Service        | `@zapvol/backend/src/services/mcp-service.ts`    | Business logic — server CRUD, credential resolution, permission loading |

**MCP Client Manager** is a singleton managing a `Map<string, ConnectedClient>` keyed by `${taskId}:${serverId}`. Key
methods: `connect()`, `getTools()`, `disconnect()`, plus `discoverTools()` and `testConnection()` for the UI.

**MCP Service** follows the factory pattern: `createMcpService(repo, oauthAdapter?, credentialInjector?)`. It depends on
the `McpRepository` interface — not the database directly.

---

## Connection Lifecycle

`ServerMcpToolProvider.connectAndGetTools(userId, taskId)` runs during the `mcp_connecting` agent setup phase:

1. **List + filter** — `mcpService.listServers(userId)` returns system (must be `installed && authorized`) and user
   servers. Each is resolved via `resolveServer()` which injects credentials and refreshes OAuth tokens.

2. **Connect** — `connect(sessionId, servers)` opens parallel connections via `Promise.allSettled` with a 30s timeout
   per server. Failed servers are skipped without blocking others.

3. **Discover + namespace** — `getTools(sessionId)` enumerates tools from all connected clients and namespaces each as
   `${serverName}_${toolName}`. Each tool's `execute()` is wrapped with try/catch so runtime errors become
   `[MCP Error] ...` string results instead of crashing the agent stream.

4. **Permission filter** — `loadUserToolPermissions()` loads per-user per-tool settings from the `userMcpTool` table.
   Tools with `permission === "never"` are excluded; the default is `"always_allow"`.

5. **Return** — the filtered `ToolSet` is returned to the orchestrator and merged with core tools.

**Disconnection**: `disconnect(sessionId)` is called in the orchestrator's finalization phase.

Three transport types are supported: `stdio` (→ `Experimental_StdioMCPTransport`), `sse`, and `http`. OAuth tokens are
merged into transport headers as `Authorization: Bearer ${access_token}`.

---

## Agent Integration

**Tool merging** — In `agent-factory.ts`: `{ ...coreTools, ...config.mcpTools }`. MCP tools are spread after core tools
into the same `ToolSet` passed to `streamText()`.

**Compaction** — `toolRegistry.getCompactors()` returns a Proxy that falls back unknown tool names (not in the core
registry) to a generic MCP compactor — JSON value truncation that preserves key structure. No per-server compactor
registration needed.

**Prompt injection** — MCP tool schemas are automatically included by the AI SDK's tool definition mechanism as part of
L3 (Tool Instructions). No additional prompt template required.

---

## Credential & Permission System

### Two Credential Scopes

| Scope    | Storage                                     | Visibility |
| -------- | ------------------------------------------- | ---------- |
| Platform | `mcpServerCredential` table (admin-managed) | All users  |
| User     | Encrypted inline in `mcpServer` record      | Owner only |

Credentials are injected via **template replacement**: `injectCredentials()` replaces `{{keyName}}` placeholders in
transport headers/env with actual values (e.g., `"Bearer {{accessToken}}"` → `"Bearer lin_api_xxx"`).

### OAuth Flow

1. `GET /api/mcp-oauth/authorize` — HMAC-signed state, redirect to provider
2. `GET /api/mcp-oauth/callback` — verify signature + 10-min expiry, exchange code for tokens
3. **Auto-refresh** — `OAuthTokenRefresher.refreshIfNeeded()` checks expiry with 60s buffer on every `resolveServer()`

### Tool Permissions

Per-tool granularity in `userMcpTool` table: `always_allow` (default) | `ask` (future) | `never` (excluded). The
qualified name `${serverName}_${toolName}` is the lookup key. Filtering happens before the agent sees the tools.

---

## Error Handling

| Scenario             | Mechanism                      | Effect                                        |
| -------------------- | ------------------------------ | --------------------------------------------- |
| Connection timeout   | 30s `Promise.race` per server  | Server skipped                                |
| Connection failure   | `Promise.allSettled`           | Other servers unaffected                      |
| Tool execution error | `execute()` try/catch wrapper  | `[MCP Error] ...` string result (stream-safe) |
| OAuth expired        | Auto-refresh with 60s buffer   | Transparent to caller                         |
| State tampering      | HMAC signature + 10-min expiry | Callback rejected                             |
