# Aibuddy Browser Bridge (BUA)

> Chrome MV3 扩展 —— 让 Aibuddy agent 借用员工**已登录**的浏览器**读取信息**。**内部工具，UX 优先。**

|  协议  | 系统 idle 回收 | 审计日志上限 | Action 数 | Consent UI |
| :----: | :------------: | :----------: | :-------: | :--------: |
| **v5** |   **30 min**   |   **1000**   |  **14**   |   **无**   |

- **技术栈**：WXT + React 19 + Tailwind 4 + TypeScript strict
- **运行时**：Chrome MV3（background service worker + content scripts + `chrome.debugger`/CDP）
- **依赖边界**：仅 `@aibuddy/common`，不触碰 `@aibuddy/app` / `@aibuddy/core`
- **定位**：登录态网页的**信息提取** agent（读，不做事）；不做 consent gating —— 安全靠审计 + 一键急停 + 生命周期清理

完整规则：[`.claude/rules/bua.md`](../../.claude/rules/bua.md) · 根目录规范：`CLAUDE.md`

## 核心能力：只做信息提取

**BUA 只做一件事：从登录态网页里把有价值的信息完整、结构化地取回来。** 它是**读**，不是**做** —— 穿过登录墙拿数据，
不替用户发送 / 删除 / 下单或办任何会改变状态的事。这是当下唯一要处理好的能力，其余一律暂缓。

判断一个动作在不在核心内，只看**意图**：它服务于"取到信息"，还是"改变世界"？

- **在核心内（服务于读）**：navigate、搜索 / 设过滤器 / 选下拉 / 日期区间、翻页 / 滚动加载、`extract` / `collect` 结构化抽取。
- **不在核心内（改变世界，暂不做）**：提交有副作用的表单（发送 / 发帖 / 下单）、删除 / 归档 / 修改 / 审批、多步"办事"工作流。

> 过滤 / 搜索 / 翻页虽然用到 click / type，但只改变"我这次看到什么"，不改服务器上的真实数据，所以属于读路径。判据是**意图**，
> 不是"读动词 vs 写动词"。遇到真正"改变世界"的动作，browser subagent 会停下并在 `complete` 里上交给人，而不是尝试点下去。

## 30 秒看懂：一次 `click` 经过了谁

```
主 agent
  │ task({ subagent_type: "browser", prompt })
  ▼
browser subagent                ← 独立上下文，10–20 步 ReAct（不污染主对话）
  │ browser({ action, tabId })
  │ WebSocket (v5 握手)
  ▼
background service worker       ← 扩展内**唯一**决策点
  → isDomainBlocked(domain)     ── blocklist 命中返回 domain_blocked，agent 视为终止
  → ensureSession(tabId, domain) ── 首次 action 自动创建 session（无 approval 步骤）
  → tab-lock(tabId)             ── 同 tab 串行，跨 tab 并发
  → debugger-controller         ── chrome.debugger.sendCommand
  → Chrome tab                  ── isTrusted=true 真实输入事件
  ← dom-stability               ── 等 DOM 静默 ≤120 ms（上限 1.5 s）+ urlChanged 信号
  → recordAction(tabId)         ── 累加 session.actionCount + 刷新 lastActionAt（end 时进审计）
```

- **为什么经过 subagent**：10–20 步 ReAct loop 不污染主对话上下文；主 agent 收到的只是最终摘要
- **为什么 background 是唯一决策点**：content script 会随导航销毁；只有 SW 能承载 session + WS + CDP
- **为什么要 tab-lock**：并发 CDP 对同 tab 发真实输入会互相踩
- **为什么没有 Approve 步骤**：内部员工无需每次确认 ——
  session 首次 action 自动创建，accountability 由审计日志 + 一键急停提供

## 为什么不是 Playwright / Puppeteer

BUA 要解决的是：**让 agent 读到它自己拿不到 session cookie 的站点里的信息** —— Gmail、公司内网、Notion workspace、内部 SaaS。

