# Aibuddy 上线部署手册

目标架构：`www.aibuddy.day` 是独立主站，Cloudflare Pages 托管 `app.aibuddy.day` Agent SPA，Railway 运行
`api.aibuddy.day` API 与 BullMQ worker，Railway PostgreSQL/Redis 提供数据与队列，Cloudflare R2 通过 `assets.aibuddy.day`
保存上传文件和技能对象。

```text
浏览器
  ├─ https://www.aibuddy.day     → 主站（不在本手册部署范围）
  ├─ https://app.aibuddy.day     → Cloudflare Pages（Agent SPA）
  └─ https://api.aibuddy.day     → Railway :8001（API + WebSocket）
                                          ├─ PostgreSQL
                                          ├─ Redis / BullMQ worker
                                          └─ Cloudflare R2 → https://assets.aibuddy.day
```

本手册使用已确定的正式域名，不再保留 `example.com` 占位符。

> 当前状态：本文包含尚未合入代码的发布前改造。完成第 0 节的全部门禁之前，不要初始化生产数据库。

## 上线执行 Checklist（按顺序执行）

这份清单是上线过程的唯一顺序入口；后续章节用于解释每一步。每完成一项，记录实际值或证据链接。出现“停止”条件时，不要继续后面的步骤。

### A. 冻结发布输入

- [ ] A1. 确定 production branch 和 commit SHA：`________________`
- [x] A2. 域名已确定：主站 `www.aibuddy.day`、Agent Web `app.aibuddy.day`、API `api.aibuddy.day`、Assets
      `assets.aibuddy.day`
- [ ] A3. 确定本次是否开放外部注册：`是 / 否`
- [ ] A4. 确定沙箱：`E2B / Daytona / 仅受控演示使用 Node`
- [ ] A5. 保存当前数据库与部署回滚负责人：`________________`

通过标准：域名、发布 commit、沙箱和回滚责任人没有占位值。若准备对不可信用户使用 Node sandbox，停止上线。

### B. 修复当前代码阻断项

- [ ] B1. 修复 migration 编号与 `_journal.json`，所有发布 SQL 均被 Drizzle 识别。
- [ ] B2. 新建空 PostgreSQL，执行完整 migration 成功。
- [ ] B3. 对同一数据库再次执行 migration，结果幂等。
- [ ] B4. 拆出 `db:bootstrap:prod`，不创建固定密码、测试账号、邀请码或 demo 数据。
- [ ] B5. 实现 `WEB_ORIGINS`，同时用于 better-auth trusted origins 与 Hono CORS。
- [ ] B6. 实现 `AIBUDDY_API_URL`，覆盖普通 API、admin API、auth 和 SSE。
- [ ] B7. WebSocket URL 从 `AIBUDDY_API_URL` 推导；即使当前默认关闭也要完成。
- [ ] B8. server 改为监听 `Number(process.env.PORT ?? 8001)`，或明确验证固定 8001 配置。
- [ ] B9. Dockerfile 复制 server 的全部 workspace 依赖，并按拓扑构建。
- [ ] B10. 决定 production skills 来源；R2 中有系统 skills，或镜像复制 skills 且 `SKILLS_DIR` 指向正确目录。
- [ ] B11. 将 Railway 配置移至根目录，或确认服务显式读取 `/docker/railway.json`。

当前仓库审阅结果：B1、B4–B11 尚不能勾选。B2/B3 必须在 B1 完成后验证。

停止条件：任何一项未完成，不能创建正式 Railway 数据库或执行 production bootstrap。

### C. 本地发布候选验证

- [ ] C1. `pnpm install --frozen-lockfile` 成功。
- [ ] C2. `pnpm typecheck` 成功。
- [ ] C3. `pnpm lint` 成功，或所有例外均有审阅记录。
- [ ] C4. `pnpm build:server` 成功。
- [ ] C5. `pnpm build:web` 成功。
- [ ] C6. `docker build -f docker/Dockerfile -t aibuddy-server:<SHA> .` 成功。
- [ ] C7. 本地启动镜像，`/health` 返回 2xx。
- [ ] C8. 在空库完成 migration + production bootstrap + API smoke test。
- [ ] C9. `git status --short` 中没有遗漏的发布文件或意外敏感文件。
- [ ] C10. 将通过验证的 commit push 到 production branch。

