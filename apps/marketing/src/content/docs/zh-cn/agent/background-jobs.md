---
title: 后台任务队列
description:
  基于 BullMQ 的后台任务处理 — JobQueue 接口、三队列拓扑、Worker 架构、双路径分发（BullMQ vs 内联）、
  幂等扣费、可观测性仪表板
lang: zh-cn
order: 12
---

## 概述

AI 流式响应完成后（`onFinish`），task
orchestrator 分发多个后台任务：扣费、上下文压缩摘要、记忆提取、资源索引。这些任务通过 `JobQueue`
基础设施接口在请求生命周期外执行 —
Server 端使用 BullMQ（Redis 持久化、重试 + 并发控制），Desktop 端使用内联 fire-and-forget。

![后台任务队列架构](/docs/images/background-jobs_zh.svg)

## BullMQ 工作原理

BullMQ 是基于 Redis 的 Node.js 任务队列。理解其生命周期对推理重试行为和故障模式至关重要。

![BullMQ Job 生命周期](/docs/images/bullmq-lifecycle_zh.svg)

**三个角色：**

- **Producer** — API 服务器调用 `Queue.add(name, payload)` 入队 Job。数据写入 Redis
  Stream 后立即返回。Producer 不执行 Job。
- **Redis** — 存储所有 Job 状态。Job 存放在 Redis Streams（等待列表）和 Sorted
  Sets（延迟/优先级）中。Redis 持久化（AOF/RDB）确保 Job 在 Redis 重启后存活。
- **Worker**
  — 独立的 Node.js 进程，通过阻塞读取（`BRPOPLPUSH`）拉取 Job。每个 Worker 有并发限制 —每队列最多并行处理 N 个 Job。

**Job 状态流转：** `waiting` → `active` → `completed` 或 `failed`。失败后如仍有重试次数，Job 进入
`delayed`（指数或固定退避），然后回到 `waiting`。所有重试耗尽后，Job 永久留在 `failed`
— 在 bull-board 仪表板可见，并触发 Webhook 告警。

**为什么不直接用 `setTimeout` 或 `Promise`？**

- `setTimeout` 或 `void promise` 期间进程崩溃 = Job 永久丢失。BullMQ Job 持久化在 Redis 中。
- `setTimeout` 无重试。BullMQ 支持可配置退避的重试。
- 裸 Promise 无并发控制。BullMQ 按队列限制并行执行数。
- Fire-and-forget 无可观测性。BullMQ 提供状态、耗时、尝试次数和失败原因。

## JobQueue 接口

遵循项目的 infra 模式（`TaskLock`、`StreamBuffer`、`KeyEncryption`），队列定义为
`@zapvol/backend/src/infra/job-queue.ts` 中的接口，有两个实现：

```typescript
export interface JobQueue {
  enqueue(
    jobName: string,
    payload: Record<string, unknown>,
    execute: () => Promise<void>,
    options?: JobEnqueueOptions,
  ): void;
}
```

核心设计：`enqueue` 同时接收**可序列化 `payload`** 和 **`execute` 闭包**：

| 实现                     | `payload`      | `execute`                      |
| ------------------------ | -------------- | ------------------------------ |
| `createBullMQJobQueue()` | 序列化到 Redis | 忽略（Worker 从 payload 重建） |
| `createInlineJobQueue()` | 忽略           | 直接调用（fire-and-forget）    |

调用方提供全部信息，实现方按需选取。两条路径共用 `task-orchestrator.ts` 中的同一调用点。

### 注入

```typescript
// Server — 有 Redis 时用 BullMQ，否则内联回退
const queues = getQueues();
const jobQueue = queues ? createBullMQJobQueue(queues) : createInlineJobQueue(log);

// Desktop — 始终内联
const jobQueue = createInlineJobQueue(log);
```

## 队列拓扑 (Queue Topology)

三个命名队列，按优先级和并发特征区分：

| 队列       | 任务                                   | 并发数 | 重试 | 退避策略      |
| ---------- | -------------------------------------- | ------ | ---- | ------------- |
| `critical` | `credit.consume`                       | 10     | 5    | 指数退避 1 秒 |
| `llm`      | `compaction.summary`, `memory.extract` | 2      | 3    | 指数退避 5 秒 |
| `indexing` | `resource.index`                       | 5      | 3    | 固定 2 秒     |

- `critical` 快速消费 — 扣费不能被慢速 LLM 任务饿死。
- `llm` 低并发 — 控制 provider 限流和 token 成本。
- `indexing` 独立调优 — CPU/DB 密集型，独立伸缩。