- **Playwright / Puppeteer 跑 headless**，没有用户登录态。要登录就得把密码/2FA 交给 agent，安全模型崩塌
- **`fetch()` + cookie** 同理：agent 拿不到你常驻浏览器里的 cookie，也不应该拿
- **BUA 的选择**：借员工**已登录**的 Chrome，通过 `chrome.debugger` 发 `isTrusted=true`
  的真实输入事件；信任边界靠部署域（内部）而非每次 consent

## BUA 不做什么

- ❌ **不做"改变状态"的操作** —— 只读取信息，不替用户发送 / 删除 / 下单 / 办事；遇到这类动作 subagent 停下并上交给人（当下唯一定位）
- ❌ **不做面向公众的产品** —— 内部工具，不走 Chrome Web Store；通过 GitHub Release / IT 私有渠道分发
- ❌ **不做 headless 爬虫** —— agent 在员工眼皮底下操作，Chrome 黄条可见、popup 一键急停
- ❌ **不做反爬军备竞赛** —— 只提供 `isTrusted=true` 的基础真实输入；站点主动屏蔽即视为 out-of-scope
- ❌ **不做 consent / approval UI** —— 这是刻意的 UX 选择。员工无需每次 click Trust；accountability 由审计 + kill
  switch 提供
- ❌ **不保存密码 / 2FA** —— 那是 Chrome / 员工的事；BUA 只消费已有登录态
- ❌ **不暴露给主 agent 直用** —— 必经 `task({ subagent_type: "browser" })` subagent 包装

## 安全模型（UX 优先 · 三不变量）

1. **完整审计** —— 每次 session 的 start 和 end 都 append 到
   `sessionHistory`（1000 条上限，Options 页展示）。End 条目带 reason / durationMs /
   actionCount，会话级活动可还原。并行地，`session_started` / `session_ended` / `domain_blocked` / `tab_closed` /
   `global_stop` 等 WS event 流到服务端做运营观测，后端 `task_milestone` 事件另记每个 action 的出入。**post-hoc
   accountability**，不是 pre-consent。
2. **用户主导急停** —— popup 一个红色 "Stop all" 按钮，立即 detach 所有 debugger + end 所有 session + 发 `global_stop`
   WS event。永远一键可达。
3. **干净生命周期** —— session 在以下情形自动结束：tab 关 / 系统 idle 30 min / 屏幕锁定 / Chrome 黄条 Cancel / SW 卸载 /
   blocklist 加入该 domain。**没有 TTL 倒计时**。

**Chrome 黄条** "Aibuddy Browser Bridge is debugging this browser" **不可去掉**
—— 这是 Chrome 的非可绕过安全信号。员工 onboarding 时告知"看到黄条 = agent 在工作；点 Cancel 可停"即可。

### 边界（有意不做）

- **无 per-domain allowlist UI** —— 默认任何域可访问。Options 里有
  **blocklist**（默认为空），用于显式拒绝（银行、薪酬、合规敏感工具）。
- **无 Approve / Trust 按钮** —— popup 是活动监视器，不是授权面板。
- **无 TTL 倒计时** —— session 随 tab 存活，idle / lock 仍会清理。
- **floating ball 只在 agent 在该 tab 活跃时渲染** —— 闲置时完全不挂载。用户主动发任务走 Cmd/Ctrl-K command palette。

## 架构：三脉一根

> 深入：[`architecture.md`](../marketing/src/content/docs/en/bua/architecture.md)

`background.ts` 是 composition root，装配三条脉络：

```
UI 5 层 ────────── contracts/ → services/ → context/ → hooks/ → entrypoints/
                    禁止组件直调 chrome.*；UI ↔ runtime 通过 BridgeService 契约
                    （local 实现在 background 侧 / runtime 实现在 UI 侧代理）

Session 生命周期 ─ session-manager + idle-session-guard + session-history
                    按 `tabId` 主键（不是 domain，同域可多 session）
                    所有终止路径（idle / lock / tab-close / stop / blocklist-add）
                    通过 onSessionEvent 事件总线统一 fan out → WS session_ended

动作执行 ───────── action-dispatcher → debugger-controller + bua-window-manager
                    + lib/{tab-lock, dom-stability, obstacle-detect}
                    blocklist 检查 → ensureSession → tab-lock → CDP 派发 → recordAction
                    agent 开的 tab 默认落最小化非聚焦的 BUA window
```