证据：CI URL `________________`；镜像/构建日志 `________________`。

停止条件：不要用“Railway 上试试看”代替本地 Docker 与空库验证。

### D. 创建 Cloudflare R2

- [ ] D1. 创建 production bucket：`________________`
- [ ] D2. 创建限定该 bucket 的 Object Read & Write token。
- [ ] D3. 根据数据敏感性选择：`公开自定义域 / 私有对象 + 鉴权或签名 URL`。
- [ ] D4. 若公开，绑定 `assets.aibuddy.day` 并成功访问测试对象。
- [ ] D5. 记录 `R2_ACCOUNT_ID`、key、secret、bucket、public URL 到密码管理器。
- [ ] D6. 删除测试对象，确认生产 bucket 没有误传敏感文件。

通过标准：已经实际完成上传、读取、删除测试；不是只创建了 bucket。

### E. 创建 Railway 基础设施

- [ ] E1. 创建 Railway project：`________________`
- [ ] E2. 创建 PostgreSQL 服务，启用适合当前计划的备份策略。
- [ ] E3. 创建 Redis 服务。
- [ ] E4. 创建 server 服务并连接正确仓库、branch 和 commit。
- [ ] E5. Root Directory 保持仓库根；确认 Dockerfile path 为 `docker/Dockerfile`。
- [ ] E6. 部署详情显示 builder=DOCKERFILE、healthcheck=`/health`。
- [ ] E7. 设置 Target Port=8001、`PORT=8001`、healthcheck timeout=120–300 秒。
- [ ] E8. 按第 2.3 节配置全部后端变量；Railway 引用变量均解析成功。
- [ ] E9. 检查变量中没有 `<占位符>`、非正式域名、开发 secret 或 localhost。

停止条件：若部署详情没有使用预期 Dockerfile，不要通过自定义 start command 临时绕过。

### F. 首次 Railway 部署

- [ ] F1. 触发部署，保存 deployment URL：`________________`
- [ ] F2. 日志显示完整 migration 成功。
- [ ] F3. supervisord 中 server 与 worker 均为 RUNNING。
- [ ] F4. Railway 域名 `/health` 返回 2xx。
- [ ] F5. 执行一次 `db:bootstrap:prod`。
- [ ] F6. 再执行一次，确认幂等且没有重复数据。
- [ ] F7. 验证模型、tier、角色、权限存在，且没有测试账号/demo 数据。
- [ ] F8. 入队一个测试任务，确认 worker 消费成功。
- [ ] F9. 上传、读取、删除一个测试文件，确认对象实际位于 R2。

停止条件：migration、worker 或 R2 任一失败，不配置生产域名，不部署 Web。

### G. 配置 API 与 Assets 域名

- [ ] G1. Railway 添加 API Custom Domain，Target Port=8001。
- [ ] G2. Cloudflare 添加 Railway 提供的 CNAME。
- [ ] G3. Cloudflare 添加 Railway 提供的 TXT 验证记录。
- [ ] G4. 初次上线将 API 设为 DNS only。
- [ ] G5. Railway 显示 domain verified/certificate ready。
- [ ] G6. `https://api.aibuddy.day/health` 返回 2xx。
- [ ] G7. 若使用公开 R2，`assets.aibuddy.day` 域名和证书均正常。

证据：API health URL `________________`；Railway domain 状态截图/链接 `________________`。

### H. 构建并部署 Cloudflare Pages

