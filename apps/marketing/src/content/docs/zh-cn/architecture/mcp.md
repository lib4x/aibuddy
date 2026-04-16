---
title: MCP 集成
description: Model Context Protocol 运行时工具桥接 — 连接生命周期、凭证系统、权限过滤与 Agent 集成
lang: zh-cn
order: 7
---

## 概述

[MCP (Model Context Protocol)](https://modelcontextprotocol.io/) 在运行时为 Agent 扩展第三方工具，无需代码部署。外部 MCP
Server 暴露的工具 schema 被桥接到 AI SDK `ToolSet`，LLM 以与内置工具完全相同的方式调用它们。

平台抽象通过 `McpToolProvider` 接口（`@zapvol/backend/src/infra/mcp-tool-provider.ts`）实现：Server 端使用
`createServerMcpToolProvider()` 完整生命周期，Desktop 端使用
`createNoOpMcpToolProvider()`（MCP 工具暂未在 Desktop 端支持）。

![MCP 架构](/docs/images/mcp-architecture_zh.svg)

---

## 基础设施层 (Infrastructure Layers)

| 层                 | 模块                                             | 职责                                               |
| ------------------ | ------------------------------------------------ | -------------------------------------------------- |
| McpToolProvider    | `@zapvol/backend/src/infra/mcp-tool-provider.ts` | 平台抽象 — `connectAndGetTools()` / `disconnect()` |
| MCP Client Manager | `apps/server/src/lib/mcp-client-manager.ts`      | 连接生命周期 — 传输管理、工具发现、错误包装        |
| MCP Service        | `@zapvol/backend/src/services/mcp-service.ts`    | 业务逻辑 — Server CRUD、凭证解析、权限加载         |

**MCP Client Manager** 是单例，管理 `Map<string, ConnectedClient>`（key: `${taskId}:${serverId}`）。核心方法：
`connect()`、`getTools()`、`disconnect()`，以及用于 UI 的 `discoverTools()` 和 `testConnection()`。

**MCP Service** 遵循工厂模式：`createMcpService(repo, oauthAdapter?, credentialInjector?)`，依赖 `McpRepository`
接口而非数据库。

---

## 连接生命周期 (Connection Lifecycle)

`ServerMcpToolProvider.connectAndGetTools(userId, taskId)` 在 `mcp_connecting` 阶段执行：

1. **列出 + 过滤** — `mcpService.listServers(userId)` 返回 system（须
   `installed && authorized`）和 user 两类 Server。每个通过 `resolveServer()` 解析凭证并刷新 OAuth token。

2. **连接** — `connect(sessionId, servers)` 通过 `Promise.allSettled` 并行连接，每个 Server
   30s 超时。失败的 Server 被跳过，不阻塞其他连接。

3. **发现 + 命名空间** — `getTools(sessionId)` 枚举所有连接的工具并命名为 `${serverName}_${toolName}`。每个工具的
   `execute()` 被 try/catch 包装，运行时错误变为 `[MCP Error] ...` 字符串结果，不会中断 Agent 流。

4. **权限过滤** — `loadUserToolPermissions()` 从 `userMcpTool` 表加载逐工具权限。`permission === "never"`
   的工具被排除；默认为 `"always_allow"`。

5. **返回** — 过滤后的 `ToolSet` 返回给编排器，与核心工具合并。

**断开连接**：`disconnect(sessionId)` 在编排器终结化阶段调用。

三种传输类型：`stdio`（→ `Experimental_StdioMCPTransport`）、`sse`、`http`。OAuth token 合并到传输 headers 中：
`Authorization: Bearer ${access_token}`。

---

## Agent 集成

**工具合并** — `agent-factory.ts` 中：`{ ...coreTools, ...config.mcpTools }`。MCP 工具在核心工具之后展开，合并到传给
`streamText()` 的同一 `ToolSet`。

**压缩** — `toolRegistry.getCompactors()` 返回 Proxy，将不在核心注册表中的未知工具名回退到通用 MCP 压缩器——保留 JSON
key 结构的值截断。无需逐 Server 注册压缩器。

**提示词注入** — MCP 工具 schema 由 AI SDK 的工具定义机制自动包含在 L3（Tool Instructions）中，无需额外提示词模板。

---

## 凭证与权限系统 (Credential & Permission System)

### 两种凭证作用域

| 作用域 | 存储                                   | 可见范围 |
| ------ | -------------------------------------- | -------- |
| 平台级 | `mcpServerCredential` 表（管理员管理） | 所有用户 |
| 用户级 | 加密内联在 `mcpServer` 记录中          | 仅所有者 |

凭证通过**模板替换**注入：`injectCredentials()` 将传输配置中的 `{{keyName}}` 占位符替换为实际值（如
`"Bearer {{accessToken}}"` → `"Bearer lin_api_xxx"`）。

### OAuth 流程

1. `GET /api/mcp-oauth/authorize` — HMAC 签名 state，重定向到 OAuth 提供商
2. `GET /api/mcp-oauth/callback` — 验证签名 + 10 分钟有效期，用授权码换取 token
3. **自动刷新** — `OAuthTokenRefresher.refreshIfNeeded()` 在每次 `resolveServer()` 时检查过期（60s 缓冲）

### 工具权限

逐工具粒度存储在 `userMcpTool` 表：`always_allow`（默认）| `ask`（预留）| `never`（排除）。限定名
`${serverName}_${toolName}` 作为查找键。过滤在 Agent 看到工具之前完成。

---

## 错误处理 (Error Handling)

| 场景         | 机制                         | 效果                                   |
| ------------ | ---------------------------- | -------------------------------------- |
| 连接超时     | 每 Server 30s `Promise.race` | Server 被跳过                          |
| 连接失败     | `Promise.allSettled`         | 其他 Server 不受影响                   |
| 工具执行错误 | `execute()` try/catch 包装   | `[MCP Error] ...` 字符串结果（流安全） |
| OAuth 过期   | 60s 缓冲自动刷新             | 对调用方透明                           |
| State 篡改   | HMAC 签名 + 10 分钟有效期    | 回调被拒绝                             |
