# Zapvol Browser Bridge (BUA)

Chrome MV3 扩展，为 Zapvol Agent 提供 **Browser Use Agent (BUA)**
能力：让 agent 在用户**已登录的浏览器**里执行动作（navigate / click / type / screenshot / extract
…），用来绕过 agent 自身拿不到 session cookie 的站点（Gmail、内部系统、银行等）。

- **技术栈**：WXT + React 19 + Tailwind 4 + TypeScript strict
- **运行时**：Chrome MV3（background service worker + content scripts + `chrome.debugger`/CDP）
- **依赖边界**：仅依赖 `@zapvol/common`，不触碰 `@zapvol/app` / `@zapvol/backend`

> 完整开发约束与动作协议见
> [`.claude/rules/browser-extension.md`](../../.claude/rules/browser-extension.md)，项目总规范见根目录 `CLAUDE.md`。

## 安全模型（先看这一段）

BUA 本质是"远程遥控登录状态的浏览器"，授权面大。设计上的三个硬约束：

1. **按域名允许清单（allowlist）**：agent 只能在用户**显式授权过**的域名上执行动作。未授权域请求会被扩展拒绝（返回
   `error.code = "scope_violation"`），agent 侧必须当作终止错误处理，不得重试。
2. **Session 时效**：每次授权带 TTL（默认 15 分钟），到期自动失效。过期后 agent 必须重新触发用户同意。
3. **可视化 + 紧急停止**：popup 始终显示当前 session 状态（域名、tab、倒计时、已执行动作数），并提供一键 **Stop now**
   立刻 detach debugger 并撤销会话。

此外 Chrome 在 `chrome.debugger` 挂载期间会显示黄色 "Zapvol Browser Bridge is debugging this browser" 提示条——
**Chrome 不让去掉**，这是特性不是 bug：用户在整个 session 期间看得到 agent 在操作。

## 环境要求

- pnpm ≥ 10.32
- Node.js ≥ 20
- Chrome / Edge / Brave（Chromium 核）任一

## 首次安装

```bash
pnpm install
```

`postinstall` 会自动跑 `wxt prepare` 生成 `.wxt/` 类型文件。

## 两种测试方式

### 方式 A：WXT dev 模式（日常开发推荐）

```bash
pnpm dev:ext
```

WXT 会起一个**独立 Chrome profile**（与日常浏览器隔离），预装扩展并打开。

- Popup / Options 有 HMR
- Background / Content script 改动**自动 reload**
- 终端实时输出变更日志

> 首次运行若找不到 Chrome，可创建 `apps/browser-extension/web-ext.config.ts` 指定 `binary` 路径持久化。

### 方式 B：加载已解压扩展（用日常浏览器）

适用场景：需要真实 cookie、已登录的站点、或验证上架前行为。

```bash
pnpm build:ext
```

1. `chrome://extensions`
2. 右上角开**开发者模式**
3. 点**加载已解压的扩展程序**，选：`apps/browser-extension/.output/chrome-mv3/`
4. 点图钉固定到工具栏

改代码后：`pnpm build:ext` → `chrome://extensions` → 点扩展卡片 🔄。

## 4 个调试入口

| 位置               | 怎么打开                                                 | 看什么                                                                                           |
| ------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Popup**          | 点工具栏 zapvol 图标 → 右键 → "检查"                     | Session 面板渲染、kill 事件                                                                      |
| **Options**        | `chrome://extensions` → Zapvol → "扩展程序选项" → F12    | 允许清单增删、TTL 配置                                                                           |
| **Background SW**  | `chrome://extensions` → Zapvol → **Service worker** 链接 | WS 连接、`chrome.debugger` attach/detach、session 状态机（`[zapvol] background worker started`） |
| **Content Script** | 打开任意网页 → F12 → Console → 过滤 `[zapvol]`           | DOM 抓取辅助、元素索引                                                                           |

> Service worker 显示"非活动"是正常的——MV3 会在空闲时 terminate 后台。点它会唤醒并显示最新日志，也能断点。

## 常用命令

| 命令                                            | 作用                                 |
| ----------------------------------------------- | ------------------------------------ |
| `pnpm dev:ext`                                  | WXT dev 模式（独立 profile + HMR）   |
| `pnpm build:ext`                                | 构建生产产物 → `.output/chrome-mv3/` |
| `pnpm --filter browser-extension build:firefox` | 构建 Firefox 版                      |
| `pnpm --filter browser-extension zip`           | 打 zip 用于分发                      |
| `pnpm --filter browser-extension compile`       | 仅类型检查（`tsc --noEmit`）         |
| `pnpm --filter browser-extension lint`          | ESLint                               |

