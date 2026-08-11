# Aibuddy Desktop

> Electron 桌面版 —— AI agent 在**你本机**执行,数据不出这台电脑。**单用户 · 本地优先 · BYOK。**

|    静态加密    |   门禁 KDF   |       Sandbox       | Loopback | 发布标签  |       目标平台        |
| :------------: | :----------: | :-----------------: | :------: | :-------: | :-------------------: |
| SQLCipher 全库 | scrypt N=2¹⁵ | node（本机 FS+shell）| **:8003**| `desktop-v*` | Win · mac · Linux |

- **技术栈**:Electron 41 + electron-vite 5 + React 19 + Tailwind 4 + TypeScript strict
- **存储**:SQLite（better-sqlite3-multiple-ciphers）位于 `{userData}/aibuddy.db`,WAL,**全库加密**
- **定位**:把 server 的 agent 能力搬到本机执行;凭证与数据留在这台电脑,不经我们的服务器
- **共享**:UI / hooks / 契约全部复用 `@aibuddy/app`;业务逻辑复用 `@aibuddy/core`;仅存储层是 SQLite

根目录规范:[`CLAUDE.md`](../../CLAUDE.md) · 客户端分层:[`.claude/rules/client.md`](../../.claude/rules/client.md)

## 30 秒看懂:从启动到一次 task 经过了谁

```
用户双击启动
  ▼
main process
  → registerVaultHandlers()      ── 解锁前**唯一**存在的 IPC
  → createWindow()               ── 渲染层此刻只渲染 VaultGate 解锁屏
  ▼
用户输入 passcode
  → vault:unlock                 ── scrypt 派生 wrapKey → AES-256-GCM 解开 32B DB 密钥
  → initDatabase(key)            ── PRAGMA key 打开加密 SQLite（WAL）
  → registerAllHandlers(db)      ── task / chat / agent / mcp … 全部 IPC 就此注册
  → startLocalApiServer()        ── loopback :8003(与 server 同一 createApp,over SQLite)
  ▼
渲染层进入 App（所有 IPC + HTTP 通道已就绪）
  ▼
用户发 task
  → agent:run（IPC,流式）
  → runAgentLoop() 在主进程**内联**执行   ── 不进队列、不经我们的服务器
  → node sandbox:本机文件系统 + shell,每 task 独立 workspace,execute 默认 30s 超时
  → 模型调用用**你自己的** API key（Electron safeStorage 加密,BYOK 直连厂商）
  ← SSE-over-IPC 实时流回渲染层
```

- **为什么 DB/handlers 要等解锁**:DB 密钥在用户输 passcode 之前根本不存在,所以数据库、IPC、loopback API 全部**推迟到解锁后**同步装配,再让渲染层进入 App
- **为什么 agent 内联跑**:桌面单进程单用户,不需要 server 的 Redis 队列 + 分布式锁;一条消息进、一路流式出
- **为什么 IPC + HTTP 双层**:流式 / 实时(agent、task、window)走 IPC;纯 CRUD(project、kanban、schedule…)走 loopback HTTP,与 web 复用同一契约

## 为什么要有桌面版(而不是只有 Web / 远程)

诉求很直接:**任务在本地执行比在远程更安全。**

- **远程版**:数据、对话、API key 都会经过我们的服务器 —— 对敏感场景是硬伤
- **桌面版**:SQLite 全库加密留在本机;API key 进 OS keychain(safeStorage);agent 在本机跑、模型 BYOK 直连厂商;**信任边界是"这台机器 + 一个 passcode",不是我们的运维**

这不是 Web 版的裁剪,而是把信任边界从云端收回到本机。

## 本项目不做什么

- ❌ **不做多租户 / admin / teams / RBAC / credit 配额** —— 那些是 SaaS server 的职责;桌面是单用户,刻意不追平
- ❌ **不是无头服务器 / CI runner** —— 有人值守的桌面 app,不做无人值守批处理
- ❌ **不做跨设备同步** —— 数据留在本机是**特性**,不是缺陷;要多端就用 Web/server 版
- ❌ **passcode 无法找回** —— 忘记密码 = 数据不可解密。设计如此(见"安全模型")
- ❌ **不代管模型 / key** —— 纯 BYOK,catalog 初始为空,由用户自己添加
- ❌ **不做浏览器自动化本身** —— 那是 BUA 扩展([`apps/bua`](../bua/README.md));桌面只作为它的 bridge server 宿主

## 安全模型(本地优先 · 三层 + 边界)

1. **数据主权** —— DB、密钥、agent 执行全部本地,无 server 往返。模型调用用用户自己的 key,直连厂商。
2. **静态加密** —— 整个 SQLite 用 SQLCipher 加密。一把随机 32 字节 DB 密钥经 **scrypt(N=32768,r=8,p=1)** 派生的 wrapKey 用 **AES-256-GCM** 包裹,存于 `vault.json`(权限 0600)。GCM 认证标签即 passcode 校验:密码错则解包失败。
3. **凭证隔离** —— provider API key 用 Electron `safeStorage`(Windows DPAPI / macOS Keychain)加密后再入库。

**边界(诚实说明):**