- [ ] H1. 构建环境变量使用真实 Web/API 域名，`AIBUDDY_ASSETS_URL` 按第 3 节决定。
- [ ] H2. `apps/web/dist/_redirects` 存在。
- [ ] H3. 创建或确认 Pages 项目 `aibuddy-app`（勿与营销站的 `aibuddy-web` 项目混用，否则会互相覆盖）。
- [ ] H4. 执行 `pnpm --filter=web deploy:cf` 成功。
- [ ] H5. Pages preview URL 打开正常，刷新深层路由不返回 404。
- [ ] H6. 添加 Web Custom Domain。
- [ ] H7. `app.aibuddy.day` 证书 Active，首页和深层路由均可打开。

Pages deployment URL：`________________`。

### I. 端到端验收

- [ ] I1. 浏览器 Network 确认普通 API、admin API、auth、SSE 全部请求 API 域名。
- [ ] I2. CORS 预检返回精确 Web origin、credentials 和 `set-auth-jwt` 暴露头。
- [ ] I3. 注册策略符合 A3；未开放注册时无法绕过 UI 直接注册。
- [ ] I4. 登录 → 刷新 → 退出 → 再登录全部正常。
- [ ] I5. 创建任务并获得完整 SSE 流式回答。
- [ ] I6. 做一次超过 125 秒的长任务，连接不中断或可正确恢复。
- [ ] I7. 若启用 WebSocket，连接目标为 API 域且断线可重连。
- [ ] I8. 管理后台可访问，权限隔离正确。
- [ ] I9. 上传文件后可读取，重启 Railway 后仍存在。
- [ ] I10. Railway 日志没有 R2 partial config、migration、CORS、auth 或 worker 错误。
- [ ] I11. 数据库和 R2 中没有默认账号、公开密码或不应公开的用户数据。

### J. 上线收尾与回滚准备

- [ ] J1. 配置外部 HTTP/SSE 监控。
- [ ] J2. 配置 worker heartbeat、BullMQ backlog/failed jobs 告警。
- [ ] J3. 配置 Railway OOM/重启与 PostgreSQL/Redis 容量告警。
- [ ] J4. 执行一次 PostgreSQL 备份，并记录恢复步骤。
- [ ] J5. 记录上一稳定 Railway deployment 与 Pages deployment。
- [ ] J6. 明确回滚触发条件、负责人和操作步骤。
- [ ] J7. 保存最终 commit SHA、部署 URL、域名、验收时间。

最终记录：

```text
Commit SHA:
Railway deployment:
Pages deployment:
Main URL: https://www.aibuddy.day
Agent Web URL: https://app.aibuddy.day
API URL: https://api.aibuddy.day
Assets URL: https://assets.aibuddy.day
上线时间:
验收人:
回滚负责人:
```

全部 A–J 完成后，才将本次发布标记为“上线完成”。

## 0. 发布门禁说明

详细说明对应 Checklist
B/C 中的代码门禁：跨域和传输基址、Docker 构建、空库 migration、生产 bootstrap、Railway 配置、端口与 R2 持久化都必须通过。此处不重复设置勾选项，以免两份状态不一致。

### 0.1 先修复 migration 链

这是当前发布的首要阻断项。`apps/server/drizzle/` 中存在大量 SQL 文件，但 `apps/server/drizzle/meta/_journal.json`
当前只登记到 `0002_model_cache_pricing`，目录中还存在重复 migration 编号。Drizzle
migrator 依据 journal 读取迁移；SQL 文件存在不等于会被执行。

发布前必须：

1. 盘点所有 migration，消除重复编号。
2. 重新生成或修复 `_journal.json`，不得靠猜测手工追加顺序。
3. 在全新 PostgreSQL 执行生产入口使用的 `db-migrate.mjs`。
4. 对照当前 schema 检查所有表、字段、约束与索引。
5. 再执行一次 migration，确认没有重复执行或报错。

推荐把空库验证加入 CI。不能用执行过 `db:push` 的开发库替代。

### 0.2 后端允许生产 Web origin

`apps/server/src/auth.ts` 和 `apps/server/src/index.ts` 当前仍把来源写死为 localhost。两处应使用同一解析逻辑：

```ts
const webOrigins = (process.env.WEB_ORIGINS ?? "http://localhost:8000,http://localhost:8002")
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
```

