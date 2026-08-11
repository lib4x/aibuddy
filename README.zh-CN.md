# ◐ aibuddy

[English](README.md) · [简体中文](README.zh-CN.md)

> 开源、可自托管、开箱即用的 AI agent 工作台，内置 Web、桌面端和浏览器使用扩展。

aibuddy 是一套可以直接运行、部署和二次开发的完整 AI agent 产品实现。它内置 agent runtime、共享 React UI、
Hono API server、Electron 桌面端、Chrome MV3 浏览器使用扩展、沙箱执行、认证、套餐/额度、管理后台、i18n 和
Docker 部署。

它面向想要生产级起点的团队：不需要从零拼接 LLM SDK、工具执行器、浏览器自动化层、认证系统、UI shell 和部署流水线，
clone 后配置密钥即可开始使用和改造。

| 项目         | 说明                                                                 |
| ------------ | -------------------------------------------------------------------- |
| 使用界面     | 3 个：Web（`:8000`）· Desktop（Electron，`:8002`）· Chrome 扩展（BUA） |
| 共享包       | 4 个：`common` · `core` · `http` · `app`                              |
| 沙箱后端     | 3 个：Node · Daytona · E2B                                            |
| Agent 工具   | 20+：filesystem · shell · web/people/company search · browser 等       |
| 套餐层级     | Lite / Pro / Ultra                                                    |
| 存储         | PostgreSQL（server）· SQLite（desktop）                               |
| 语言         | English · 简体中文                                                    |

## 你会得到什么

| 层级       | 开箱即用能力                                                       |
| ---------- | ------------------------------------------------------------------ |
| 用户应用   | Web app、Electron desktop app、Chrome MV3 browser-use extension     |
| Agent 运行时 | 多步规划循环、tool calling、reflection、human gates、task completion |
| 工具       | Filesystem、沙箱 shell、web search、people/company search、browser、kanban |
| 扩展能力   | Skills、MCP servers、模型/provider 配置、tool registry              |
| 生产基础   | Auth、admin console、billing tiers、i18n、worker process、Docker image |
| 平台适配   | Server 走 HTTP，desktop 走 IPC；server 用 PostgreSQL，desktop 用 SQLite |
| 执行隔离   | Node、Daytona、E2B 三种 sandbox backend                             |

## 快速开始

**前置条件：** Node.js 24.x · pnpm 11.14.x · PostgreSQL（server 需要）。

```bash
pnpm install
```

本地开发服务端时创建 `apps/server/.env`；Docker Compose 部署时在仓库根目录执行 `cp .env.example .env`。
根目录 `.env.example` 是 Docker Compose 模板；本地开发的 `DATABASE_URL` 需要放在 `apps/server/.env`。

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aibuddy
BETTER_AUTH_SECRET=your-secret-min-32-chars
BASE_URL=http://localhost:8001

AI_GATEWAY_API_KEY=          # 统一 gateway key；也可使用 ANTHROPIC_API_KEY / OPENAI_API_KEY
TAVILY_API_KEY=              # web search，可选

SANDBOX_TYPE=node            # node | daytona | e2b
# DAYTONA_API_URL=           # 仅 SANDBOX_TYPE=daytona 时需要
# DAYTONA_API_KEY=
# E2B_API_KEY=               # 仅 SANDBOX_TYPE=e2b 时需要
```

```bash
pnpm dev:app        # web + server
pnpm dev:web        # 只启动 web，:8000
pnpm dev:server     # 只启动 server，:8001
pnpm dev:desktop    # desktop，:8002
pnpm dev:ext        # Chrome extension（WXT dev + HMR）
```

使用 `pnpm --filter=@aibuddy/server run db:reset` 重建本地数据库，使用
`pnpm --filter=@aibuddy/server run db:seed` 写入示例数据。

## 30 秒：一个任务如何流转

![aibuddy 任务流转图](docs/images/aibuddy-task-journey-zh.svg)

整个 agent 循环位于 `@aibuddy/core`；UI 和 transport 层保持轻量。单个步骤可以进入**沙箱**执行 agent 写出的
shell/code，也可以进入 **BUA 扩展**，通过 Chrome DevTools Protocol 在员工已经登录的真实浏览器里点击和输入。

## 为什么是 aibuddy

- **完整产品，不是零散组件。** Runtime、UI、transport、storage adapters、auth、admin、browser-use extension、
  worker 和 deployment path 都在一个仓库里。
- **一个代码库，三种界面。** Agent 引擎、组件库、hooks 和 API contracts 都放在共享包中。平台差异集中在数据库
  和传输层，同一个功能可以复用到 Web、桌面端，以及需要浏览器能力的扩展。
- **能触达服务器碰不到的网站。** Gmail、内部系统、公司 SaaS 信任的是员工已登录的浏览器，不是无头机器人。BUA
  复用这个会话并通过 CDP 操作页面，不需要重新登录，也不会绕登录墙做脆弱抓取。
- **Agent 代码在沙箱中运行。** Shell 命令和生成代码在隔离的 Node / Daytona / E2B 沙箱里执行，不直接运行在宿主进程。

## aibuddy 不做什么

- **不是无人值守的自动化机器人**：遇到真正需要用户判断的节点，agent 会通过 `ask_user_question` / `confirm` 暂停询问。
- **BUA 不采集凭据**：它复用现有浏览器会话，不保存密码或 2FA；Chrome 的调试提示条会刻意保留可见。
- **不是无头爬虫或 Playwright 替代品**：BUA 面向一个真实、已登录、UX 优先的浏览器环境，而不是批量无头实例。
- **不内置模型权重**：需要自带统一 AI gateway key，或配置各 provider 的 API key。
- **营销站和产品文档不在本仓库**：它们位于旁边独立部署的 [`aibuddy-web`](../aibuddy-web) 仓库。本仓库的 `docs/`
  只放工程记录、ADR 和部署辅助资料。

## 架构

### Monorepo 与依赖规则

```text
@aibuddy/common ───────────── 纯类型 + Zod schemas · 所有包都可依赖
      │
      ├─ @aibuddy/core ──── services · repositories · agent engine · sandbox   （server + desktop）
      │        │
      │        └─ @aibuddy/http ── Hono app · h() · auth + error middleware        （server + desktop）
      │
      ├─ @aibuddy/app ──────── UI · hooks · contracts · i18n                       （web + desktop）
      │
      └─ apps/bua ──────────── Chrome MV3 extension · 只能依赖 common

