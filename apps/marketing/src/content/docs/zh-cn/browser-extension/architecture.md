---
title: 架构
description: 运行时拓扑（后端 / 扩展 / CDP 目标 tab）、共享 pool 抽象、镜像 @zapvol/app 的扩展 5 层 UI、端到端数据流
lang: zh-cn
order: 3
---

## 运行时拓扑 (Runtime Topology)

每次 `browser` 工具调用都牵涉三个区域：agent **后端 (backend)**（server 或 desktop）、**Chrome 扩展** (MV3 service
worker)、**目标 tab**（用户已登录的页面）。

![运行时拓扑](/docs/images/browser-extension-topology_zh.svg)

- **后端**持有 agent 循环。`browser` 工具收到 action，查 `context.browserBridge`，调
  `pool.request(userId, action)`。Pool 把请求序列化经活跃 WebSocket 发给扩展。
- **扩展**持有授权校验点。`ws-client` 收到请求；`session-manager` 对目标 tab 当前域名校验 allowlist + TTL；
  `action-dispatcher` 把 action 映射到 CDP 命令，经 `debugger-controller` 执行。
- **目标 Tab** 是用户真正控制的 Chrome tab。CDP `Input.dispatchMouseEvent` 发出 `event.isTrusted = true`
  的真实事件——这是 Gmail、Google Accounts、多数企业 SaaS 所要求的。

**只有 background service worker 持有 WebSocket**。popup、options、content script 都经 `chrome.runtime.sendMessage`
中转，从不直连。

## 共享 Pool —— 一份实现，两个平台

后端是跨平台的。连接池、按用户 bridge 工厂、`BrowserBridgeSocket` 抽象都放在
`@zapvol/backend/infra/browser-bridge-{pool,bridge}.ts`：

```ts
export interface BrowserBridgeSocket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface BrowserBridgePool {
  isConnected(userId: string): boolean;
  request(userId: string, action: BrowserAction): Promise<BrowserBridgeActionResult>;
  attach(userId: string, ws: BrowserBridgeSocket): void;
  detach(userId: string, reason?: string): void;
  handleMessage(userId: string, raw: string): void;
  getStats(): { connections: number; inFlight: number };
}
```

Hono 的 `WSContext` (server) 和 `ws` 包的 `WebSocket` (desktop Electron 主进程) **结构上**都满足
`BrowserBridgeSocket`——不用写适配器。只有握手路由因平台不同：

| 平台    | Endpoint                  | 认证                                                          |
| ------- | ------------------------- | ------------------------------------------------------------- |
| Server  | `wss://<host>/ws/browser` | Pairing token，由 `/api/browser-extension/pairing-token` 返回 |
| Desktop | `ws://127.0.0.1:48123`    | Pairing token 文件，放在 Electron 的 `userData` 目录          |

## 扩展 UI 分层 (5 层)

扩展的 popup 和 options 严格镜像 `@zapvol/app` 的 Contract → Service → Context → Hooks → UI 模式。UI 组件**永不** 直接调
`chrome.runtime.*` 或 `chrome.storage.*`。

![UI 分层](/docs/images/browser-extension-layers_zh.svg)

| 层               | 路径                                     | 角色                                                     |
| ---------------- | ---------------------------------------- | -------------------------------------------------------- |
| 契约 (Contract)  | `src/contracts/bridge-service.ts`        | `BridgeService` 接口 + `BridgeState` 类型——唯一事实源    |
| 服务 (Services)  | `src/services/bridge-service-local.ts`   | Background 侧：组装 `SessionManager` + `WsClient` 成服务 |
|                  | `src/services/bridge-service-runtime.ts` | UI 侧：每个契约方法经 `chrome.runtime.sendMessage` 代理  |
| 上下文 (Context) | `src/context/bridge-context.tsx`         | React provider + `useBridgeService()` 注入 hook          |
| 钩子 (Hooks)     | `src/hooks/use-bridge-state.ts`          | 经 `subscribeState` + `getState` 实时订阅 `BridgeState`  |
|                  | `src/hooks/use-bridge-config.ts`         | 配置读 / 存 / 清空 + loading / error 状态                |
|                  | `src/hooks/use-allowlist.ts`             | Allowlist list / add / remove + 自动刷新                 |
| 界面 (UI)        | `src/entrypoints/popup/App.tsx`          | Session 面板——状态、倒计时、kill switch                  |
|                  | `src/entrypoints/options/App.tsx`        | Connection + allowlist 管理                              |

跨进程消息（popup ↔ background）被两个文件包在协议边界上：

- `src/runtime-protocol.ts` —— 有类型的 request / broadcast shape，用 `kind: "bridge_request" | "bridge_broadcast"`
  标记，避免与扩展内其他消息总线冲突
