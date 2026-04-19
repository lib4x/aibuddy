---
title: Session 模型
description: 限定 agent 访问用户浏览器的三大不变量、session 状态机、Chrome 调试条的位置、agent 对作用域错误的正确处理
lang: zh-cn
order: 2
---

## 为什么需要 Session 模型

BUA 让 agent
**远程控制已登录的浏览器**。这是很大的授权面，默认必须是"不可访问"，所有许可都要**显式、时效、可撤销**。扩展是系统里唯一能看到活跃 tab、活跃 cookie、活跃用户意图的组件——授权校验就应当在扩展侧。

下面三大不变量都在扩展端强制。后端把扩展的答复视为权威。每个作用域检查失败的错误码都原样传给 agent。

## 三大不变量

### 1 —— 按域名 allowlist (Per-domain allowlist)

Agent 只能在用户**显式授权过**的域名上执行操作。授权是按 **域名 (hostname)**，不是 URL 前缀或路径。授权过
`mail.google.com` 不等于授权 `docs.google.com`。

每条 allowlist 条目持久化在 `chrome.storage.local` 里：

- `domain`（标准化小写）
- `addedAt`（时间戳）
- `defaultTtlMs`（该域名进入 active 时使用的默认 TTL）

移除 allowlist 条目**立即**终止该域名上的任何活跃 session—— 没有宽限期、没有重试。

### 2 —— 时效 session (Time-scoped sessions)

每次授权都有过期时间。默认 TTL **15 分钟**，可按 allowlist 条目配置。每次 action 扩展都校验
`Date.now() < session.expiresAt`；过期 session 被清理，action 返回 `session_expired`。

TTL 从**授权时刻**开始计，不是"上次活跃"。这是故意设计——一次较长的 agent 跑可以在一个 session 内完成；如果 agent 跑超过 TTL，需要用户明确**重新授权**，不能隐式续期。

### 3 —— 用户主动 kill switch