- better-auth：`trustedOrigins: webOrigins`
- Hono CORS：`origin: webOrigins`
- 保留 `credentials: true`
- 保留 `exposeHeaders: ["set-auth-jwt"]`

生产值必须是精确 origin，不带路径和末尾斜杠：

```dotenv
WEB_ORIGINS=https://app.aibuddy.day
```

### 0.3 Web API、auth、SSE 与 WebSocket 基址

在 `packages/app/src/env.d.ts` 增加：

```ts
readonly AIBUDDY_API_URL?: string;
```

在 `apps/web/src/main.tsx` 中把基址传给普通与管理 API client：

```ts
const API_URL = import.meta.env.AIBUDDY_API_URL ?? "";
const api = createApiClient(API_URL);
const adminApi = createAdminApiClient(API_URL);
```

以下链路也必须使用同一生产基址：

- `apps/web/src/transport/agent-transport.ts`：`${API_URL}/api/agent`
- `apps/web/src/client/auth-client.ts`：better-auth `baseURL`
- `packages/app/src/hooks/use-websocket.ts`：从 API URL 推导 `wss://api.aibuddy.day/ws`

不能只修改普通 API client。否则登录、流式响应或 WebSocket 中至少一条链路仍会请求 Pages 域名。本地不设置
`AIBUDDY_API_URL` 时继续使用相对路径和 Vite proxy。

### 0.4 修复生产 Dockerfile

当前 `docker/Dockerfile` 只复制 `common/core/http`，但 server 已依赖更多 workspace 包。构建阶段至少应包含：

```text
common logger errors ai sandbox tool compaction memory skill
knowledge workbench core http server
```

安装与构建使用 pnpm 依赖拓扑：

```dockerfile
RUN pnpm install --frozen-lockfile --filter=@aibuddy/server...
RUN pnpm --filter=@aibuddy/server... build
```

`tsup` 当前把依赖内联到 `.mjs`，production stage 可以不复制
`node_modules`。未来若引入运行时动态加载的插件/driver，必须重新评估。

从干净 checkout 验证：

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build:server
pnpm build:web
docker build -f docker/Dockerfile -t aibuddy-server .
```

### 0.5 拆分生产 bootstrap 与开发 seed

不要在生产运行当前 `db:seed`。它会创建公开固定密码账号、邀请码和演示数据。

- `db:bootstrap:prod`：只创建模型目录、tier、角色、权限、内置 agent/MCP 等必需数据；事务化并可安全重复。
- `db:seed:dev`：测试账号、邀请码、候选人、职位、公司等演示数据，仅用于本地或演示环境。

首个管理员通过一次性初始化参数或独立命令创建，并强制使用随机密码；不要先创建 `admin@aibuddy.day / admin@123`
再上线改密。

## 1. 账号与密钥

| 项目                           | 用途                   |
| ------------------------------ | ---------------------- |
| Cloudflare zone 与自有域名     | Pages、R2、DNS         |
| Railway 项目                   | API、PostgreSQL、Redis |
| Vercel AI Gateway key          | 模型调用               |
| R2 bucket 与限定 bucket 的凭据 | 文件与技能存储         |
| `BETTER_AUTH_SECRET`           | session/JWT 签名       |

生成 auth secret：

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

不要把密钥写进前端环境文件或提交到 Git。

## 2. Railway 后端

### 2.1 创建服务

1. Railway 创建项目，从 GitHub 仓库创建 server 服务。
2. 同一项目添加 PostgreSQL 和 Redis。
3. server Root Directory 保持仓库根目录，否则 Docker context 无法访问 workspace 包。

### 2.2 让 Railway 读取正确配置

`docker/railway.json` 不会因为位于 `docker/` 就自动被发现。选择一种方式：

1. 推荐：将配置移到仓库根目录 `railway.json`；或
2. 在 Railway 服务设置中将 Config File Path 设为 `/docker/railway.json`。

然后在部署详情确认：

- builder：Dockerfile
- Dockerfile path：`docker/Dockerfile`
- healthcheck path：`/health`

也可设置：

```dotenv
RAILWAY_DOCKERFILE_PATH=docker/Dockerfile
```

Railway 旧 Config as Code 已进入弃用周期；新项目应评估 Infrastructure as Code，避免在 2026-12-01 前再次迁移。

### 2.3 后端环境变量

```dotenv
NODE_ENV=production
PORT=8001
DATABASE_URL=${{Postgres.DATABASE_URL}}
REDIS_URL=${{Redis.REDIS_URL}}
JOB_QUEUE_MODE=bullmq