- `src/runtime-handler.ts` —— background 侧 `chrome.runtime.onMessage` 监听器，分派到本地服务并把状态变更广播回 UI

## 端到端数据流 —— 一次 `click` action

1. Agent step 产出工具调用：`browser({ type: "click", selector: "button[aria-label='Compose']" })`
2. `browser` 工具的 `execute` 调 `context.browserBridge.request(action)`
3. 按用户的 bridge 调 `pool.request(userId, action)` —— pool 生成 UUID，发 `request` 消息，存一个带超时的 pending
   Promise（按 action 类型选超时值）
4. 扩展 `ws-client` 收到消息，经 `browserBridgeMessageSchema` 校验，路由到 `background.ts` 注册的 request handler
5. `action-dispatcher` 解析目标 tab，推导目标域名，调 `sessionManager.checkScope(domain, tabId)`
6. 作用域通过 → `debuggerController.click(tabId, selector)` 幂等 attach，再经 `chrome.debugger.sendCommand` 发
   `Input.dispatchMouseEvent` (pressed + released)
7. CDP 返回；dispatcher 包装结果，扩展发 `response { id, result }`
8. Pool 解析 pending Promise；agent step 拿到结果继续

若第 5 步失败（例如用户在会话中途移除了域名），dispatcher 返回 `{ error: { code: "scope_violation" } }` ——
agent 视为终止错误，回报给用户。

### 取消 (Cancellation)

两条独立的中止路径都能干净地终止在途的 BUA action：

- **扩展侧**（用户主动）：popup **Stop now** 或 Chrome 调试条 **Cancel** → 扩展 detach 调试器、发
  `session_ended`；该 tab 上后续 action 会拿到 `session_not_found` / `scope_violation`。
- **后端侧**（agent run 被取消）：AI SDK 给每个工具的 `execute` 传一个 `AbortSignal`。`browser` 工具把它透
  传给 `bridge.request(action, signal)` → `BrowserBridgePool.request` 给 pending-request 挂 `abort` 监听。信
  号触发时，pool 立刻把 pending promise resolve 成
  `{ error: { code: "internal_error", message: "aborted by caller" } }`，清 timer、摘监听。扩展后续晚到的
  response 在 pool 侧作为 stray 日志一下丢弃。

两条路径都走同一个错误 envelope，所以子 agent 的错误处理契约统一适用——agent loop 里没有新的代码分支。

## 状态归属

| 状态                                        | 归属方                       | 存储                                        |
| ------------------------------------------- | ---------------------------- | ------------------------------------------- |
| 配对配置                                    | 扩展                         | `chrome.storage.local` key `bridge_config`  |
| Allowlist 条目                              | 扩展                         | `chrome.storage.local` key `allowlist`      |
| 活跃 session（以 tabId 为主键，同域可多个） | 扩展                         | `chrome.storage.local` key `activeSessions` |
| BUA 窗口 id                                 | 扩展                         | `chrome.storage.local` key `buaWindowId`    |
| Session 审计日志（≤ 1000 条）               | 扩展                         | `chrome.storage.local` key `sessionHistory` |
| 在途 WS 请求                                | Pool (后端, 内存)            | Map<userId, Map<requestId, Pending>>        |
| 每用户连接                                  | Pool (后端, 内存)            | Map<userId, WSContext \| WebSocket>         |
| CDP 挂载集合                                | `debugger-controller`        | 内存 `Set<tabId>`                           |
| `SessionEvent` 订阅者                       | `session-manager` 模块作用域 | 内存 `Set<listener>`（SW 唤醒时重新挂载）   |

Background service worker 随时会被 Chrome 终止。重启时 bridge client 重连，扩展侧状态从 `chrome.storage.local`
水合回来。SW 被终止时在途的 agent 请求在**后端侧**会被拒绝为 `internal_error` —— agent 感知失败后决定是否重试或中止。

## 为什么是这个形状

- **一份契约、两种实现** —— 让 popup/options 对依赖诚实。测试时换成 mock 实现只是改一次工厂调用
- **Pool 在共享后端** —— `@zapvol/server` 和 `@zapvol/desktop` 拿到完全一致的授权校验行为。修一个超时 bug 两边同时生效
- **作用域校验在扩展而不是后端**
  —— 只有扩展能**看到**实时 tab 状态，它能在派发前原子地校验"域名在 allowlist 且 tab 仍然打开"。后端信任扩展的答复，把错误展示给 agent
- **一个工具 + action 枚举** —— 对齐 Anthropic computer-use 的形态，让 prompt 保持紧凑（11 个 action 在一个 JSON
  schema 里，LLM 易懂）。每个 action 一个工具会让 prompt 爆炸