## 动作清单（agent 侧调用）

Agent 通过 backend 的 **单个 `browser` 工具** + action 枚举调用扩展，命名对齐
[Browser Use](https://github.com/browser-use/browser-use)：

| Action                               | 作用                                               |
| ------------------------------------ | -------------------------------------------------- |
| `navigate(url)`                      | 在 session tab 打开 URL（域名必须在 allowlist 内） |
| `click(selector \| index)`           | 经 CDP `Input.dispatchMouseEvent` 发真实点击       |
| `type(selector, text)`               | 经 CDP 发真实键入                                  |
| `press_key(key)`                     | 按具名键                                           |
| `scroll(direction, amount)`          | 滚动                                               |
| `screenshot(fullPage?)`              | CDP `Page.captureScreenshot`                       |
| `extract(selector?)`                 | 返回 DOM 文本 / accessibility tree 片段            |
| `wait_for(selector, timeoutMs?)`     | 轮询直到元素可见或超时                             |
| `get_tabs()`                         | 列出 allowlist 范围内的 tab（仅元数据）            |
| `open_tab(url)` / `close_tab(tabId)` | tab 生命周期                                       |

单次调用一个 action。多步任务由 agent 多次调用完成。

## 目录速览

```
apps/browser-extension/
  wxt.config.ts                  # manifest: debugger/tabs/scripting/activeTab/storage + <all_urls>
  entrypoints/
    background.ts                # 改这里：WS client、session manager、CDP 驱动
    content.ts                   # 改这里：DOM 辅助（元素索引、snapshot）
    popup/App.tsx                # 改这里：session 面板（状态 + 倒计时 + kill）
    options/App.tsx              # 改这里：allowlist + session 默认值
  assets/logo.svg                # 工具栏图标源 —— auto-icons 自动转 PNG
  public/zapvol.svg              # UI <img> logo
  lib/                           # ws-client / debugger-controller / session-manager（后续添加）
  globals.css                    # @import "tailwindcss"
  .output/chrome-mv3/            # 构建产物（git-ignored）
  .wxt/                          # WXT 生成类型（git-ignored）
```

## 故障排查

| 现象                               | 原因                           | 解决                                                   |
| ---------------------------------- | ------------------------------ | ------------------------------------------------------ |
| 工具栏拼图图标（不是 zapvol 闪电） | auto-icons 没跑 / 旧产物       | 重跑 `pnpm build:ext`                                  |
| `chrome.debugger.attach` 失败      | 同一 tab 已打开 DevTools 占用  | 关闭 DevTools 再执行；或换 tab                         |
| 黄色"正在调试"提示条无法去掉       | Chrome 强制行为                | 这是设计使然；session 结束后会自动消失                 |
| Session 到期后 agent 还继续请求    | agent 未处理 `session_expired` | 按规范视为终止错误；不要让 agent 吞掉                  |
| Service worker 一直 inactive       | MV3 正常行为                   | 点它唤醒；有消息进来也会唤醒                           |
| 改代码 popup 不更新                | 不在 dev 模式                  | `pnpm dev:ext` 或 `chrome://extensions` 点 🔄          |
| Tailwind 失效                      | entrypoint 没 import 样式      | 确认 `main.tsx` 里有 `import "../../globals.css"`      |
| 跨域 iframe 里的元素点不到         | CDP 默认只挂顶层 target        | 对 iframe 需要 `Target.attachToTarget`；或文档注明限制 |

## 发布流程（后续用到再看）

三段式。见 [`.claude/rules/browser-extension.md`](../../.claude/rules/browser-extension.md) → "Build / Package /
Distribute"。

1. **开发**：`pnpm dev:ext` / load unpacked
2. **内测**：`pnpm --filter browser-extension zip` → GitHub Release
3. **公开**：Chrome Web Store（$5 注册 + 隐私政策 + 审核）——BUA 扩展因 `debugger`
   权限通常会被额外审查，隐私政策需明确写：仅在用户显式授权的域名和时段内下发 debugger 指令，无后台遥测页面内容。

## 协议兼容性

每条消息带 `protocolVersion`。服务端握手阶段拒绝不兼容版本。新增破坏性变更：

1. bump `protocolVersion`
2. 保持旧版本至少一个 release 向后兼容
3. 在扩展 `CHANGELOG.md` 记录

Schemas 维护在 `@zapvol/common/src/schemas/browser-bridge.ts`（Phase 4 添加）。