BETTER_AUTH_SECRET=<随机 32+ 字符 secret>
BASE_URL=https://api.aibuddy.day
WEB_ORIGINS=https://app.aibuddy.day

AI_GATEWAY_API_KEY=<Vercel AI Gateway key>
SANDBOX_TYPE=<e2b 或 daytona；仅封闭演示可用 node>

R2_ACCOUNT_ID=<account id>
R2_ACCESS_KEY_ID=<access key>
R2_SECRET_ACCESS_KEY=<secret key>
R2_BUCKET_NAME=<bucket>
R2_PUBLIC_URL=https://assets.aibuddy.day

LOG_LEVEL=info
DB_POOL_MAX=10
```

注意：

- 引用变量中的 `Postgres`、`Redis` 必须匹配 Railway 实际服务名。
- server 与 worker 各建连接池；`DB_POOL_MAX=10` 可能接近总计 20 个连接。
- R2 只配置一部分时当前代码会禁用 R2；生产验收必须把该警告视为失败。
- 容器本地上传目录不能作为生产持久化方案。
- 若启用 MCP OAuth，另设 `OAUTH_REDIRECT_BASE_URL=https://app.aibuddy.day`。

### 2.4 端口、健康检查与域名

- 当前 server 监听 8001，设置 `PORT=8001`。
- Public Networking Target Port 设为 8001。
- `/health` 只证明 HTTP 进程存活，不证明 PostgreSQL、Redis、worker 或 R2 可用。
- 首次 migration 可能超过 30 秒，healthcheck timeout 设为 120–300 秒。

先验证 Railway 域名：

```text
https://<service>.up.railway.app/health
```

预期为 2xx 和 `{ "success": true, "data": { "ok": true } }`。随后添加 `api.aibuddy.day` Custom
Domain。Railway 提供的 CNAME 与 TXT 验证记录都必须添加。

### 2.5 Migration 与生产 bootstrap

容器入口会先运行 `db-migrate.mjs`。只有第 0.1 节的空库验证通过后，才能依赖这一流程。

运行拆分后的生产初始化：

```powershell
$env:DATABASE_URL="<DATABASE_PUBLIC_URL>"
pnpm --filter=@aibuddy/server db:bootstrap:prod
Remove-Item Env:DATABASE_URL
```

不要对生产库运行 development/demo seed。

## 3. Cloudflare R2

1. 创建 production bucket，例如 `aibuddy-prod`。
2. 创建限定到该 bucket 的 Object Read & Write token。
3. 配置 account ID、access key、secret 和 bucket name。
4. 正式环境为 bucket 绑定 `assets.aibuddy.day`。
5. 如果文件含私密数据，应改成 API 鉴权读取或短期签名 URL，不能使用公开 bucket URL。

`R2_PUBLIC_URL` 是后端返回上传对象 URL 的基址。不要默认把 Web 的 `AIBUDDY_ASSETS_URL`
指向该 bucket；它用于前端静态资产 CDN。除非已同步静态资源，否则留空：

```dotenv
AIBUDDY_ASSETS_URL=
```

## 4. Cloudflare Pages

### 4.1 构建变量

Vite 构建变量会被公开内联到 JS：

```dotenv
AIBUDDY_API_URL=https://api.aibuddy.day
AIBUDDY_APP_URL=https://app.aibuddy.day
AIBUDDY_ASSETS_URL=
```