Queue 实例通过 `apps/server/src/lib/queues.ts`（懒加载单例）共享，供 Job 队列、bull-board 仪表板和指标端点使用。

## Worker 进程

单个 Worker 进程（`apps/server/src/worker.ts`）承载所有队列处理器。独立于 API 服务器运行：`pnpm worker` 或
`pnpm worker:dev`。

```
apps/server/src/
  worker.ts              → 入口，每个队列创建一个 Worker
  jobs/
    credit-consumer.ts   → credit.consume
    compaction-worker.ts → compaction.summary
    memory-worker.ts     → memory.extract
    resource-indexer.ts  → resource.index
```

每个处理器在模块级别创建 Service 实例（与路由文件相同的内联组装模式），导出一个普通异步函数：

```typescript
export async function processCreditConsume(job: Job<CreditConsumePayload>) {
  const { userId, taskId, messageId, totalTokens } = job.data;
  await creditService.consume(userId, taskId, messageId, totalTokens);
}
```

### Payload 契约

Payload 只包含**可序列化的 ID**，不含运行时对象。Worker 从这些 ID 重建服务依赖（sandbox、model 工厂、repo）—
`CompactionDeps` 闭包和 `NodeSandbox` 文件句柄无法序列化。

Worker 通过 `taskService.loadTaskData(taskId)` 加载消息，通过 `assistantMessageId`
定位目标 assistant 消息（而非数组位置 — 入队到执行之间可能有新 round 启动）。

### 优雅停机 (Graceful Shutdown)

`worker.close()` 等待 in-flight Job 完成后停止拉取。SIGTERM/SIGINT 触发三个 Worker + Redis 连接的协调关闭。

## 幂等性 (Idempotency)

两层去重：

1. **入队级** — BullMQ `jobId`（如 `credit:{taskId}:{messageId}`）防止重复入队。同一 Job 无法被添加两次。

2. **重试级** — Job 失败后 BullMQ 重试时处理器会再次执行。对于 `credit.consume`，repository 使用 insert-first 模式 +
   ledger 表的 unique `referenceId`
   约束（`ON CONFLICT DO NOTHING`）。ledger 行已存在时跳过 balance 扣减 — 无 TOCTOU 竞态。其他处理器天然幂等（upsert
   / 覆盖）。

## 可观测性 (Observability)

三个组件：

- **Bull-board 仪表板** — `/admin/queues`（需 admin 认证）。完整 Web
  UI，可查看 Job 详情、重试失败 Job、查看 Payload。文件：`apps/server/src/routes/admin-queues.ts`。

- **队列指标 API** — `GET /api/admin/queue-metrics`（需 admin 认证）。返回每个队列的计数：
  `active`、`waiting`、`delayed`、`failed`、`completedTotal`、`failedTotal`。

- **失败 Webhook** — `JOB_FAILURE_WEBHOOK_URL` 环境变量（可选）。所有重试耗尽后发送 POST，包含 Job 元数据。Worker 同时为
  `active`、`completed`、`failed`、`stalled`、`error` 事件输出结构化日志。

## 文件清单

| 文件                                        | 角色                                       |
| ------------------------------------------- | ------------------------------------------ |
| `packages/backend/src/infra/job-queue.ts`   | `JobQueue` 接口 + `createInlineJobQueue()` |
| `apps/server/src/lib/queues.ts`             | 共享 Queue 实例（懒加载单例）              |
| `apps/server/src/infra/bullmq-job-queue.ts` | `createBullMQJobQueue()`                   |
| `apps/server/src/worker.ts`                 | Worker 入口                                |
| `apps/server/src/jobs/*.ts`                 | 四个 Job 处理器                            |
| `apps/server/src/routes/admin-queues.ts`    | Bull-board 仪表板路由                      |

## 设计约束

1. **Payload 必须可序列化。** 闭包和文件句柄无法跨序列化边界。
2. **按 ID 查找消息。** Worker 通过 `assistantMessageId` 定位消息，非数组位置。
3. **Desktop 使用内联队列。** 同一 `JobQueue` 接口，fire-and-forget 执行，无需 Redis。
4. **开发环境 Redis 可选。** `REDIS_URL` 未设置时 Server 回退到 `createInlineJobQueue()`。
5. **MCP 断开连接留在进程内。** 依赖 `mcpClientManager` 状态，不入队。
