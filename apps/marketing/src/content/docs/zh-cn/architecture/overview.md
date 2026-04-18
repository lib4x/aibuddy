---
title: 概览
description: Monorepo 拓扑、依赖边界、契约驱动的平台抽象与编译期依赖注入的分层架构
lang: zh-cn
order: 1
---

## 设计哲学

Zapvol 的架构以**跨平台最大化代码复用**为目标，同时保持严格的关注点分离。系统围绕三个不变量构建：

1. **契约驱动的平台抽象** —
   UI 组件面向 TypeScript 接口（_端口_）编程，从不直接依赖传输机制。同一套 React 代码同时服务 web 和 desktop；平台边界通过在应用入口替换端口背后的
   _适配器_ 来跨越。
2. **通过工厂函数实现依赖反转** — 遵循依赖反转原则（DIP），服务接受仓储 _接口_
   作为构造参数，从不接受具体数据库驱动。同一个 `createTaskService(repo)`
   在 PostgreSQL 和 SQLite 上行为完全一致 — 调用方在组装时决定存储后端。
3. **无环依赖图** —包之间构成严格的 DAG：`common → backend → server|desktop`、`common → app → web|desktop`，以及
   `common → browser-extension`（BUA 仅依赖 `common`
   —— 详见下文依赖关系图）。违反此图的导入在代码审查时被捕获。没有运行时强制 ——架构信任此图，此图通过约定来维护。

这三个不变量共同确保了**添加新的 SPA 形态 surface（如 mobile）只需编写适配器**
—为新存储引擎实现仓储、为新 IPC 机制编写传输封装 — 而所有业务逻辑、UI 组件和类型契约保持不变。运行时根本不同的 surface
—— 例如 Chrome 扩展（BUA）的 Service Worker + content script 沙箱无法承载 `@zapvol/app`
——则**与共享代码库并列存在**而非复用，仅共享 `@zapvol/common` 的类型契约和跨切协议 schema。

---

## Monorepo 拓扑

```
zapvol/
├── packages/
│   ├── common/    @zapvol/common   — 纯类型 + Zod 校验（零行为）
│   ├── backend/   @zapvol/backend  — 服务、仓储接口、Agent 引擎、基础设施
│   └── app/       @zapvol/app      — React 组件、hooks、页面、i18n、服务契约
├── apps/
│   ├── web/               — Web 前端（Vite + React，端口 8000）
│   ├── server/            @zapvol/server   — API 服务器（Hono + Node，端口 8001）
│   ├── desktop/           @zapvol/desktop  — Electron 桌面应用（端口 8002）
│   ├── browser-extension/ — Chrome MV3 扩展（WXT + React）— Browser Use Agent (BUA)
│   └── marketing/         — 文档 & 营销站点（Astro，端口 8004）
```

`packages/` 与 `apps/` 的分割反映了一个根本区分：**packages 是库**（被导入，从不部署），而
**apps 是可部署产物**（每个产出一个运行进程或静态站点）。Turborepo 的构建管线尊重这一点 — `turbo build`
按依赖图拓扑排序，在消费它们的 apps 之前构建 packages。

---

## 依赖关系图

![依赖关系图](/docs/images/architecture-dependency-graph_zh.svg)

`@zapvol/common` 位于依赖树的根部。它只导出类型、Zod
schema 和纯函数工具 — 零 I/O、零状态、零副作用。此约束确保每个包和应用都能安全地依赖它，而不会引入不必要的传递依赖。

涉及 I/O、数据库或外部服务的共享逻辑放在 `@zapvol/backend`
中。这条边界是刻意设置的：`@zapvol/app`（发布到浏览器）绝不能导入 `@zapvol/backend`（依赖 Node.js
API）。违反此规则将导致服务端代码被打包进客户端。