推荐由 CI 注入，并提交不含密钥的 `.env.production.example`。使用本地 `.env.production` 时确认不会误提交。

### 4.2 创建与部署

仓库已包含 Wrangler，无需全局安装：

```bash
pnpm exec wrangler login
pnpm exec wrangler pages project create aibuddy-app --production-branch=main
pnpm --filter=web deploy:cf
```

Agent SPA 使用独立的 Pages 项目 `aibuddy-app`，与营销站的 `aibuddy-web`
项目区分开——两者若共用同一项目名会互相覆盖产物。发布前确认 `apps/web/dist/_redirects` 存在并支持 SPA
fallback。然后在 Cloudflare Workers & Pages → `aibuddy-app` 项目 → Custom domains 添加
`app.aibuddy.day`。不要将该 Pages 项目绑定到 `www.aibuddy.day`；主站与 Agent 应用独立部署。

## 5. DNS

| 名称                 | 类型             | 目标                | 代理状态    | 说明                   |
| -------------------- | ---------------- | ------------------- | ----------- | ---------------------- |
| `app.aibuddy.day`    | CNAME            | Pages 提供的目标    | Proxied     | 通常由 Pages 自动创建  |
| `api.aibuddy.day`    | CNAME            | Railway 提供的目标  | 先 DNS only | 先减少长连接变量       |
| Railway 验证名       | TXT              | Railway 提供的值    | 不适用      | 缺失时域名可能返回 404 |
| `assets.aibuddy.day` | R2 Custom Domain | Cloudflare 自动配置 | Proxied     | 仅公开对象方案需要     |

Cloudflare 当前默认 Proxy Read
Timeout 是 125 秒，不是“请求总时长超过 100 秒就必断”。SSE 风险主要是首次响应或两次输出之间长期无数据。初次上线可让 `api`
使用 DNS only；若之后需要 Cloudflare WAF/DDoS 代理，应先确保 SSE heartbeat 小于超时并完成长流压测，再切为 Proxied。

## 6. 上线验收说明

实际勾选以 Checklist
I/J 为准。验收必须同时覆盖浏览器请求目标、CORS/auth、长 SSE、可选 WebSocket、worker 消费、Redis 失败行为、R2 持久性、生产基础数据、持续监控和回滚准备；`/health`
成功本身不代表上线完成。

## 7. 生产边界

### 沙箱

`SANDBOX_TYPE=node`
会让 agent 在 API 容器中执行命令，缺少隔离并共享凭据、网络和内存，只适用于受控演示。面向不可信用户前切换到 E2B 或 Daytona。

### 单容器 server + worker

当前 supervisord 同时运行 server 与 worker，heap 上限合计 2560
MB，此外还需要原生内存、buffer 与沙箱子进程空间。Railway 内存必须高于 heap 上限总和并保留余量。更稳妥的生产形态是拆成两个 Railway
service，共用 PostgreSQL、Redis 和同一镜像。

### 健康与监控

Railway healthcheck 主要用于部署切换，不是持续监控，且 `/health` 不覆盖 worker。至少增加 HTTP/SSE 可用性、BullMQ
backlog/failed jobs、PostgreSQL/Redis 容量、worker heartbeat 和 OOM/exit 137 告警。

### OAuth、邮件与数据保护

- OAuth callback 必须登记 API callback URL；登录后的 callback 应显式指向 app 域。
- MCP OAuth 需要 `OAUTH_REDIRECT_BASE_URL`。
- password reset 当前只记录 URL；接入邮件服务前不要宣称支持忘记密码。
- Railway PostgreSQL 备份与恢复演练需单独配置。
- migration 前应有可恢复备份。
- auth secret 轮换会影响现有 session，需要轮换与回滚方案。

## 8. 常见故障

