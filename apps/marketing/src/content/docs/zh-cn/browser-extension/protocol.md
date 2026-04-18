---
title: 协议
description: WebSocket 消息信封、11 种 action 的判别联合、错误码、扩展与后端之间的 protocolVersion 握手
lang: zh-cn
order: 3
---

## 范围

扩展 ↔ 后端所有流量都走一条 WebSocket。每条消息两侧都用同一份 Zod schema 校验，定义在
`@zapvol/common/schemas/browser-bridge.ts`。客户端和服务端约定一个整数
`protocolVersion`；不匹配在握手阶段被拒绝，在途消息永远不会用到过期的 shape。

**Schema 就是 API**——后端、扩展和 agent 工具的 `inputSchema` 全部从它导入。

## 握手 (Handshake)

每条连接以 `hello` → `ack` / `reject` 一来一回开始。扩展在收到 `ack` 之前不发其他任何消息。

```mermaid
sequenceDiagram
  participant Ext as Extension
  participant BE as Backend
  Note over Ext,BE: WS 连接打开
  Ext->>BE: hello (protocolVersion, clientVersion, pairingToken)
  alt 版本匹配且 pairing token 有效
    BE-->>Ext: ack (protocolVersion, serverVersion)
    Note over Ext,BE: request / response / event 自由流动
  else 版本或 token 不匹配
    BE-->>Ext: reject (requiredMinProtocolVersion, error)
    BE->>BE: 关连接 4001 或 4002
  end
```

`reject` 是**终止性**的。扩展把 client 标为 `fatal` 状态、停止重连，在 popup 里把错误露出来让用户升级扩展或重新配对。

## 消息信封

顶层判别联合，每个变体用 `type` 标记：

| `type`     | 方向         | 用途                                                                   |
| ---------- | ------------ | ---------------------------------------------------------------------- |
| `hello`    | ext → server | 握手：`protocolVersion`、`clientVersion`、`pairingToken`、capabilities |
| `ack`      | server → ext | 握手通过；带 `serverVersion`                                           |
| `reject`   | server → ext | 握手拒绝；带 `requiredMinProtocolVersion` + `error`                    |
| `request`  | server → ext | Agent action；带唯一 `id` + action 判别联合                            |
| `response` | ext → server | 对 `request` 的响应；带 `id` 和 `result` 或 `error`                    |
| `event`    | ext → server | 主动事件：`session_started`、`session_ended`、`permission_denied` 等   |

`request` 的 `id` 由后端生成 UUIDv4，扩展**永不**自造 id。每个在途请求在池里带按 action 类型选的超时。

## Action Schema（对齐 Browser Use）

单个 `browser` 工具，**一次调用一个 action**。每个 action 是判别联合中一个变体，各自带参数。

| Action       | 参数                                                        | 返回                                                      |
| ------------ | ----------------------------------------------------------- | --------------------------------------------------------- |
| `navigate`   | `url`（域名必须匹配当前 session）、可选 `tabId`             | `{ ok: true }`                                            |
| `click`      | `selector`、可选 `tabId`                                    | `{ ok: true }`                                            |
| `type`       | `selector`、`text`、可选 `tabId`                            | `{ ok: true }`                                            |
| `press_key`  | `key`（`Enter`、`Tab`、`Escape`、方向键…）                  | `{ ok: true }`                                            |
| `scroll`     | `direction`（`up` / `down`）、可选 `amount`                 | `{ ok: true }`                                            |
| `screenshot` | 可选 `fullPage`                                             | `{ dataUrl }` base64 PNG                                  |
| `extract`    | 可选 `selector`（省略=全页）                                | `{ text, html }`                                          |
| `wait_for`   | `selector`、可选 `timeoutMs`（默认 10s，上限 60s）          | `{ ok: true }`                                            |
| `get_tabs`   | 无                                                          | `Array<{ tabId, url, title, domain }>`——按 allowlist 过滤 |
| `open_tab`   | `url`（域名必须在 allowlist）、可选 `focus`（默认 `false`） | `{ tabId, windowId, domain, expiresAt }`——自动建 session  |
| `close_tab`  | `tabId`                                                     | `{ ok: true }`                                            |

规则：

