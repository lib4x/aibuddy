---
title: 快速开始
description: 配置开发环境，几分钟内在本地运行 Zapvol。
lang: zh-cn
order: 2
---

## 前置要求

| 要求       | 版本     | 说明                        |
| ---------- | -------- | --------------------------- |
| Node.js    | >= 20    | 推荐 LTS 版本               |
| pnpm       | >= 10.32 | 通过 `corepack enable` 安装 |
| PostgreSQL | >= 15    | Web 服务端必需              |

可选（用于特定功能）：

- **Redis** — Web 服务端可恢复 SSE 流所需
- **Daytona / E2B API 密钥** — 仅在使用云端沙箱时需要

---

## 安装

```bash
git clone https://github.com/zapvol/zapvol.git
cd zapvol
pnpm install
```

---

## 环境配置

在 `apps/server/` 下创建 `.env` 文件：

```bash
cp apps/server/.env.example apps/server/.env
```

最低要求的环境变量：

```env
# 数据库
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/zapvol

# 认证（生成随机字符串，至少 32 个字符）
BETTER_AUTH_SECRET=your-secret-key-at-least-32-chars
BASE_URL=http://localhost:8001

# AI — 至少需要一个提供商密钥
AI_GATEWAY_API_KEY=your-ai-gateway-key
# 或使用单独的提供商密钥：
# ANTHROPIC_API_KEY=sk-ant-...
# OPENAI_API_KEY=sk-...

# 沙箱（默认：本地 Node.js 沙箱）
SANDBOX_TYPE=node
NODE_SANDBOX_WORKSPACE=./workspace
```

<details>
<summary>完整环境变量参考</summary>

```env
# OAuth 提供商（可选 — 启用社交登录）
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GITHUB_CLIENT_ID=
GITHUB_CLIENT_SECRET=

# 网络搜索（可选 — 启用 tavily_search 工具）
TAVILY_API_KEY=

# 云端沙箱（可选 — 选择其一）
DAYTONA_API_URL=https://app.daytona.io/api
DAYTONA_API_KEY=
E2B_API_KEY=

# 文件存储（可选 — 启用上下文卸载）
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=

# Skills 目录（可选）
SKILLS_DIR=./skills
```

</details>

---

## 数据库设置

创建数据库并运行迁移：

```bash
# 创建 PostgreSQL 数据库
createdb zapvol

# 运行迁移并填充初始数据
pnpm --filter=@zapvol/server run db:reset
pnpm --filter=@zapvol/server run db:seed
```

`db:reset` 会删除并重建所有表。`db:seed` 会填充默认模型、Agent 和一个演示用户账号。

---

## 启动开发

### 一次性启动所有应用

```bash
pnpm dev
```

通过 Turborepo 启动所有四个应用：

| 应用      | 地址                  | 说明                          |
| --------- | --------------------- | ----------------------------- |
| Web       | http://localhost:8000 | React SPA 前端                |
| Server    | http://localhost:8001 | Hono API 服务器               |
| Desktop   | http://localhost:8002 | Electron 桌面应用（开发模式） |
| Marketing | http://localhost:8004 | 文档 & 营销站点               |

### 单独启动

```bash
pnpm dev:app          # Web + Server（最常用）
pnpm dev:web          # 仅 Web 前端
pnpm dev:server       # 仅 API 服务器
pnpm dev:desktop      # 仅 Electron 桌面端
pnpm dev:marketing    # 仅营销站点
```

### 生产构建

```bash
pnpm build            # 构建全部
pnpm build:web        # 仅 Web
pnpm build:server     # 仅 Server
pnpm build:desktop    # 仅 Desktop
```

---

## 验证运行

1. 在浏览器中打开 http://localhost:8000
2. 使用预设的演示账号注册或登录
3. 创建新任务并向 Agent 发送消息
4. Agent 应该能够回复，并（如已配置）使用工具

如果 Agent 无法使用工具，请检查 `.env` 中是否配置了 `SANDBOX_TYPE` 和 `NODE_SANDBOX_WORKSPACE`。

---

## 代码质量

```bash
pnpm lint             # 对所有包运行 ESLint
pnpm format           # 使用 Prettier 格式化
pnpm format:check     # 检查格式化（不修改文件）
```

---

## 下一步

- [架构概览](/docs/zh-cn/architecture/overview) — 理解 monorepo 结构、依赖图和平台抽象
- [Agent Engine](/docs/zh-cn/architecture/agent-engine) — AI 执行循环、工具注册表和上下文压缩的工作原理
- [Agent Skills](/docs/zh-cn/agent-skills/overview) — 了解渐进式技能加载系统