用户可以**随时**撤销任何 session。Popup 列出每一个活跃 session（域名、tabId、倒计时、已执行动作数），每个 session 各有一个
**Stop now** 按钮——点下即生效，不弹确认。Chrome 自己的黄色调试条也暴露了一条平行的 **Cancel** 路径。两者机制都在后面
[用户可见表面](#用户可见表面) 一节详解。

## Session 身份

Session 的主键是 **`tabId`**，不是
`domain`。同一个域名在多个 tab 上打开时，可以**同时存在多个 session**。这是有意设计——让 agent 在自己专属 tab 上工作的同时，用户继续在同一个域名上正常浏览。

### 两条创建路径

| 路径                     | 触发方式                                                              | 落地 tab                       |
| ------------------------ | --------------------------------------------------------------------- | ------------------------------ |
| **用户拥有的 session**   | 用户在 popup 点 "Trust this tab"                                      | 用户当前聚焦的 tab             |
| **Agent 拥有的 session** | 浏览器 **子 agent** 在已授权域名上调 `open_tab(url)`                  | BUA 窗口里新开的 tab（见下节） |

Agent 拥有的 session 总是由**浏览器子 agent** 创建（主 agent 不直接调 `browser`——详见
[Browser Tool](../architecture/browser-tool)）。子 agent 负责记录 `open_tab` 返回的 `tabId` 并在每次后续 action 上
传递它。

两者互不干扰。CDP 命令按具体 tabId 下发，一边的操作永远不会影响另一边。Popup 会把每个活跃 session 连同 tabId 一起列出来，用户可以精确停掉其中一个，不牵连同域的其它 session。

### Agent 省略 `tabId` 时的消岐义

大多数 action (`click`、`type`、`extract` 等) 都支持可选 `tabId`。不传时扩展按以下顺序挑一个：

1. 任意 BUA 拥有的 session（agent 自己开的 tab 永远是安全目标）。
2. 用户拥有的 session，**仅当它是唯一候选**。
3. 否则报 `session_not_found`，并把候选清单带在 message 里，agent 应当改用显式 `tabId` 重试。

Prompt 里明确要求 agent 追踪 `open_tab` 的返回值 `tabId`，后续调用都带上。不传 `tabId`
只是对单 session 情况的便利，不是让扩展猜。

## BUA 窗口

BUA 窗口是扩展为 agent 主动浏览而专门创建的独立 Chrome 窗口，存在的目的是让 agent 可以在已登录页面上操作却**不打扰用户的主浏览器**。

不变量：

- **默认隐藏** —— 用 `chrome.windows.create({ focused: false, state: "minimized" })` 创建。永不抢焦点；用户通过 popup 的
  **Show** 按钮按需查看。
- **懒创建** —— 只有 agent 第一次 `open_tab` 时才创建；agent 若永不自开 tab，则永远不存在 BUA 窗口。
- **自动收窗** —— 当 BUA 窗口里最后一个 tab 关闭时窗口也随之关闭，避免遗留的最小化窗口堆积。
- **窗口 id 持久化** —— 窗口 id 存在 `chrome.storage.local` 的 `buaWindowId` 键里以扛 service worker 重启；监听
  `chrome.windows.onRemoved` 在用户手动关窗时清除记录。

路由规则：

- Agent 的 `open_tab` → BUA 窗口，tab 以 `active: false` 打开，自动建 session
- Agent 的 `open_tab({ focus: true })` → 用户聚焦的窗口 + `active: true`。仅在用户明确要求"展示结果"时用
- 用户主动信任（popup Trust 按钮）把 session 建在用户自己的 tab 上；BUA 窗口不参与

## 生命周期 (Lifecycle)

Session 针对每个 `tabId` 有两个状态：`Idle` 和 `Active`。创建**有两条入口路径**（popup 信任 → 用户 tab；agent `open_tab`
→ BUA tab），五种退出原因，一个事件。

![Session 生命周期](/docs/images/browser-extension-session-lifecycle_zh.svg)

五种终止原因走同一套清理路径：detach 调试器、从 storage 清 session、发 `session_ended`（带具体
`reason`）。如果结束的 session 在 BUA 窗口里，连带关闭该 tab，最后一个 tab 关了就收窗。后端记录事件并 fail 掉对应 session 的所有在途请求。

## 用户可见表面

两个表面保证用户随时在控制：Chrome 原生调试条（系统级、不可屏蔽）和扩展 popup（每 session 独立控制）。两者在后台走同一条清理路径。

### Popup —— Stop now

点击 popup 里某个 session 卡的 **Stop now**，扩展会：

1. 调 `sessionManager.endSessionByTab(tabId, "user_stopped")` —— 只停这一个 session，同域其他 session 不受影响。
2. 从该 tab 卸载 `chrome.debugger`。
3. 如果该 tab 在 BUA 窗口里，关闭 tab；BUA 窗口最后一个 tab 关掉时自动收窗。
4. 该 tabId 所有在途请求被 reject 为 `internal_error`。
5. 向后端发 `session_ended { domain, reason: "user_stopped" }`。

不弹确认——用户按下去就是已决定了。超过一次 React 重渲染的延迟都是 bug。

### Chrome 调试条

只要扩展把 `chrome.debugger` 挂到一个 tab，Chrome 就会注入一条黄色横幅写 **"Zapvol Browser Bridge is debugging this
browser"** + 一个 **Cancel** 按钮。**这个横幅无法屏蔽**——Chrome 有意做得醒目，提醒用户有调试器正在读写输入。

把它当作**特性**：

- 用户**每时每刻**都看得到远程控制正在运行。
- 点横幅里的 **Cancel** 会触发 `chrome.debugger.onDetach`，扩展把它按 `user_stopped` 处理——走和 popup Stop
  now 相同的清理路径。
- 没有 API 或 manifest 权限能去掉这条。所有号称能"隐藏"它的扩展要么在违反 Chrome Web
  Store 政策，要么用的是即将废弃的 MV2 旧路径。

业内所有**本地浏览器**自动化方案（Anthropic computer-use demo、Browser
Use 本地模式、各种扩展化自动化）都要面对这条横幅。这是**在用户自己的 profile 上做真实输入自动化**的必要代价。

## 错误处理契约（agent 侧）

Agent 应当把作用域错误视为**当前 action 的终止错误**——不做静默重试。每个错误码有明确含义，agent 应当告诉用户：

| 错误码                   | 含义                        | Agent 应该                                     |
| ------------------------ | --------------------------- | ---------------------------------------------- |
| `scope_violation`        | 目标域名未授权              | 停止；告诉用户哪个域名被拦；请求授权           |
| `session_expired`        | TTL 过期                    | 停止；请用户在扩展 popup 重新授权              |
| `session_not_found`      | 目标没有活跃 session        | 同上                                           |
| `tab_not_found`          | Tab 已关闭                  | 停止，或先 `get_tabs` 换一个 tab               |
| `element_not_found`      | Selector 匹配不到元素       | 重新 `extract` 页面；推导新 selector；重试一次 |
| `timeout`                | Action 超时                 | 瞬态问题可配合 `wait_for` 重试一次，否则停止   |
| `debugger_attach_failed` | DevTools / 另一个调试器占用 | 请用户关 DevTools；不要重试                    |
| `invalid_action`         | Schema / action 名写错      | Agent bug——不要重试；报错                      |
| `internal_error`         | 意外失败                    | 停止；把错误消息报给用户                       |

这份契约写进了 `browser` 工具的 prompt（见
`packages/backend/src/agent/tools/browser.tool.ts`），每次工具加载时模型都会看到。

## 审计日志 (Audit log)

每次 session 的 `start` 和 `end` 都追加到 `chrome.storage.local` 的 `sessionHistory`
键，上限保留最近 1000 条。Options 页以倒序表格形式渲染：

- **When** —— 时间戳
- **Event** —— `START` 或 `END`（按颜色区分）
- **Domain** + tabId
- **Detail** —— `END` 行额外显示结束原因、持续时长、action 数

用户可一键清空（带确认对话框）。日志完全**本地存储**，不发送到后端；后端只收 `session_started` / `session_ended`
两个 WS 事件由 pool 自己记日志（`browser-bridge.pool.event`）用于运营观测。

**设计说明**：审计模块 (`session-history.ts`) **订阅**
session-manager 的事件总线 (`onSessionEvent`)，而不是被各个端点显式调用。这样 `session-manager.ts`
不掺杂审计关注点——如果日志格式要改，只碰一个模块。TTL 过期结束（由 `checkScope`
内部触发）也走同一条总线，日志自然就捕获了所有终止路径。
