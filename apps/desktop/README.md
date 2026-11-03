# Aibuddy Desktop

> Electron 桌面版 —— AI agent 在**你本机**执行,数据不出这台电脑。**单用户 · 本地优先 · BYOK。**

|    静态加密    |  密钥托管   |        Sandbox        |  Loopback  |   发布标签   |     目标平台      |
| :------------: | :---------: | :-------------------: | :--------: | :----------: | :---------------: |
| SQLCipher 全库 | OS keychain | node（本机 FS+shell） | **:38273** | `desktop-v*` | Win · mac · Linux |

- **技术栈**:Electron 41 + electron-vite 5 + React 19 + Tailwind 4 + TypeScript strict
- **存储**:SQLite（better-sqlite3-multiple-ciphers）位于 `{userData}/aibuddy.db`,WAL,**全库加密**
- **定位**:把 server 的 agent 能力搬到本机执行;凭证与数据留在这台电脑,不经我们的服务器
- **共享**:UI / hooks / 契约全部复用 `@aibuddy/app`;业务逻辑复用 `@aibuddy/core`;仅存储层是 SQLite

根目录规范:[`CLAUDE.md`](../../CLAUDE.md) · 客户端分层:[`.claude/rules/client.md`](../../.claude/rules/client.md)

## 30 秒看懂:从启动到一次 task 经过了谁

```
用户双击启动
  ▼
main process（app.whenReady）
  → loadOrCreateDbKey()          ── OS keychain(safeStorage)透明解出 32B DB 密钥,首启则生成
  → initDatabase(key)            ── PRAGMA key 打开加密 SQLite（WAL）
  → registerAllHandlers(db)      ── task / chat / agent / mcp … 全部 IPC 就此注册
  → startLocalApiServer()        ── loopback :38273(与 server 同一 createApp,over SQLite)
  → createWindow()               ── 渲染层直接进入 App（无解锁屏,所有通道已就绪）
  ▼
用户发 task
  → agent:run（IPC,流式）
  → runAgentLoop() 在主进程**内联**执行   ── 不进队列、不经我们的服务器
  → node sandbox:本机文件系统 + shell,每 task 独立 workspace,execute 默认 30s 超时
  → 模型调用用**你自己的** API key（Electron safeStorage 加密,BYOK 直连厂商）
  ← SSE-over-IPC 实时流回渲染层
```

- **为什么启动零感知**:DB 密钥经 OS keychain 透明解密,不需用户输密码;首启生成密钥并入库,之后每次直接进 App
- **为什么 agent 内联跑**:桌面单进程单用户,不需要 server 的 Redis 队列 + 分布式锁;一条消息进、一路流式出
- **为什么 IPC + HTTP 双层**:流式 / 实时(agent、task、window)走 IPC;纯 CRUD(project、schedule…)走 loopback
  HTTP,与 web 复用同一契约

## 为什么要有桌面版(而不是只有 Web / 远程)

诉求很直接:**任务在本地执行比在远程更安全。**

- **远程版**:数据、对话、API key 都会经过我们的服务器 —— 对敏感场景是硬伤
- **桌面版**:SQLite 全库加密留在本机;DB 密钥与 API key 都进 OS
  keychain(safeStorage);agent 在本机跑、模型 BYOK 直连厂商;**信任边界是"这台机器 + 你的 OS 账户",不是我们的运维**

这不是 Web 版的裁剪,而是把信任边界从云端收回到本机。

## 本项目不做什么

- ❌ **不做多租户 / admin / teams / RBAC / credit 配额** —— 那些是 SaaS server 的职责;桌面是单用户,刻意不追平
- ❌ **不是无头服务器 / CI runner** —— 有人值守的桌面 app,不做无人值守批处理
- ❌ **不做跨设备同步** —— 数据留在本机是**特性**,不是缺陷;要多端就用 Web/server 版
- ❌ **不做启动密码 / 二次解锁** —— 信任 OS 账户即可,DB 密钥由 keychain 透明托管;不防"已拿到你解锁后的进程"这一层
- ❌ **不代管模型 / key** —— 纯 BYOK,catalog 初始为空,由用户自己添加
- ❌ **不内置浏览器自动化** —— 浏览器能力由用户自装的 chrome-devtools MCP 提供(桌面端专属),不随应用打包

## 安全模型(本地优先 · 三层 + 边界)

1. **数据主权** —— DB、密钥、agent 执行全部本地,无 server 往返。模型调用用用户自己的 key,直连厂商。
2. **静态加密** —— 整个 SQLite 用 SQLCipher 加密。一把随机 32 字节 DB 密钥用 Electron `safeStorage`(Windows DPAPI /
   macOS Keychain / Linux libsecret)加密后存于 `vault.json`(权限 0600),启动时由 OS 为当前登录账户透明解出 ——
   **无启动密码**。
3. **凭证隔离** —— provider API key 同样用 Electron `safeStorage` 加密后再入库,与 DB 密钥同一机制。

**边界(诚实说明):**

- **门禁是 OS 账户** —— DB 密钥托管于 OS
  keychain,登录本机即可解密。刻意不加启动密码,换取零摩擦启动;若 OS 账户被攻破则失守。