## 安装 & 开发

```bash
pnpm install                       # postinstall 自动跑 wxt prepare
pnpm dev:ext                       # WXT dev：独立 Chrome profile + HMR（日常开发推荐）
pnpm build:ext                     # 生产产物 → apps/bua/.output/chrome-mv3/
pnpm --filter @aibuddy/bua zip      # 打 zip 用于分发
pnpm --filter @aibuddy/bua compile  # 仅类型检查
```

**用日常浏览器测**（需要真 cookie / 已登录站点）：`pnpm build:ext` → `chrome://extensions` 开发者模式 → 加载已解压指向
`apps/bua/.output/chrome-mv3/`。改代码后重跑 build 并回到 `chrome://extensions` 点 🔄。

详细开发流程与调试技巧：[`development.md`](../marketing/src/content/docs/en/bua/development.md)。

## 5 个调试入口

| 位置               | 怎么打开                                        | 看什么                                       |
| ------------------ | ----------------------------------------------- | -------------------------------------------- |
| **Popup**          | 工具栏图标 → 右键 → 检查                        | 活动监视 / Stop all / BUA window 显隐        |
| **Options**        | `chrome://extensions` → 扩展程序选项 → F12      | blocklist / 审计日志                         |
| **Sidepanel**      | 打开 sidepanel → 右键 → 检查                    | 任务实时进度 + 事件流                        |
| **Background SW**  | `chrome://extensions` → **Service worker** 链接 | WS / debugger attach/detach / session 状态机 |
| **Content Script** | 任意页面 F12 → Console 过滤 `[aibuddy]`          | 浮球 / 命令面板 UI                           |

> SW 显示"非活动"正常 —— MV3 空闲 terminate；点击唤醒或有消息进入都会唤醒。

## 动作清单