- **passcode 是唯一门禁,且不可找回** —— 它只在内存里派生 wrapKey,从不落盘。丢了就解不开。
- **agent 的 shell 拥有完整机器权限** —— `execute` 工具能跑任意命令、读写任意文件(`sandbox:false`,原生模块与本机执行需要)。这既是"本地执行"的能力,也是风险面 —— 当前无逐命令确认门(见"路线图")。
- **加密保护的是"机器被翻 / 硬盘被拷"** —— 不保护"攻击者已拿到你解锁后的运行进程"。

## 架构(main process 是 composition root)

`src/main/index.ts` 装配:**vault gate → 加密 DB → repositories → services → IPC handlers + loopback API**。

```
security/          vault gate:db-key-vault(scrypt+AES-GCM)+ vault-handlers(IPC)
db/                加密 SQLite:init(PRAGMA key + 明文→加密一次性迁移)+ schemas
repositories/      @aibuddy/core 各接口的 SQLite 实现(task / chat / agent / kanban / …)
handlers/          IPC glue:ipcMain.handle → @aibuddy/core service(类比 server 的 routes)
infra/             safe-storage 加密 · 本地文件存储 · browser-bridge WS · interval 调度
local-api-server   loopback :8003,与 server 同一 createApp,over SQLite services
updater.ts         electron-updater:打包版启动时检查 GitHub Releases
```

渲染层(`src/renderer/`)复用 `@aibuddy/app` 的 `AppRoutes`,外面包一层 `VaultGate`;数据访问经 `ipc/*` 包装或 loopback HTTP。分层约定见 [`.claude/rules/client.md`](../../.claude/rules/client.md)。

## 安装 & 开发

```bash
pnpm install                          # postinstall 自动为 Electron 重建 better-sqlite3-multiple-ciphers
pnpm dev:desktop                      # electron-vite dev(渲染层 :8002),日常开发推荐
pnpm --filter @aibuddy/desktop build  # 编译 main/preload/renderer → out/
```

首次启动会要求**设置 passcode**(≥6 位);之后每次启动输入它解锁。已有的旧**明文** `aibuddy.db` 会在首次加密启动时**自动迁移**为加密库(旧文件留作 `.plaintext.bak`)。

## 打包 & 分发

```bash
pnpm --filter @aibuddy/desktop package:dir   # 快速冒烟:不出安装器,产物在 release/*-unpacked/
pnpm --filter @aibuddy/desktop package        # 出当前平台安装器
```

发布走 `desktop-v*` 标签触发 CI(三平台构建 + 发布 + auto-update manifest)。签名证书、GitHub secrets、验证清单等**完整流程见 [`RELEASE.md`](./RELEASE.md)**。

## 目录索引

```
apps/desktop/
  electron-builder.yml    # 打包配置(Win NSIS / mac dmg arm64+x64 / Linux AppImage)
  build/                  # icon.png(1024)+ entitlements.mac.plist
  resources/              # icon.ico + icon.svg(运行时窗口图标)
  src/
    main/                 # 主进程:security / db / repositories / handlers / infra / updater
    preload/index.ts      # contextBridge + IPC 通道白名单(含 vault:*)
    renderer/             # 复用 @aibuddy/app;VaultGate 解锁屏 + ipc/ 包装 + transport
```

## 故障排查

| 现象                                  | 原因                                   | 解决                                                      |
| ------------------------------------- | -------------------------------------- | --------------------------------------------------------- |
| 启动即崩,报 sqlite 原生模块加载失败    | `.node` 未按 Electron ABI 重建         | `pnpm --filter @aibuddy/desktop rebuild` 或重跑 postinstall |
| 输入 passcode 后一直失败              | 密码错误(GCM 校验不过)                 | 无法找回;确认大小写 / 输入法。数据在,只是解不开           |
| `打不开数据库 / file is not a database` | 旧明文库迁移未完成 / DB 密钥不匹配     | 检查 `vault.json` 与 `aibuddy.db` 是否同一套;看主进程日志 |
| 打包后启动白屏                        | pnpm 符号链接依赖未被 electron-builder 收集 | 见 [`RELEASE.md`](./RELEASE.md) 的 "pnpm packaging caveat" |
| task 能发但工具无 MCP                 | 桌面 MCP 运行时尚未接线(no-op provider) | 已知,见"路线图";用内置工具(FS/shell)                    |

## 路线图(本批之后)

- **Phase C** — 本地 MCP 直连(stdio,现为 no-op)、断连/崩溃恢复。桌面直连本机 MCP 是 server 给不了的差异化。
- **Phase D** — 本地 Knowledge base(本地 RAG,与"数据不外流"天然契合)。

## 延伸阅读

- [`RELEASE.md`](./RELEASE.md) —— 打包 / 签名 / 发布 / auto-update 完整 runbook
- [`platform/auth`](../../../aibuddy-web/src/content/docs/en/platform/auth.md) —— 认证契约(含桌面 passcode 保险库说明)
- [`CLAUDE.md`](../../CLAUDE.md) · [`.claude/rules/new-feature.md`](../../.claude/rules/new-feature.md) —— 新功能的跨包落点