- **agent 的 shell 拥有完整机器权限** —— `execute`
  工具能跑任意命令、读写任意文件(`sandbox:false`,原生模块与本机执行需要)。这既是"本地执行"的能力,也是风险面 —— 当前无逐命令确认门(见"路线图")。
- **加密保护的是"硬盘 / DB 文件被拷到别的机器"** —— 不保护"攻击者已拿到你解锁后的 OS 会话或运行进程"。

## 架构(main process 是 composition root)

`src/main/index.ts` 装配:**DB 密钥(keychain)→ 加密 DB → repositories → services → IPC handlers + loopback API**。

```
security/          db-key-vault:随机 DB 密钥 × safeStorage 透明托管(loadOrCreateDbKey)
db/                加密 SQLite:init(PRAGMA key + 明文→加密一次性迁移)+ schemas
repositories/      @aibuddy/core 各接口的 SQLite 实现(task / chat / agent / workbench / …)
handlers/          IPC glue:ipcMain.handle → @aibuddy/core service(类比 server 的 routes)
infra/             safe-storage 加密 · 本地文件存储 · interval 调度
local-api-server   loopback :38273,与 server 同一 createApp,over SQLite services
updater.ts         electron-updater:打包版启动时检查 GitHub Releases
```

渲染层(`src/renderer/`)复用 `@aibuddy/app` 的 `AppRoutes`;数据访问经 `ipc/*` 包装或 loopback HTTP。分层约定见
[`.claude/rules/client.md`](../../.claude/rules/client.md)。

## 安装 & 开发

```bash
pnpm install                          # postinstall 自动为 Electron 重建 better-sqlite3-multiple-ciphers
pnpm dev:desktop                      # electron-vite dev(渲染层 :8002),日常开发推荐
pnpm --filter @aibuddy/desktop build  # 编译 main/preload/renderer → out/
```

启动**无需密码**:DB 密钥由 OS keychain 透明托管,首启自动生成、之后直接进入 App。已有的旧**明文** `aibuddy.db`
会在首次加密启动时**自动迁移**为加密库(旧文件留作 `.plaintext.bak`)。

## 打包 & 分发

```bash
pnpm --filter @aibuddy/desktop package:dir   # 快速冒烟:不出安装器,产物在 release/*-unpacked/
pnpm --filter @aibuddy/desktop package        # 出当前平台安装器
```

发布走 `desktop-v*` 标签触发 CI(三平台构建 + 发布 + auto-update manifest)。签名证书、GitHub
secrets、验证清单等**完整流程见 [`RELEASE.md`](./RELEASE.md)**。

## 目录索引

```
apps/desktop/
  electron-builder.yml    # 打包配置(Win NSIS / mac dmg arm64+x64 / Linux AppImage)
  build/                  # icon.png(1024)+ entitlements.mac.plist
  resources/              # icon.ico + icon.svg(运行时窗口图标)
  src/
    main/                 # 主进程:security / db / repositories / handlers / infra / updater
    preload/index.ts      # contextBridge + IPC 通道白名单
    renderer/             # 复用 @aibuddy/app;ipc/ 包装 + transport
```

## 故障排查

| 现象                                      | 原因                                                | 解决                                                                                     |
| ----------------------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 启动即崩,报 sqlite 原生模块加载失败       | `.node` 未按 Electron ABI 重建                      | `pnpm --filter @aibuddy/desktop rebuild` 或重跑 postinstall                              |
| 启动即崩,报 DB 无法解密 / keychain 不可用 | keychain 后端缺失(Linux 无 libsecret)或换了 OS 账户 | 装 gnome-keyring/libsecret;换账户则旧库不可解,`vault.json` 会归档为 `.legacy.bak` 后重建 |
| `打不开数据库 / file is not a database`   | 旧明文库迁移未完成 / DB 密钥不匹配                  | 检查 `vault.json` 与 `aibuddy.db` 是否同一套;看主进程日志                                |
| 打包后启动白屏                            | pnpm 符号链接依赖未被 electron-builder 收集         | 见 [`RELEASE.md`](./RELEASE.md) 的 "pnpm packaging caveat"                               |
| task 能发但工具无 MCP                     | 桌面 MCP 运行时尚未接线(no-op provider)             | 已知,见"路线图";用内置工具(FS/shell)                                                     |

## 路线图(本批之后)

- **Phase C** — 本地 MCP 直连(stdio,现为 no-op)、断连/崩溃恢复。桌面直连本机 MCP 是 server 给不了的差异化。
- **Phase D** — 本地 Knowledge base(本地 RAG,与"数据不外流"天然契合)。

## 延伸阅读

- [`RELEASE.md`](./RELEASE.md) —— 打包 / 签名 / 发布 / auto-update 完整 runbook
- [`platform/auth`](../../../aibuddy-web/src/content/docs/en/platform/auth.md) —— 认证契约(含桌面本地访问模型说明)
- [`CLAUDE.md`](../../CLAUDE.md) · [`.claude/rules/new-feature.md`](../../.claude/rules/new-feature.md)
  —— 新功能的跨包落点
