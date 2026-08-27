# ◐ aibuddy

[English](README.md) · [简体中文](README.zh-CN.md)

> 可自托管的多 Agent 工作空间，用任务、团队对话、计划任务和结构化知识工作连接人与 AI。

| 项目     | 说明                                                             |
| -------- | ---------------------------------------------------------------- |
| 运行应用 | 3 个：Web（`:8000`）· API/worker（`:8001`）· Desktop（`:8002`）  |
| 工作区包 | 15 个：runtime、UI、tools、memory、knowledge、skills、sandbox 等 |
| 沙箱后端 | 3 个：Node · Daytona · E2B                                       |
| 存储     | PostgreSQL（server）· 加密 SQLite（desktop）                     |
| 语言     | English · 简体中文                                               |
| 运行环境 | Node.js 24 · pnpm 11.14                                          |

## 30 秒看懂：一个任务如何流转

```text
用户
  │
  ├─ Web ───── HTTP / WebSocket ──┐
  │                               ├─ Agent runtime ── tools / skills / MCP
  └─ Desktop ─ 本地 Hono + IPC ───┘         │
                                            ├─ memory / knowledge / compaction
                                            ├─ Node / Daytona / E2B sandbox
                                            └─ 流式结果 + deliverables
```

Web 和 Desktop 复用同一套 React 应用与 Agent
runtime。平台适配层不同：托管路径使用 Hono、PostgreSQL、Redis 和 worker；Desktop 通过 Electron 与加密 SQLite 在本地运行同一套产品能力。

## 为什么需要 aibuddy

多数 Agent 原型止步于 prompt 和工具循环。Aibuddy 把这个循环接入可实际使用的工作空间：长任务、团队对话、可配置专家、计划任务、知识库、Skills、MCP
servers、交付物、管理后台，以及 Web 和 Desktop 两个产品界面。

Monorepo 在避免重复实现的同时保持边界清晰：Agent 能力拆分为小型 runtime
packages；Web 和 Desktop 共享 UI 与 contracts；存储、传输和部署留在平台适配层。

## aibuddy 不做什么

- **不内置模型权重**：需要配置 AI Gateway key 或受支持的模型供应商凭据。
- **不保证完全无人值守**：Agent 可以在问题、确认或其他用户决策节点暂停。
- **不是浏览器自动化扩展**：本仓库目前只包含 Web、Server 和 Desktop 三个应用。
- **并非所有页面成熟度相同**：核心任务和平台流程与仍在开发中的产品区域同时存在。
- **不包含营销站和产品长文档**：这些内容位于相邻的 [`aibuddy-web`](../aibuddy-web) 仓库。

## 产品界面

| 界面                | 用途                                                   |
| ------------------- | ------------------------------------------------------ |
| Tasks 与交付物      | 运行 Agent 任务、查看流式工具活动并收集输出            |
| Teams 与 Experts    | 让用户和配置好的 Agent 成员在共享对话中协作            |
| Schedules           | 定义周期性 Agent 工作并查看执行记录                    |
| Agent Toolkit       | 配置模型、API keys、Skills、Knowledge 和 MCP servers   |
| Workbench 与 Career | 组织公司、人才、机会、职位和简历工作流                 |
| 管理后台            | 管理用户、权限、模型、套餐、任务、用量、评估和运行状态 |

## 架构

```text
apps/web ───────────────┐
                       ├─ @aibuddy/app ───── 共享 React UI、hooks、contracts、i18n
apps/desktop ───────────┘          │
        │                          │
        ├─ 本地 HTTP + SQLite      └─ HTTP client ── apps/server
        │                                             │
        └──────────────── @aibuddy/http ──────────────┤
                                                      │
                         @aibuddy/core ── 编排与领域服务
                              │
          ┌───────────────────┼─────────────────────────────────────┐
          │                   │                                     │
      ai · tool        memory · knowledge                    skill · sandbox
      compaction       workbench                             common · errors · logger

apps/web 额外组合 @aibuddy/web-admin；Desktop 不导入该包。
```

15 个工作区包比 3 个可运行应用更细，按职责分为：

- **基础层：** `common`、`errors`、`logger`。
- **Agent 能力层：** `ai`、`tool`、`sandbox`、`skill`、`knowledge`、`memory`、`compaction`、`workbench`。
- **组合层：** `core`、`http`、`app`、`web-admin`。

## 本地开发

前置条件：Node.js 24.x、pnpm 11.14.x；运行托管 server/worker 路径还需要 PostgreSQL 和 Redis。

```bash
pnpm install
```

本地开发 Server 时创建 `apps/server/.env`：

```env
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/aibuddy
REDIS_URL=redis://localhost:6379/0
BETTER_AUTH_SECRET=replace-with-at-least-32-random-characters
BASE_URL=http://localhost:8001

AI_GATEWAY_API_KEY=          # 或 ANTHROPIC_API_KEY / OPENAI_API_KEY
TAVILY_API_KEY=              # 可选的 Web 搜索
SANDBOX_TYPE=node            # node | daytona | e2b
```

初始化数据库并启动需要的界面：

```bash
pnpm --filter=@aibuddy/server db:setup

pnpm dev:app        # Web + API + worker
pnpm dev:web        # 只启动 Web，:8000
pnpm dev:server     # API + worker，:8001
pnpm dev:desktop    # Electron renderer，:8002
```

常用仓库检查：

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm format:check
```

## 部署

仓库包含 PostgreSQL、Redis，以及 Server 容器的 Docker Compose 配置。Server 容器通过 supervisord 同时运行 Hono
API 和 BullMQ worker。将 `.env.example` 复制为 `.env`，填写必要 secret 和模型凭据后，使用适合当前环境的 Compose 配置：

```bash
docker compose -f docker/docker-compose.yaml up -d
```

Web 前端通过 `pnpm --filter=web deploy:cf` 单独构建并部署到 Cloudflare
Pages。将仓库内部署文件用于生产前，请先阅读运维文档并完成环境验证。

## 延伸阅读

产品与架构长文档位于相邻的 [`aibuddy-web`](../aibuddy-web) 仓库：

- [Agent runtime](../aibuddy-web/src/content/docs/zh-cn/agent/)
- [Memory](../aibuddy-web/src/content/docs/zh-cn/memory/)
- [Multi-agent systems](../aibuddy-web/src/content/docs/zh-cn/multi-agent/)
- [Operations](../aibuddy-web/src/content/docs/zh-cn/operations/)
- [Platform](../aibuddy-web/src/content/docs/zh-cn/platform/)

各应用已有的补充说明位于 `apps/` 下对应的 README。

## License

开源许可证将在正式公开发布前确定。