| 现象                       | 优先检查                                                    |
| -------------------------- | ----------------------------------------------------------- |
| Railway 没用 Dockerfile    | Config File Path、`RAILWAY_DOCKERFILE_PATH`、Root Directory |
| Docker 找不到 `@aibuddy/*` | 是否复制完整 workspace manifests/source                     |
| healthcheck 失败           | `PORT=8001`、Target Port、migration 时间、timeout           |
| 表或字段不存在             | migration journal 是否漏项；不要直接补表掩盖问题            |
| 自定义域返回 404           | Railway TXT 验证是否通过                                    |
| API 请求打到 app 域        | `AIBUDDY_API_URL` 未注入或未重新构建                        |
| 登录后 401                 | auth baseURL、CORS、trusted origins、`set-auth-jwt` 暴露头  |
| SSE 中断                   | heartbeat、Railway 日志、Cloudflare 代理状态                |
| WebSocket 请求 app 域      | `getWsUrl()` 未从 API URL 推导                              |
| 静态图片 404               | `AIBUDDY_ASSETS_URL` 指向未同步的 R2 bucket                 |
| 上传重启后消失             | R2 未启用，退回了容器本地目录                               |
| worker 不消费              | `REDIS_URL`、queue mode、worker 进程、队列 backlog          |
| 模型/tier 为空             | production bootstrap 未执行；不要用 demo seed 临时修复      |

## 9. 日常发布

后端发布顺序：migration 空库与升级测试 → Docker 构建 → push production branch → 观察 migration/server/worker 日志 →
smoke test。

前端：

```bash
pnpm --filter=web deploy:cf
```

Vite 环境变量是构建时固化的；域名变更后必须重新构建。生产基础数据变化时运行幂等的
`db:bootstrap:prod`，不要重复运行 development seed。

## 10. 官方参考

- [Railway：Deploying a Monorepo](https://docs.railway.com/deployments/monorepo)
- [Railway：Dockerfiles](https://docs.railway.com/builds/dockerfiles)
- [Railway：Healthchecks](https://docs.railway.com/deployments/healthchecks)
- [Railway：Custom Domains](https://docs.railway.com/networking/domains/working-with-domains)
- [Railway：Config as Code](https://docs.railway.com/config-as-code/reference)
- [Cloudflare：Pages Custom Domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)
- [Cloudflare：Wrangler Pages Configuration](https://developers.cloudflare.com/pages/functions/wrangler-configuration/)
- [Cloudflare：Error 524 / Proxy Read Timeout](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/cloudflare-5xx-errors/error-524/)

## Turnstile：注册与密码登录保护

在 Cloudflare 控制台创建 Turnstile 小组件，选择 Managed 模式，添加实际登录页面所在域名（例如 app.aibuddy.day）。本地调试使用 Cloudflare 官方测试密钥。

在后端环境中配置（本地 apps/server/.env；Docker 使用根目录 .env；Railway 使用服务环境变量）：

```dotenv
TURNSTILE_ENABLED=true
TURNSTILE_SITE_KEY=你的 Site Key
TURNSTILE_SECRET_KEY=你的 Secret Key
```

- Site Key 是公开标识，由后端的 /api/auth/turnstile-config 提供给前端，无需前端构建变量。Secret
  Key 仅供后端校验，不要提交到仓库或写进前端变量。
- 默认 TURNSTILE_ENABLED=false；开启时两个密钥缺一不可，否则后端拒绝启动。关闭设为 false，不需要删除密钥。
- 修改配置后重启后端；Docker 环境需要重新创建 server 容器以载入新环境变量。浏览器刷新页面即可，无需重新构建前端。
- 仅保护 /api/auth/sign-up/email 和 /api/auth/sign-in/email；OAuth、密码重置、会话查询及聊天接口维持原流程。
- 开启时验证码缺失、无效或验证服务异常均拒绝认证；前端配置或脚本加载失败可重试。每次提交后重新验证，过期凭证不能继续提交。
- 验收：开启后分别测试注册和密码登录、无 token 直连接口、错误/过期 token、错误密码后重新验证、OAuth 登录；关闭并刷新后确认组件消失且密码登录正常。

官方说明：[Turnstile 配置](https://developers.cloudflare.com/turnstile/get-started/)、[测试密钥](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)。