**`apps/browser-extension` 是共享代码库模型的有意例外**。它**只能**依赖 `@zapvol/common`，**不能**依赖 `@zapvol/app` 或
`@zapvol/backend`。Chrome MV3 运行时没有 Node API，workspace 打包超过 CSP 与体积预算，且 Service Worker + content
script 的生命周期与 SPA 进程模型有根本差异。因此扩展在自己物理隔离的代码库中**镜像**了同一套 5-layer 模式，仅共享
`@zapvol/common` 中的类型契约（特别是定义 Agent ↔ 扩展协议的 `browser-bridge` schemas）。

---

## 分层架构

![分层架构](/docs/images/architecture-layers_zh.svg)

各层在运行时通过依赖注入组合。每一层仅依赖下层的
_接口_，从不依赖具体实现。这构建了一个系统：上四层（UI、状态、契约、传输）是平台无关的，下三层（路由、仓储、基础设施）是平台特定的适配器。

### 契约模式

契约层是将 UI 与传输解耦的架构缝合点。每个业务领域定义一个纯 TypeScript 接口 — 无装饰器、无基类、无框架耦合：

```typescript
// packages/app/src/contracts/task.contract.ts
export interface TaskService {
  listTasks(projectId?: string): Promise<Task[]>;
  getTask(id: string): Promise<TaskDetail>;
  createTask(data: CreateTaskBody): Promise<Task>;
  deleteTask(id: string): Promise<void>;
}
```

契约通过单个 React Context 提供（持有所有领域服务），并通过领域专用 hook 消费：

```typescript
// packages/app/src/context/service-context.tsx
interface Services {
  auth: AuthService;
  task: TaskService;
  chat: ChatService;
  agent: AgentService;
  // ... 每个业务领域一项
}

const ServiceContext = createContext<Services | null>(null);

export function ServiceProvider({ services, children }: Props) {
  return <ServiceContext.Provider value={services}>{children}</ServiceContext.Provider>;
}

// 每个领域一个 hook — 组件永远不会看到完整的 Services 集合
export const useTaskService = () => useServices().task;
```

当组件调用 `useTaskService().listTasks()` 时，它不知道此调用最终是 HTTP fetch、Electron
IPC 消息还是测试环境中的直接函数调用。平台在应用根部注入具体实现。

### 平台接线

每个平台提供一个工厂，通过其原生传输机制满足契约接口。

**Web** — HTTP 模块委托给共享的 `request` 函数，处理序列化、错误映射和认证头：

```typescript
// packages/app/src/api/modules/task.ts
export function createTaskModule(request: RequestFn) {
  return {
    listTasks: (projectId?) => request<Task[]>("/api/tasks", { params: { projectId } }),
    getTask: (id) => request<TaskDetail>(`/api/tasks/${id}`),
    createTask: (data) => request<Task>("/api/tasks", { method: "POST", body: data }),
    deleteTask: (id) => request<void>(`/api/tasks/${id}`, { method: "DELETE" }),
  };
}
```

**Desktop** — IPC 封装将每个方法映射到 Electron `invoke` 调用，使用通道名约定（`domain:method`）：

```typescript
// apps/desktop/src/renderer/ipc/task.ts
export function createTaskService(): TaskService {
  return {
    listTasks: (projectId?) => window.electron.invoke("task:list", projectId),
    getTask: (id) => window.electron.invoke("task:get", id),
    createTask: (data) => window.electron.invoke("task:create", data),
    deleteTask: (id) => window.electron.invoke("task:delete", id),
  };
}
```

两者都通过 TypeScript 的结构化类型系统满足 `TaskService` — 无需显式 `implements`
关键字，无运行时注册。如果方法签名产生偏差，编译器在构建时捕获。

### 类型安全的路由处理器（Server）

路由层是平台特定的 —— 服务端用 Hono 路由，桌面端用 IPC handlers，两者都委托给 `@zapvol/backend`
的同一份共享服务。在服务端，路由使用声明式 `h()` 封装，将认证、Zod 校验和业务处理组合到单个 Hono 中间件中：

```typescript
// apps/server/src/routes/tasks.ts
app.post(
  "/",
  h({ auth: true, body: createTaskSchema, status: 201 }, async ({ user, body }) => {
    return taskService.create(user.id, body); // body 类型自动推导为 z.infer<typeof createTaskSchema>
  }),
);
```