apps:  web（React · :8000）  server（Hono · :8001）  desktop（Electron · :8002）  bua（WXT extension）
```

- `@aibuddy/core` 和 `@aibuddy/http` 只允许 server + desktop 使用，web/app 不能导入。
- `@aibuddy/app` 只允许 web + desktop 使用，server 不能导入。
- `apps/bua` 运行在 MV3 沙箱中，没有 Node APIs，只能依赖 `@aibuddy/common`。

### 平台抽象

同一套业务逻辑在 Web server 和 Desktop 中复用，差异只保留在存储和传输层：

| 关注点    | Web（Server）        | Desktop（Electron）    |
| --------- | -------------------- | ---------------------- |
| 数据库    | PostgreSQL + Drizzle | SQLite + better-sqlite3 |
| 传输      | HTTP（Hono routes）  | IPC（Electron handlers） |
| 认证      | better-auth + JWT    | Local stub             |
| 文件存储  | Cloudflare R2        | Local filesystem       |
| 加密      | Production encryption | Electron SafeStorage   |

### Agent 引擎

长任务通过自动 context compaction 控制 token 预算：已完成 round 会被摘要，大型工具输出会被截断，压缩数据可以写入外部
存储（R2）供后续检索。更多细节见 Further reading 中的 agent 文档。

## Agent 工具

模型每一步调用一个工具。能力按类别划分：

| 类别         | 工具                                                                        |
| ------------ | --------------------------------------------------------------------------- |
| 文件与 shell | `filesystem`（ls/read/write/edit/glob/grep）· `shell`（沙箱执行）            |
| Web 与调研   | `tavily_search` · `exa_people_search` · `exa_company_search`                 |
| 浏览器（BUA） | `browser`：通过 CDP 驱动用户已登录的 Chrome，以 subagent 方式运行             |
| 编排         | `task`（subtasks）· `plan` · `reflect` · `write_todos` · `gate` / `confirm`   |
| 工作界面     | `kanban` · `memory` · `team`                                                 |
| 知识         | `view_skill` · `knowledge`                                                    |
| 人在回路     | `ask_user_question`                                                          |
| 生命周期     | `complete`                                                                    |

Skills（按需加载的 [agentskills.io](https://agentskills.io) 知识包）和 MCP servers（stdio / SSE / HTTP）可以在运行时扩展工具集。

## 扩展点

aibuddy 可以直接作为产品使用，也可以改造成团队自己的 agent 产品。常见扩展点包括：

- 通过 AI gateway 或各 provider API key 接入模型。
- 通过 backend tool registry 添加 agent 工具。
- 通过 Skills 和 MCP servers 增加知识与工作流。
- 通过 Node、Daytona、E2B adapter 切换沙箱执行环境。
- 通过 repository interfaces 替换存储实现，当前已有 PostgreSQL 和 SQLite。
- 通过 `@aibuddy/app` 改造 UI、pages、hooks 和 service contracts。
- 通过 BUA extension 和 browser bridge protocol 调整浏览器自动化策略。

## 部署

单个 multi-stage `Dockerfile` 会构建一个镜像，并在 supervisord 下同时运行 Hono API 和 BullMQ worker。容器入口会在
进程启动前自动执行 Drizzle migrations。

```bash
# 在 VPS 上运行（拉取 ghcr.io 上的预构建镜像）
cp .env.example .env    # 设置 BETTER_AUTH_SECRET 和至少一个 AI key
docker compose -f docker/docker-compose.yaml up -d      # → http://localhost:8001

# 发布：push v* tag 会触发 GitHub Actions build → ghcr.io → 可选 SSH deploy
git tag v1.0.0 && git push origin v1.0.0
```

Web 前端部署到 Cloudflare Pages：`pnpm --filter=web deploy:cf`。完整 CI/CD、首次 VPS 配置和 GitHub secrets 见
ops 文档。

## 延伸阅读

产品和架构长文档在旁边的 [`aibuddy-web`](../aibuddy-web) 仓库，路径为 `src/content/docs/{en,zh-cn}/`：

- **Agent**：engine、tools、compaction、subagents、prompts → `agent/`
- **BUA**：Browser Use Agent lifecycle、protocol、security model → `bua/`
- **Auth**：better-auth、sessions、JWT → `platform/auth.md`
- **Operations**：deployment、AWS EC2 self-host、runtime health → `operations/`

各应用或包的细节在已有的 `apps/*/README.md` 和 `packages/*/README.md` 中。

## License

开源许可证将在正式公开发布前确定。
