---
title: 后台任务队列
description:
  任务队列把"宣布执行"和"实际执行"解耦 — 代价是每个任务可能被执行不止一次。at-least-once 投递是设计的本质，不是 bug。围绕这一事实，展开幂等性、payload、重试、粒度、可观测性的取舍。项目里的 BullMQ 实现见 agent/background-jobs。
lang: zh-cn
order: 2
---

## What — 任务队列是什么

任务队列是 **生产者 — 持久化 — 消费者** 三段结构，把"宣布执行"和"实际执行"解耦：

- **Producer** — 入队后立即返回，不参与执行，延迟在毫秒级
- **持久化层** — 通常是 Redis 或数据库，任务状态在这里活到被消费完为止
- **Worker** — 独立进程，从持久化层拉任务执行，并发可配置

状态机：`waiting → active → completed / failed`。失败且还有重试预算时进入 `delayed`（按退避策略等待），随后回到 `waiting`；重试用尽则永久停在 `failed`，由告警或人工接管。

## Why — 何时该用，何时别用

### 适用场景

- **持久性要求** — 进程崩溃后任务不能丢；`setTimeout` / `void promise` / `Promise.allSettled` 在进程退出时把任务一起带走
- **请求延迟约束** — 计费、邮件、压缩摘要这类耗时操作不该让用户的 HTTP 请求等几十秒
- **重试需求** — 第三方 API 偶发超时、Provider 限流；裸 `await` 一次失败就丢
- **并发控制** — 上游有速率限制（LLM provider 每秒 N 请求、SMTP 每分钟 M 封），不节流就被拒绝服务
- **可观测性** — 任务状态分布、堆积、失败率、延迟分位数；没有仪表板等于盲跑

### 不适用场景

- 操作结果必须 **同步可见** — 表单校验错误、SSR 路由所需数据
- 任务可丢失且无副作用 — 比如缓存刷新，下次访问会重做
- 任务本身耗时几毫秒 — 入队和拉取的开销超过任务本身
- 单进程或 Desktop 端 — 内联 fire-and-forget 就够，不需要 Redis 和独立 Worker（项目里对应 `createInlineJobQueue()`）

> **`setTimeout` 不是任务系统**。一个是进程内异步，一个是跨进程崩溃的持久化执行。判别标准只有一个：进程退出后任务还在不在。

## How — 设计时绕不过的事

下面这些不依赖具体实现 — 任何 at-least-once 系统都会撞上。

### 1. 每个任务都会被执行多次 — 幂等性 (Idempotency) 不是优化是前提

worker 在 ACK `completed` 之前崩溃时，任务回到 `waiting` 被另一个 worker 重跑。任何任务都必须假设 **至少跑两次**。

设计任务的第一个问题不是"怎么跑"，是 **"重复跑会怎样"**：

- 扣费重复 → 重复扣款 → 客户投诉
- 邮件重复 → 用户收两封 → 体验下降，可补救
- 生成 PDF 重复 → 浪费 CPU，结果一致 → 可接受

每个任务都要有 **幂等键 (Idempotency Key)**，scope 视业务而定：

| 任务     | 幂等键示例                              | 说明                  |
| -------- | --------------------------------------- | --------------------- |
| 扣费     | `credit:{taskId}:{messageId}`           | 一个 message 只扣一次 |
| 发邮件   | `email:{userId}:{templateId}:{eventId}` | 同一事件同一模板一次  |
| 资源索引 | `resource:{resourceId}:v{version}`      | 版本变了才重建索引    |

做法是两层去重：

- **入队级** — 队列内置 `jobId` 拒绝重复入队
- **执行级** — DB unique constraint / `ON CONFLICT DO NOTHING` / upsert，覆盖重试时的二次执行

光靠入队级不够：同一 `jobId` 在重试时仍会再次进入处理器，执行级幂等才是真兜底。

### 2. Payload 传 ID，不传对象快照

```ts
// WRONG — 入队到执行之间数据可能变
jobQueue.enqueue("send-email", { user: currentUser, template: tmpl });

// OK — worker 拉到时再从 DB 取最新
jobQueue.enqueue("send-email", { userId: currentUser.id, templateId: tmpl.id });
```