关键设计洞察在于 `h()` 的类型签名 — 它使用条件交叉类型从配置推导处理器上下文：

```typescript
type HandlerContext<TAuth, TBody, TQuery> = { params: Record<string, string> } & (TAuth extends AuthOption
  ? { user: AuthUser }
  : {}) & // 仅当配置了 auth 时 user 存在
  (TBody extends z.ZodTypeAny ? { body: z.infer<TBody> } : {}); // body 从 schema 推导类型
```

这消除了一整类 bug：在未认证的情况下访问 `user`，或消费未校验的 body。类型系统使不可能的状态不可表达。

---

## 平台抽象

![平台抽象](/docs/images/architecture-platform_zh.svg)

本节对比的是**承载 Agent runtime 的两个 surface** —— Web（Server）与 Desktop（Electron）。Browser Extension (BUA)
**有意不作为单独一列** —— 因为它**不承载 Agent**：Agent 跑在 Web 或 Desktop 上，BUA 是 Agent 通过 `BrowserBridge`
使用的远程操控客户端。BUA 的架构定位详见 [BUA 概览](/docs/zh-cn/browser-extension/overview)。

### 对比矩阵

| 关注点   | Web（Server）                          | Desktop（Electron）               |
| -------- | -------------------------------------- | --------------------------------- |
| 数据库   | PostgreSQL via Drizzle ORM             | SQLite via better-sqlite3         |
| 传输     | HTTP / SSE（默认）或 WebSocket         | IPC（Electron 异步处理器）        |
| 认证     | better-auth + JWT（HTTP-only cookies） | 硬编码 `local-user`，无 auth flow |
| 文件存储 | Cloudflare R2（S3 兼容 API）           | 本地文件系统                      |
| 密钥加密 | AES-256 静态加密                       | Electron SafeStorage（OS 钥匙串） |
| 沙箱     | Node / Daytona / E2B（可配置）         | Node（仅本地文件系统）            |
| 流恢复   | Redis 支持的可恢复 SSE（仅 SSE 路径）  | 直接 IPC 事件通道                 |

### Desktop 组装根

桌面端主进程镜像了服务端的架构。仓储和服务在应用启动时一次性组装 — 即组装根（Composition Root）：

```typescript
// apps/desktop/src/main/handlers/index.ts
export function registerAllHandlers(db: DesktopDatabase, getWindow: () => BrowserWindow | null) {
  const taskRepo = createTaskRepository(db); // SQLite 实现
  const taskService = createTaskService(taskRepo); // 和服务端完全相同的工厂 — 来自 @zapvol/backend

  registerTaskHandlers(taskService); // 薄 IPC 胶水 → 共享服务
  // ... 对每个领域重复
}
```

`createTaskService` 从 `@zapvol/backend` 导入 — 与服务端使用的是
_完全相同的函数_。唯一的差异是传入的仓储：服务端是 PostgreSQL，桌面端是 SQLite。这正是依赖反转原则的实际运用。

---

## 基础设施接口

`@zapvol/backend`
定义了一组基础设施接口（_ports_），用于抽象平台特定的关注点。每个平台提供各自的实现，在组装时注入。其中 `ISandbox` 与
`BrowserBridge` 两个接口因为直接决定了 Agent 能做什么，单独走查；其余在本节末尾以表格列出。

### ISandbox

`ISandbox`
接口抽象了 Agent 的执行环境。所有文件系统工具和 shell 工具都通过它派发操作，使工具实现完全不感知底层运行的是本地文件系统、Daytona 容器还是 E2B 云端沙箱：