- **一次调用一个 action**。多步流程 = 多次工具调用。这样重试 / 取消语义简单
- **目标域名必须在活跃 session 内**，两个例外：`get_tabs`（只返元数据）和
  `open_tab`（负责建 session，不需要先有 session，只需要域名在 allowlist）
- **`open_tab` 默认路由到 BUA 窗口**
  —— 一个独立的、minimized/unfocused 的 Chrome 窗口，确保用户主浏览器不被打扰。只有用户明确要求"看到结果"时才用
  `focus: true`。详见 [Session 模型 —— BUA 窗口](./session-model#bua-窗口)
- **同域可同时存在多个 session**（用户 tab 一个、BUA tab 一个）。Session 的主键是
  `tabId`，非 navigate 类 action 应当带上 `open_tab` 返回的 `tabId`。不传 `tabId` 时扩展优先挑 BUA 自己的 session——详见
  [Session 身份](./session-model#session-身份)
- **Agent 必须在发出前用同一份 schema 校验输入**。后端工具在 AI SDK 内经 `zodSchema` 调用
  `browserActionSchema.parse`；扩展用完整信封 schema 再校验一次入站消息

## 错误

`response.error` 和 `reject.error` 同 shape：

```ts
{ code: BrowserBridgeErrorCode, message: string }
```

错误码：

| Code                     | 触发时机                                                                |
| ------------------------ | ----------------------------------------------------------------------- |
| `scope_violation`        | 目标域名不在 allowlist / 活跃 session                                   |
| `session_expired`        | 在请求与派发之间 TTL 超时                                               |
| `session_not_found`      | 无活跃 session 对应解析到的目标                                         |
| `tab_not_found`          | 指定 `tabId` 已关闭或从未存在                                           |
| `element_not_found`      | `click` / `type` / `extract` 的 `selector` 匹配 0 个元素                |
| `timeout`                | `wait_for` 超时，或 WS 往返超出 pool 对该 action 的超时                 |
| `debugger_attach_failed` | `chrome.debugger.attach` 拒绝（同 tab 开着 DevTools、另一个调试器已挂） |
| `invalid_action`         | 消息校验失败或未知 action                                               |
| `internal_error`         | 兜底——发送失败、扩展崩溃、意外状态                                      |

每个错误码都意味着**不要原样重试**。`scope_violation` / `session_expired` / `session_not_found`
是用户授权问题，agent 应当停止并请用户重新授权。`element_not_found` 说明 selector 错了，agent 应当重新 `extract`
页面并推导新selector。`timeout` 仅在根因是瞬态（页面加载慢）时配合 `wait_for` 重试。

## Events

`event`
消息单向（扩展 → 后端），不请求响应。后端目前记日志；未来版本可能把事件注入到 agent 上下文里（比如在 agent 运行中途注入
`session_ended` 通知）。

| Event               | 字段                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------ |
| `session_started`   | `domain`、`tabId`、`expiresAt`                                                       |
| `session_ended`     | `domain`、`reason`（`expired` / `user_stopped` / `tab_closed` / `extension_reload`） |
| `permission_denied` | `domain`、`attemptedAction`——当扩展拦截越界调用时发出                                |
| `tab_closed`        | `tabId`——审计用途（相关时与 `session_ended` 配对出现）                               |

事件判别联合可扩展：新的事件变体（例如 `user_task_trigger`
表示页面内触发的 agent 任务）如果是**纯添加且非承重**，不需要 bump 协议版本就可以加。

## 版本迭代纪律

`BROWSER_BRIDGE_PROTOCOL_VERSION` 当前为
`1`。**触发 bump 的条件**：消息变体 shape 变了、字段变必填、或者语义发生了扩展在运行时无法感知的改变。

Bump 时：

1. 改 `@zapvol/common/src/schemas/browser-bridge.ts` 里的常量
2. 服务端保留旧版本支持至少一个 release——接受新旧两个 `hello.protocolVersion` 并在内部分支，或维护两份平行 schema
3. 服务端 `requiredMinProtocolVersion` 设置为**前一个**支持的版本，旧扩展还能配对
4. 一个 release 后把 `requiredMinProtocolVersion` 提到新版本。旧扩展收到清晰的 `reject` 提示升级

**纯添加**——新 action 变体、新 event 类型、新可选字段——不需要 bump 版本号，前提是旧扩展收到后能安全忽略。
