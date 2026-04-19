---
title: Browser Use Agent (BUA)
description: 为什么 Zapvol 需要一个 Chrome 扩展作为 BUA 的一等公民、它解锁了什么能力、和云端 headless 浏览器有什么区别
lang: zh-cn
order: 1
---

## 问题

Agent 能覆盖公开 Web 内容（搜索、抓取、结构化 API），但一碰到需要登录的站点就撞墙。Gmail、Notion、公司内部系统、银行后台、多租户 SaaS
—— 这些都躲在 cookie、OAuth session 和 MFA 后面，agent 拿不到。

常见解法是**云端 headless 浏览器**（Browserbase、Steel、自建 Playwright 集群）。这些方案对公开 Web 自动化很好，但对
**需要用户登录态**的任务就无能为力 —— _"读我的日程"_、_"从这个门户导出我的发票"_
这类任务，用户的 session 在**用户自己的浏览器里**，云端 worker 根本没有。

## 答案 —— Browser Use Agent (BUA)

Zapvol 搭配一个 **Chrome
MV3 扩展**，让 agent 在**用户已登录的浏览器**里执行操作。扩展把 agent 发出的高层动作代理成对用户显式授权过的 tab 的 Chrome
DevTools Protocol
(CDP) 命令。这和 Anthropic 的 computer-use 工具是同一个能力模式，只是作用域限定在**单个已登录的浏览器 tab**
而不是整个远程桌面。

![BUA 概念](/docs/images/browser-extension-bua-concept_zh.svg)

## 为什么需要专门的扩展

| 替代方案                                  | 为什么不适合这个场景                                            |
| ----------------------------------------- | --------------------------------------------------------------- |
| 云端 headless Playwright (Browserbase 等) | 在干净 profile 中运行——拿不到用户的 cookie / MFA 状态           |
| Native messaging host                     | 需要单独安装二进制 + plist 注册                                 |
| Bookmarklet / 页面注入脚本                | 伪造事件过不了 `event.isTrusted` 校验——见下文                   |
| 应用内嵌 Electron webview                 | 不复用用户的默认 Chrome profile；要求用户在第二个浏览器重新登录 |

### 为什么必须用 CDP，而不是页面注入脚本

现代登录态站点（Gmail、Google Accounts、大多数企业 SaaS）把敏感输入处理函数用 `event.isTrusted === true`
兜底。任何由页面 JavaScript 合成的事件 —— `element.click()`、手动构造的 `MouseEvent`、bookmarklet —— 到达时
`isTrusted = false`，会被静默忽略。

只有两种事件源能产生受信任事件：**用户真实硬件**，以及 **`chrome.debugger` 的 `Input.dispatchMouseEvent` /
`Input.dispatchKeyEvent` CDP 命令**。第二条路只有安装了的、带 `debugger`
权限的 Chrome 扩展能走。这一个约束就排除了上表所有其它方案，也是 BUA 必须以扩展形态交付（而不是 agent 调用的某个库）的根本原因。

## 三个安全不变量 (Security Invariants)

远程控制一个已登录的浏览器是很大的授权。整套设计依赖三个不变量，**全部在扩展侧强制**——因为只有扩展看得到真实 tab。

1. **按域名允许清单 (Per-domain allowlist)** —— agent 只能操作用户在扩展 popup 里显式确认过的域名。未授权请求直接以
   `error.code = "scope_violation"` 拒绝，后端根本不会触达这些域名。
2. **时效 session (Time-scoped session)** —— 每次授权都带 TTL（默认 15 分钟）。过期后任何在途动作返回
   `session_expired`，必须重新弹窗授权。这限制了 pairing token 被盗、或 agent 跑飞时的爆炸半径。
3. **用户一键中止 (User-initiated kill)** —— popup 展示当前活跃 session（域名、tab、倒计时、已执行动作数）和一个 **Stop
   now** 按钮，点一下立即 detach 调试器并撤销 session。

除此之外，只要扩展挂着调试器，Chrome 就会显示它原生的 "Zapvol Browser Bridge is debugging this
browser" 黄色提示条。这条提示扩展代码**无法屏蔽** —— 把它当作特性而不是 bug 才是正确视角：用户**持续看得到**
agent 每一次在远程控制浏览器。

## 工具表面 (Tool Surface)

主 agent **不直接**看到 `browser` 工具。BUA 被封装成一个**内建 subagent**：主 agent 通过标准 `task` 工具带
`subagent_type: "browser"` 委派过去，浏览器子 agent 在**独立上下文**里跑多步循环（extract → 推理 → click → …），最后
返回一份 summary。

`browser` 工具本身 —— 单工具 + 11 种 action 的判别联合（navigate、click、type、screenshot、extract 以及另外七个）
—— 住在子 agent 的私有工具箱里。命名对齐 [Browser Use](https://github.com/browser-use/browser-use)，让 LLM 的既有熟
悉度可以迁移过来。多步流程靠**反复调用同一工具**拼装，重试和取消语义保持简单。

**为什么要这层封装**：BUA 的最小有意义单元是"一个循环"，不是"一次调用"。典型的"抓 3 个候选人"任务会跑 17 次 browser
action。如果主 agent 直接跑这个循环，每一步都要**重送**主对话上下文——成本随主对话长度线性放大。内建 subagent 给 BUA
独立的上下文，主线程保持干净：一次委派进去，一次 summary 出来。

完整的 action 列表、参数、返回、错误码见 [Protocol](./protocol)；subagent 封装和上下文隔离细节见
[Browser Tool](../architecture/browser-tool)。

## 用户看到什么

三个表面，都刻意做得显眼：

- **Chrome 原生黄色调试条** —— 系统级、不可屏蔽，只要扩展挂着就一直显示。
- **扩展 popup** —— 列出每一个活跃 session（域名、tab、过期倒计时、已执行动作数）、每个 session 各一个 **Stop now** kill
  switch、与 Zapvol 后端的连接状态、以及 BUA 窗口的 **Show / Hide** 切换。
- **BUA 窗口** —— agent 自己开的 tab 都落在一个独立的最小化窗口里，用户主浏览器不被打扰，但一键就能调出来查看。

用户和 agent 之间的契约一眼就能看清：_在哪个站点、哪个 tab、还能用多久、已经做了几步、怎么关掉_。多 session 语义和 BUA 窗口的不变量见
[Session 模型](./session-model)。