```typescript
export interface ISandbox {
  readonly type: SandboxType; // "node" | "daytona" | "e2b"
  readonly workspace: string; // 根工作目录
  readonly capabilities: SandboxCapabilities; // 工具过滤用的功能标志

  ensureReady(): Promise<ISandbox>; // 生命周期：确保沙箱可用

  // 文件操作 — 签名精确匹配 Agent 工具参数
  ls(options: LsOptions): Promise<LsResult>;
  readFile(options: ReadFileOptions): Promise<ReadFileResult>;
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  editFile(options: EditFileOptions): Promise<EditFileResult>;
  glob(options: GlobOptions): Promise<GlobResult>;
  grep(options: GrepOptions): Promise<GrepResult>;

  // 命令执行，支持可选的流式回调
  execute(options: {
    command: string;
    timeout?: number;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
  }): Promise<ExecutionResult>;
}
```

沙箱选择使用可辨识联合配置 — `type` 字段充当辨识符，每个变体携带其平台特定的配置：

```typescript
type SandboxConfig = NodeSandboxConfig | DaytonaSandboxConfig | E2BSandboxConfig;
```

### BrowserBridge

`BrowserBridge` 是 BUA 在后端侧的 port。Agent 的 `browser` 工具把每一个动作都通过 `BrowserBridge.request()`
派发；平台决定调用如何抵达用户的扩展：

- **Server** —— Hono WebSocket endpoint 按用户池化扩展连接；某用户的 bridge 实例解析为该用户当前活跃的 socket。
- **Desktop** —— Electron 主进程在 loopback 启动 WebSocket 服务（`127.0.0.1:48123`），通过 per-machine pairing
  token 鉴权；bridge 解析为本机唯一连接。

scope 校验（per-domain allowlist）和会话 TTL 都在**扩展侧**执行，因此后端把
`{ ok: false, error: "scope_violation" | "session_expired" }` 视为权威结果 —— Agent 没有任何机会绕过用户授权。

### 其他基础设施端口

| 接口                  | 职责                                   | Server 适配器           | Desktop 适配器       |
| --------------------- | -------------------------------------- | ----------------------- | -------------------- |
| `FileStorage`         | 持久化上传文件和压缩卸载数据           | Cloudflare R2（S3 API） | 本地文件系统         |
| `KeyEncryption`       | 静态加密敏感数据（API 密钥、MCP 凭证） | AES-256 加密            | Electron SafeStorage |
| `OAuthTokenRefresher` | 刷新 MCP 服务器连接的过期 OAuth 令牌   | 真实 OAuth 提供商调用   | No-op（本地模式）    |
| `JobQueue`            | 后台任务执行（标题生成、压缩等）       | 持久化队列              | 进程内队列           |
| `TaskLock`            | 防止同一任务并发执行                   | Redis 支持              | 内存                 |
| `StreamBuffer`        | 缓冲 SSE 事件以支持可恢复流            | Redis 支持              | n/a（直接 IPC）      |

---

## 关键设计决策

| 决策                            | 放弃了什么                                                 | 获得了什么                                                                                                                                                                                           |
| ------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 工厂函数替代 class              | `instanceof` 检查、原型链继承、熟悉的 OOP 模式             | 消除回调和解构中的 `this` 绑定 bug；真正的闭包私有（非 TypeScript 仅编译期的 `private`）；更好的 tree-shaking 因为未使用的方法不在共享原型上。详见[工厂函数](/docs/zh-cn/patterns/factory-functions) |
| 仓储接口在 `@zapvol/backend`    | 比直接 DB 查询多一层间接                                   | 同一份服务代码在 PostgreSQL 和 SQLite 上无修改运行。添加第三种存储后端（如边缘部署的 LibSQL）只需编写一个适配器 — 零服务变更                                                                         |
| 服务契约通过 React Context      | 需要在应用根部包裹 `ServiceProvider`；比直接导入多一些仪式 | 组件真正平台无关。测试替换一个 Context provider 而非 mock N 个模块导入。添加新平台意味着编写新适配器，而非修改组件                                                                                   |
| Zod schema 在 `@zapvol/common`  | Zod 成为每个包的运行时依赖                                 | 校验的单一事实来源。服务端用同一个 schema 校验请求体，客户端用它做表单验证 — 客户端与服务端的校验规则不会产生偏差                                                                                    |
| `h()` 路由封装 + 条件类型       | 高阶函数增加一层间接；对新贡献者可能不熟悉                 | 路由变成声明式单行代码。认证、body 校验和错误处理是结构性保证而非可选项。类型系统阻止了未认证时访问 `user` 或未校验时消费 `body`                                                                     |
| 结构化类型（不用 `implements`） | 无运行时契约强制                                           | TypeScript 的结构化类型系统在编译时捕获接口不匹配。`class Foo implements Bar` 不增加运行时安全性 — 它在编译时被擦除。结构化类型以更少的语法实现了相同的保证                                          |