两个理由：

- **数据时效** — 入队后用户可能改了邮箱、模板可能被禁用；worker 拿着入队那一刻的快照执行，处理的是过时数据
- **可序列化** — 闭包、文件句柄、`Date` 实例、Class 实例跨 Redis 序列化时要么报错、要么静默丢失 prototype 方法

例外：不可重构的纯文本快照（审计日志里的 `userAgent` 字符串）可以直接传 — 前提是清楚自己在做快照而不是引用。

### 3. 不是所有错误都值得重试

| 错误类型             | 重试 | 理由                             |
| -------------------- | ---- | -------------------------------- |
| Network / 5xx        | 是   | 瞬时故障，退避后大概率成功       |
| Rate limit (429)     | 是   | 指数退避 + jitter                |
| Validation / 4xx     | 否   | 输入有问题，重试只会放大脏数据   |
| Business rule reject | 否   | 业务逻辑拒绝，重试不会改变结果   |

做法：worker 处理器里捕获不可重试的错误，转抛 `UnrecoverableError`（BullMQ 内置）跳过剩余重试，或在确认无副作用后 swallow 并正常 ACK。

**所有错误一律 throw，等于让脏数据耗尽重试预算 — 真正该重试的网络抖动反而拿不到机会。**

### 4. 入队顺序不等于执行顺序

并发 worker + 不同退避时长 → 入队序 ≠ 执行序。

```
入队：A, B, C
执行：B（快路径），A（失败重试一次），C
```

如果业务真的要求顺序（`task.update` 必须晚于 `task.create`），两条路：

- 依赖编排 — B 入队前确认 A 已 `completed`
- 单 worker 串行队列（并发 = 1） + FIFO

别假设"入队晚就一定执行晚" — 不可靠。

### 5. 任务粒度 — 不过细也不过粗

- **过细** — 一个用户的 10 篇文章拆 10 个 job：编排开销超过节省的工作量
- **过粗** — 1000 篇文章塞进一个 job：失败时整体重做、无法部分 ACK、worker 内存压力陡增

判别标准是 **失败时重做的代价能不能吞下**。一次 job 对应一个有意义的业务单元（一次用户操作、一次 chat round 的扣费等）。

### 6. 没有 dashboard 的队列是黑盒

投产前先回答一个问题：**worker 卡住时，从哪里看到？**

答不上来就是黑盒。dashboard 至少要能告诉你：

- 状态分布 — `waiting` / `active` / `delayed` / `failed` 各多少
- 失败 job 详情 — 错误信息、payload、重试次数
- 告警 — 失败率超阈值 / 队列堆积超阈值 → Webhook / Slack
- 延迟监控 — P95 / P99 入队到完成的时间

## 项目实现

回到具体接线：

- **`JobQueue` 接口** — 同一 contract，Server 端 BullMQ + Redis，Desktop 端内联 fire-and-forget
- **三队列拓扑** — `critical`（扣费，高并发快速消费） / `llm`（压缩摘要、记忆抽取，低并发控成本） / `indexing`（资源索引，独立伸缩）
- **入队级幂等** — BullMQ `jobId`（如 `credit:{taskId}:{messageId}`）拒绝重复入队
- **执行级幂等** — ledger 表 unique `referenceId` + `ON CONFLICT DO NOTHING`，余额扣减跳过已存在行
- **可观测性** — Bull-board 仪表板 (`/admin/queues`)、指标 API、失败 Webhook

详细架构、文件接线、Worker 进程模型见 → **[后台任务队列架构](../agent/background-jobs)**。

## 写新任务前的自检

- 任务重复执行会怎样？幂等键就位了吗？入队级 + 执行级两层都有吗？
- payload 里塞的是 ID 还是对象快照？入队到执行之间这份数据会变吗？
- 错误分类清楚了吗？可重试和不可重试在代码里区分了吗？
- 依赖前一个任务完成吗？依赖关系是显式编排的，还是隐式假设了入队顺序？
- 任务卡住时观测路径清楚吗？dashboard 还没补就先别上线。