主 agent 通过 `task({ subagent_type: "browser" })` 派发，subagent 内部调 `browser` 工具。**所有 tab 操作可接 `tabId?`**
用于多 session 消歧。命名对齐 [Browser Use](https://github.com/browser-use/browser-use)。

> **当前定位下，这些动作都服务于"取信息"**：navigate / 过滤 / 翻页 / 滚动是为读到目标数据，`extract` 是读本身。改变状态的
> 动作（发送 / 删除 / 下单）不在职责内 —— 参见上文"核心能力"节。click / type / scroll 保留是因为过滤与翻页需要它们。

| Action                                                           | 作用                                                                                             |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `navigate(url, tabId?)`                                          | 在目标 tab 打开 URL（首次 action 自动建 session；blocklist 命中返回 `domain_blocked`）           |
| `click` / `type` / `hover` / `press_key` / `scroll` / `wait_for` | 带 `uid` 或 `selector`；**uid 优先**（来自上次 extract 的 `elements`，2–3 字符，抗类名变化）     |
| `evaluate(expression, tabId?)`                                   | 页面内跑 JS 并拿回值；自动接管 dialog 防死锁                                                     |
| `extract(selector?, tabId?)`                                     | 返回 `{ text, markdown, elements, obstacle? }` —— markdown + AX 树 uid + 登录墙/CAPTCHA/403 判定 |
| `collect({ itemSelector, fields, nextSelector?, … }, tabId?)`    | **分页结构化抽取**（信息提取主力）——逐页把列表抽成紧凑行 + `stoppedReason`；会话过期弹登录墙时以 `obstacle` 提前中止 |
| `screenshot(fullPage?, tabId?)`                                  | CDP `Page.captureScreenshot`（默认 JPEG q=80）                                                   |
| `get_tabs()`                                                     | 列出 tab（blocklist 域自动过滤；仅元数据）                                                       |
| `open_tab(url, focus?)`                                          | 新开 tab + 自动 session；默认落 **BUA window**；`focus: true` 才落用户主窗口                     |
| `close_tab(tabId)`                                               | 关闭 tab（同时结束其 session）                                                                   |

完整 schema 与错误码：[`protocol.md`](../marketing/src/content/docs/en/bua/protocol.md)。

## 目录结构（索引）

> 三脉组成与职责见上文"架构"节；各脉内部职责详述见
> [`architecture.md`](../marketing/src/content/docs/en/bua/architecture.md)。

```
apps/bua/
  wxt.config.ts                      # manifest + srcDir:"src" + externally_connectable + auto-icons
  src/
    entrypoints/                     # background + popup + options + sidepanel + 2 content scripts
    contracts/ services/ context/ hooks/   # UI 5 层
    session-manager.ts               # ╮
    idle-session-guard.ts            # ├ Session 生命周期（无 TTL 调度器）
    session-history.ts               # ╯
    action-dispatcher.ts             # ╮
    debugger-controller.ts           # ├ 动作执行
    bua-window-manager.ts            # ╯
    ws-client.ts                     # ╮
    runtime-protocol.ts              # ├ 通信层
    runtime-handler.ts               # │
    bridge-config.ts                 # ╯
    lib/                             # 纯函数：obstacle-detect / dom-stability / tab-lock
    assets/logo.svg                  # auto-icons 唯一图标源
    public/aibuddy.svg                # UI <img> 用
    globals.css                      # @import "tailwindcss"
```

## 故障排查

| 现象                          | 原因                              | 解决                                              |
| ----------------------------- | --------------------------------- | ------------------------------------------------- |
| 工具栏拼图图标（不是 aibuddy） | auto-icons 未跑 / 旧产物          | 重跑 `pnpm build:ext`                             |
| `chrome.debugger.attach` 失败 | 同 tab 已开 DevTools              | 关 DevTools 或换 tab                              |
| 黄色"正在调试"去不掉          | Chrome 强制行为                   | 设计使然，session 结束自动消失                    |
| Agent 收到 `domain_blocked`   | 目标域在 blocklist 里             | 视为终止错误，不要换 tab 重试                     |
| 黄条 Cancel 后 action 静默挂  | `handleDebuggerDetached` 需清内存 | 已修：现在会同步清 `attached` 集合再 end session  |
| Service worker 一直 inactive  | MV3 正常行为                      | 点击唤醒；消息进入也会唤醒                        |
| popup 改代码不更新            | 非 dev 模式                       | `pnpm dev:ext` 或 `chrome://extensions` 点 🔄     |
| Tailwind 失效                 | entrypoint 未 import              | `main.tsx` 里有 `import "../../globals.css"`      |
| 跨域 iframe 里的元素点不到    | CDP 默认只挂顶层 target           | iframe 用 `Target.attachToTarget`；或文档声明限制 |

## 发布流程

**仅走内部发布**：`pnpm build:ext` → `pnpm --filter @aibuddy/bua zip` → GitHub Release / IT 私有分发页面。**不走Chrome
Web Store** —— 带 `<all_urls>` + `debugger` + 静默执行的内部工具在 Web
Store 会被驳回，而且 Store 审查与我们的内部部署模型也不匹配。若未来需要对外版本，需另行加回 consent
UI 层，属于独立产品而非本包的重配置。

## 延伸阅读

- [`overview.md`](../marketing/src/content/docs/en/bua/overview.md) —— 动机与定位（本页的深化）
- [`architecture.md`](../marketing/src/content/docs/en/bua/architecture.md) —— 三脉组件详述 + 依赖关系
- [`session-model.md`](../marketing/src/content/docs/en/bua/session-model.md) —— `tabId` 主键 / 多 session
  / 所有销毁路径
- [`protocol.md`](../marketing/src/content/docs/en/bua/protocol.md) —— WS schema + 版本演进 + 错误码
- [`development.md`](../marketing/src/content/docs/en/bua/development.md) —— HMR / 断点 / 构建内幕
- [`.claude/rules/bua.md`](../../.claude/rules/bua.md) —— 完整开发约束（BUA-specific NEVER 规则 + 添加新 action 步骤）