---

## Agent 系统的架构映射

Zapvol 的 Agent 系统直接映射到 [Harness 工程](/docs/zh-cn/harness-engineering/overview)
章节中的概念框架。这种映射并非巧合 — Zapvol 在设计时就考虑了这些原则，显式建立对应关系有助于连接 _为什么_（概念模型）和
_怎么做_（具体实现）。

### 三组件分解

![架构映射](/docs/images/agent-harness-mapping_zh.svg)

Zapvol 实现了 [Managed Agents](/docs/zh-cn/harness-engineering/managed-agents) 中描述的三组件分解 — 将**大脑**（编排）、
**手脚**（执行）和**会话**（状态）分离：

| Anthropic 概念              | Zapvol 实现  | 关键文件                                                                       |
| --------------------------- | ------------ | ------------------------------------------------------------------------------ |
| **Session**（持久事件日志） | 消息仓储     | `@zapvol/backend/repositories/` 中的 `MessageRepository`                       |
| **Harness**（编排循环）     | 任务编排器   | `apps/server/` 的 `execute()` → `@zapvol/backend/agent/` 的 `runAgentStream()` |
| **Sandbox**（执行环境）     | 多提供者沙箱 | `ISandbox`（Node / Daytona / E2B）                                             |

Harness 概念映射为双层实现：[Task Orchestrator](/docs/zh-cn/architecture/task-orchestration)（server-only 外壳，处理锁、额度、持久化）调用
[Agent Engine](/docs/zh-cn/architecture/agent-engine) 的
`runAgentStream()`（平台无关的 ReAct 循环）。同样的结构性保证自然涌现：编排器不持有持久状态（崩溃恢复），沙箱永远不直接接触凭证（通过
`KeyEncryption` 实现安全隔离），三个可互换的沙箱提供者支持不同的部署模式（部署灵活性）。

### 上下文策略映射

[Context Engineering](/docs/zh-cn/harness-engineering/context-engineering)
级联直接映射到 Zapvol 的压缩级别和支持子系统：

| Harness 工程策略        | Zapvol 实现                                                                      |
| ----------------------- | -------------------------------------------------------------------------------- |
| **工具结果清理**        | [Tier 1 截断](/docs/zh-cn/architecture/compaction) — 通过逐工具 `compact()` 钩子 |
| **上下文压缩（摘要）**  | [Tier 2 stage-aware / LLM 摘要](/docs/zh-cn/architecture/compaction) + R2 卸载   |
| **结构化笔记**          | [记忆系统](/docs/zh-cn/architecture/memory-system) + `write_todos` 规划工具      |
| **子 Agent 架构**       | [`task` 工具](/docs/zh-cn/architecture/task) 支持子代理生成                      |
| **初始化器/编码器模式** | 跨会话记忆持久化在 `~/zapvol-sandbox/.memory/{userId}/`                          |

### Augmented LLM 作为原子单元

[Agent Patterns](/docs/zh-cn/harness-engineering/agent-patterns)
中定义的基本构建块 — 检索 + 工具 + 记忆包裹在推理循环中— 正是单次 `runAgentStream()` 调用所产出的：

- **检索**：记忆系统读取 + MCP 资源获取
- **工具**：[工具注册表](/docs/zh-cn/architecture/tools)中的自描述工具 + MCP 桥接工具
- **记忆**：通过记忆沙箱实现跨会话持久化
- **推理循环**：[Agent Engine](/docs/zh-cn/architecture/agent-engine) 中的 ReAct 循环
