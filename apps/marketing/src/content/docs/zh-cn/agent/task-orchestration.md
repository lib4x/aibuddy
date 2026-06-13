---
title: 任务编排
description: 服务器的 task execute() 生命周期 —— 五个阶段如何协调 + 每个节点从诞生到释放的完整角色
lang: zh-cn
order: 3
---

## 概览

Task Orchestrator 是 [Agent Engine](/docs/zh-cn/agent/agent-engine) 在 HTTP 层面的具体载体。Agent 引擎平台无关，住在
`@zapvol/backend`；Orchestrator 是 server-only 的外壳，在 Agent 引擎外面加上 HTTP + 多租户上下文需要的一切。

本页围绕两个问题组织：

1. **每个阶段做什么，相邻阶段之间如何交接？**
2. **图上每个节点 / 实体：何时诞生、用来做什么、何时释放？**

Orchestrator 源码：`apps/server/src/services/task-loop-input.ts`。Desktop 的对应外壳是
`apps/desktop/src/main/handlers/agent-handler.ts` —— 同样的阶段划分，只是去掉了锁 / Redis / 额度这些 server 关注点。

---

## 架构边界

![架构边界](/docs/images/task-orchestration-boundary_zh.svg)

Orchestrator 从不触碰 LLM 机制。它装配 `ZapvolContext`、注入依赖、把控制权交给
`runAgentLoop`、持久化结果。Agent 流内部的一切有独立文档 —— 参见 [Agent Engine](/docs/zh-cn/agent/agent-engine)
及其子系统页。

---

## 5 阶段生命周期

![任务执行生命周期](/docs/images/task-execute-lifecycle_zh.svg)

一次 `execute(taskId, user, body)`
调用会经过五个阶段。每个阶段有一个明确的**目标**、消费前一阶段的**输入**、为下一阶段生产**输出**。把整条管线看成一串"交接"（而不是一堆操作），会更容易理解节点如何协作。每个阶段都在单一请求作用域内完成（server-side），例外是 4 个后台任务（阶段 ④ 派发）和 SSE
resume buffer（Redis 托管，阶段 ⑤ 写入、后续请求读取）。

### 核心数据结构

阶段间流动的关键对象。先了解它们"是什么 + 里面有什么"，再看各阶段如何构建和消费它们。

#### `CompactionCheckpoint` — 跨轮 token + 进行中快照

仅保留两个跨轮字段（round 层压缩态本身已迁移到消息流中的 `compact_boundary` meta 消息 —— 详见
[压缩系统](/docs/zh-cn/agent/compaction)）：

- `lastStepTotalTokens?` — 上一步 LLM 实测的 `step.usage.totalTokens`（首轮为
  `undefined`）。下一轮 inputTokens 估算的精确锚点。
- `inProgressRound?` — `{ toolCompactions, activatedExtraRounds }` —— 仅 HITL
  pause 期间存在，跨 loop 保留在途的 tool-map 和 Cr 激活数。round 自然完成时清空。

**生命周期**：stream `onFinish` 时由 `afterTurnCheckpoint()` 产生快照，包含 `inProgressRound`（始终）和
`newBoundary`（当本轮相比上次压缩标记有新增压缩时）。`finalizeRound` 将 `lastStepTotalTokens` + `inProgressRound` 写入
`task.metadata`，并在 `newBoundary` 非空时 append 一条 `compact_boundary` meta 消息到 `task_message`。下一轮
`loadTaskData` 从 `task.metadata` 重建 checkpoint；`buildLoopInput`
通过倒序扫描消息流找到最近的压缩标记派生 prefix 形态。首轮使用 `EMPTY_COMPACTION_CHECKPOINT`（两个字段都 undefined）。

#### `ExecutionSession` — 跨回调可变状态

`createUIMessageStream` 的 `execute` / `onFinish` / `onError` 三个回调之间的唯一通信通道：

- `abortController` / `streamStartedAt` — 生命周期管理
- `resolvedModelId` / `compactionDeps` / `context` — execute 阶段产出，onFinish 消费（`compactionDeps`
  仅供后台任务使用）
- `stepUsages` — 每步 token 用量，execute 累积，onFinish 持久化
- `afterTurnCheckpoint` — 方法引用（不是完整 `runResult`），onFinish 调用一次后清空
- `error` — onError 写入，onFinish 读取

**为什么需要**：Vercel AI SDK 的 `createUIMessageStream`
通过回调驱动，回调之间没有返回值传递，必须有一个共享的可变对象。形状刻意收窄——只放跨回调数据，`sandbox`
等只在 execute 内使用的对象不放。

> `createUIMessageStream` 的 `execute`、`writer.write` /
> `writer.merge`、自定义 data-\* 事件、transient 语义——这里用到的每一个关键概念都在
> [AI SDK → createUIMessageStream 与 writer](/docs/zh-cn/ai-sdk/ui-message-stream) 里展开。L3 回调（`onFinish` /
> `onError`）的触发时机见 [运行生命周期](/docs/zh-cn/ai-sdk/lifecycle#双层同名回调最容易踩的坑)。

**构建位置**：阶段 ② 创建（字段为空），阶段 ③ 填充，阶段 ④ 消费。

#### `ZapvolContext` — Agent 运行时上下文

Agent 执行期间的 per-call 环境，由 `zapvolContextSchema.parse()` 创建：

- **身份**：`taskId`、`userId`、`sandbox`（文件系统 + shell）
- **输出**：`writer`（SSE / IPC 事件写入器）
- **运行时状态**：`reminders`（每步注入的系统提醒）、`todos`（阻止过早退出的待办）
- **扩展**：`memorySandbox`（跨会话记忆）、`subagentDefs`（子 agent 定义）、`team`（团队身份）
- **辅助方法**：`write()` / `writeTransient()` / `addReminder()` / `getRemindersText()`

**为什么需要**：Agent 引擎是平台无关的（`@zapvol/backend`），不知道自己运行在 server 还是 desktop。Context 把平台差异（sandbox 类型、writer 协议）封装成统一接口。

**构建位置**：阶段 ③ 步骤 1，贯穿整个 agent 执行到阶段 ④。

#### `CompactionDeps` — 压缩基础设施

C0-C6 压缩各级共用的依赖包：

- `taskId` + `storage`（sandbox 读写缓存）
- `createModel`（构建压缩用 LLM）
- `contextWindow` + `compactionModelId`

**构建位置**：阶段 ③ 步骤 5 `createCompactionDeps()`。Agent 引擎从扁平参数（`contextWindow`、`compactionModelId`、
`context.sandbox`）内部构建自己的 `CompactionDeps`；编排器的副本仅供阶段 ④ 后台任务使用。

### 各阶段详解

#### ① 准入

四道便宜的顺序检查，可以在任何流启动之前拒绝请求。锁包在 `try/catch`
里，任何失败路径都会释放它。这是唯一一个可以在 SSE 响应启动之前失败的阶段。

1. **获取锁** —— Redis `SET NX` `task:{taskId}:lock`。失败 → HTTP 409，不产生任何 I/O。
2. **校验所有权** —— `getTaskForExecution(userId, taskId)`。同时返回 `messageCount` +
   `metadata`，供步骤 ③ 和阶段 ② 使用。
3. **持久化入站消息** —— 断点续传安全：即便后续流死掉，用户消息也已入库。
4. **检查额度** —— 余额耗尽时以 HTTP 402 拒绝。

交接给阶段 ②：

- **锁已持有** —— Redis 分布式锁，防止同一任务被并发执行
- **用户消息已持久化** —— 入站消息已入库，断点续传安全
- **额度已确认** —— 用户余额充足，可以继续
- **任务 metadata 已加载** —— `messageCount` + 上一轮持久化的压缩状态

#### ② 加载与准备

产出 Agent 流需要的一切。

1. **加载任务数据** —— `loadTaskData(taskId, metadata)`
   接收阶段 ①② 已获取的 metadata，避免冗余 DB 查询。返回对话历史、压缩工件映射、新 assistant message
   ID、续传句柄、以及完整构建好的 `CompactionCheckpoint`。
2. **构建 `CompactionCheckpoint`** —— 封装在 `loadTaskData` 内部。四个必须同生共死的字段（context
   token 数 + 压缩状态快照）。首轮任务使用冻结的 `EMPTY_COMPACTION_CHECKPOINT` 常量。
3. **创建根沙箱** —— `createSandbox({ id: taskId })`，作为局部变量（不放 session）。
4. **初始化 `ExecutionSession`** —— 字段极少：`abortController`、`streamStartedAt`、空
   `stepUsages`。不放 sandbox、不放 runResult、不放任何还没发生的状态。

交接给阶段 ③：

- **`uiMessages`** —— DB 中的完整对话历史，Agent 推理的上下文
- **`compactionMap`** —— `Map<assistantMsgId, MessageCompaction>`：每轮的压缩工件（round
  summary、token 数、offload 路径），供轮次降级使用
- **`checkpoint`** —— 上一轮末态快照（context token 数 + 压缩状态快照）；让 `buildLoopInput`
  在新轮次开始前精确还原上一轮的压缩状态
- **根 `sandbox`** —— Agent 工具的文件系统 + shell 执行环境；作为局部变量，不放 session
- **空 `ExecutionSession`** —— 跨回调的可变状态载体；阶段 ③ 填充、阶段 ④ 读取

#### ③ 流构建

最重的阶段，在 `createUIMessageStream({ execute })` 回调里跑。它装配 Agent 的运行时环境并把控制权交给 Agent 引擎。

1. **解析 `ZapvolContext`** —— `zapvolContextSchema.parse({ taskId, userId, sandbox, writer })`。
2. **调度标题生成** —— fire-and-forget，通过 module-level `emitTitleWhenReady`（永远不会钉住 context）。
3. **解析 Agent 配置** —— 并行：用户 tier + provider keys + agent config + subagent defs + sandbox 就绪。
4. **启用 Team** —— `setupTeamForLead`（如果 tier 允许 team 工具）。
5. **构造压缩依赖** —— `createCompactionDeps` 供后台任务使用（引擎内部自行构建）。
6. **建立 Memory sandbox** —— 跨会话持久化的 `NodeSandbox` + 加载 memory index。
7. **连接 MCP** —— `connectMcpTools(userId, taskId)`。
8. **运行 Agent 流** ——
   `runAgentLoop(params)`，传入扁平压缩配置（`contextWindow`、`compactionModelId`）。session 上**只**存
   `afterTurnCheckpoint`（不是完整 `runResult`）。
9. **合并进 writer** —— `writer.merge(toUIMessageStream(...))`。SSE 字节开始流向客户端。

交接给阶段 ④（SSE 流耗尽后 `onFinish` 触发）：

- **`ZapvolContext` 已装配** ——
  per-call 运行时环境，打包 writer、sandbox、memory、subagent 定义、team 身份、todos、reminders
- **`session.afterTurnCheckpoint` 已设** —— 一个方法引用（不是完整 `runResult`），快照压缩状态快照
- **`session.stepUsages` 已累积** —— 每步的 token 用量数据

#### ④ 收尾

在 `onFinish` 里跑（SSE 流完全耗尽后触发）。

1. **快照末态** —— 调用存下的访问器**一次**，把活的 compactor 状态塌缩成普通 `CompactionCheckpoint`
   对象。立即清空访问器引用（整条流对象图变成 GC 可回收）。
2. **解构 session** —— 字段复制到局部变量，让每个后台任务闭包只捕获它实际用到的字段。
3. **持久化本轮** —— `finalizeRound` 写入 assistant message + round metadata + 压缩状态快照。
4. **派发后台任务** —— compaction summary、credit consume、resource index、memory extract。
5. **保存执行记录** —— 同步写入（**不**走后台）—— admin UI 需要立刻展示。

交接给阶段 ⑤：

- **`CompactionCheckpoint` 快照已持久化** —— 压缩状态快照 + `lastStepTotalTokens` 原子写入 `TaskMetadata`；下一轮的
  `buildLoopInput` 据此还原状态
- **4 个后台任务已派发** —— 通过 JobQueue fire-and-forget

#### ⑤ 清理与恢复

`finally` 块释放进程级资源 —— 无论成功或失败都会执行。

1. **释放 abort 槽位** —— `abortManager.remove(taskId)`。
2. **断开 MCP** —— `mcpClientManager.disconnect(taskId)`。
3. **释放锁** —— `releaseTaskLock(taskId)`。
4. **缓冲 SSE 以供恢复**（仅 SSE 路径）—— `consumeSseStream` 把出站字节分流一份到 Redis Streams。中途断线的客户端可调用
   `resumeStream(taskId)` 回放并继续消费。详见
   [Streaming Architecture → 可恢复 SSE](/docs/zh-cn/agent/streaming)。WebSocket 路径跳过这一步；WS 断线重连后从 DB 历史重新加载。

### 传输层拆分 —— `buildUiStream` + 两个包装

阶段③ 的 `createUIMessageStream` 调用产出传输无关的 `ReadableStream<UIMessageChunk>`。围绕 `buildUiStream`
有两个薄包装决定帧如何投递：

- **`execute(taskId, user, body)`** —— 默认 SSE 路径。用 `createUIMessageStreamResponse` 包裹流，并通过
  `consumeSseStream` 分流到 Redis。`POST /api/tasks/:id/messages` 直接返回该 HTTP `Response`。
- **`executeWs(taskId, userId, body, send)`** —— 可选 WS 路径。对同一个流调 `getReader()`，每个 chunk 通过
  `wsRoom.send(connectionId, ...)` 以 `{ type: "task:stream:frame", taskId, frame }` 发送。不做 Redis 缓冲。

阶段 ①–⑤ 在两条路径下完全一致 —— 锁、session、agent 运行、finalize、cleanup 都对传输层无感。只有最外层的帧封装不同。详见
[Streaming Architecture → 任务传输层](/docs/zh-cn/agent/streaming#任务传输层--sse默认vs-websocket可选)。

### Abort —— 真正的 Stop，不只是 DB 标志位

`taskOrchestrator.abort(userId, taskId)` 被 `POST /api/tasks/:id/abort`（HTTP）和
`task:stream:abort`（WS）两条路径调用。顺序执行两步：

1. **`taskService.abort`** —— 校验归属 + `isActive=false`。未授权调用抛错，防止攻击者枚举 taskId 取消别人任务。
2. **`abortManager.abort(taskId)`** —— 触发 `runAgentLoop` 持有的
   `AbortSignal`。agent 在下一个 await 点被打断（LLM 请求中、工具执行中均可）。

归属校验刻意放在第一步：未授权调用永远不会到达第二步。

### 节点生命周期

下面每个节点按阶段标注：何时诞生、谁消费它、何时释放。

#### Redis 任务锁

- **① 诞生** —— `SET NX` 在任何其他操作之前获取
- **①-⑤ 使用** —— 所有操作都在锁内进行
- **⑤ 释放** —— `finally` 块无条件释放
- **角色** —— 防止两个 server 节点并发执行同一任务。获取失败以 HTTP 409 短路

#### 消息数据 (`uiMessages` + `compactionMap`)

- **② 诞生** —— `loadTaskData` 从 DB 加载
- **③ 使用** —— 作为 `runAgentLoop` 的输入
- **④ 使用** —— 断点续传场景下派生 `oldAssistantMessage` 合并
- **④ 释放** —— finalize 返回后不再被引用
- **角色** —— Agent 推理的对话历史 + 可还原的压缩工件

#### `CompactionCheckpoint`

- **② 加载** —— `loadTaskData` 从 DB 重建上一轮末态；首轮用 `EMPTY_COMPACTION_CHECKPOINT`
- **③ 输入** —— 作为 `runAgentLoop` 的 `checkpoint` 参数，恰好消费一次
- **④ 捕获** —— `afterTurnCheckpoint()` 快照本轮 3 个 index，orchestrator 补上 `lastStepTotalTokens`
- **④ 持久化** —— `finalizeRound` 原子写入 `TaskMetadata`，成为下一轮的输入
- **角色** —— 压缩状态的存档点，跨轮次传递，保证每轮从正确的压缩状态继续

#### `ExecutionSession`

- **② 诞生** —— 字段为空（`abortController`、`streamStartedAt`、空 `stepUsages`）
- **③ 填充** —— 写入 `resolvedModelId`、`compactionDeps`（供后台任务）、`context`、`stepUsages`、`afterTurnCheckpoint`
- **③ 写入** —— `onError` 写入 `error`
- **④ 读取** —— `finalizeExecution` 消费全部字段
- **⑤ 释放** —— `onFinish` 返回后即不可达
- **角色** —— 跨 `execute` / `onFinish` / `onError` 三个回调共享的唯一可变状态载体

#### `sandbox`（任务沙箱）

- **② 诞生** —— 局部 `const sandbox = createSandbox({ id: taskId })`，**不**放 session
- **③ 使用** —— 传给 `ZapvolContext`、`buildAgentSetup`、`createCompactionDeps`；引擎从 `context.sandbox`
  派生自己的 storage
- **③ 释放** —— orchestrator 不再持有；但仍通过 `context.sandbox` 存活，供 agent 流和后台任务使用
- **角色** —— 工具执行的文件系统 + shell 环境。不放 session 是因为 `onFinish` 从不读它

#### `ZapvolContext`

- **③ 诞生** —— `zapvolContextSchema.parse({ taskId, userId, sandbox, writer })`
- **③ 使用** —— execute 回调全程
- **④ 使用** —— 读取 `context.memorySandbox` 与 `context.subagentExecutions`
- **⑤ 释放** —— 随 session
- **角色** —— per-call 运行时环境（writer、sandbox、memory、subagent、team、todos、reminders）

#### `memorySandbox` + `compactionDeps`

- **③ 诞生** —— setup 过程中创建
- **③ 使用** —— `memorySandbox` 通过 context 传给 `runAgentLoop`；`compactionDeps`
  存 session 供后台任务（引擎从扁平参数内部构建自己的副本）
- **④ 使用** —— `memory.extract` 与 `compaction.summary` 后台任务消费
- **后台任务完成后释放**
- **角色** —— 跨会话记忆存储 + 压缩依赖包（`createModel` 工厂、`contextWindow`、`compactionModelId`）

#### `runResult` / agent stream / step compactor

- **③ 诞生** —— `runAgentLoop` 返回
- **③ 使用** —— 流合并进 writer，逐步耗尽
- **④ 快照** —— `afterTurnCheckpoint()` 对 compactor 末态做快照
- **④ 释放** —— `session.afterTurnCheckpoint = undefined` 执行的那一刻
- **角色** —— 最沉重的流对象图（stream buffer、compactor 状态、round fallbacks）。快照即释放范式是控制 GC 负担的关键

#### `afterTurnCheckpoint` 访问器

- **③ 诞生** —— `session.afterTurnCheckpoint = runResult.afterTurnCheckpoint`
- **④ 使用** —— 恰好调用一次
- **④ 释放** —— 调用后立即置 `undefined`
- **角色** —— 一个方法引用，不是完整 `runResult`。丢引用的瞬间整条流对象图都释放。由 module-level
  `createAfterTurnCheckpoint` 构造，闭包够不到 `runAgentLoop` 的 locals

#### 后台任务 (×4)

- **④ 诞生** —— 入队即 fire-and-forget
- **异步执行** —— BullMQ 模式在 worker 侧；inline fallback 在当前进程
- **Promise resolve 后释放**
- **角色** —— 不阻塞响应的后处理：round summary、扣除额度、索引 artifact、提取记忆

#### `scheduleTitle` Promise

- **③ 诞生** —— fire-and-forget
- **resolve 时使用** —— `.then` 直接写入 SSE writer
- **resolve 后释放** —— 可能在阶段 ⑤ 之后
- **角色** —— 并行生成任务标题。`.then` 回调通过 module-level `emitTitleWhenReady` 构造，闭包只捕获 `taskId` 与 `writer`

#### SSE resume buffer

- **⑤ 诞生** —— `consumeSseStream` 钩子
- **后续使用** —— 重连客户端的 `resumeStream(taskId)` 调用
- **Redis TTL 到期后释放**
- **角色** —— 出站 SSE 字节在 Redis Streams 上的分流，让中途断线的客户端能重连回放。server-only

---

## 闭包隔离与内存回收

三个范式合力让 per-request 对象图在请求结束后能及时 GC。核心原则：**物理隔离长寿闭包的捕获范围**。

| 范式                               | 应用点                                            | 效果                                                                 |
| ---------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------- |
| `ExecutionSession` 字段最小化      | Session 形状                                      | `onFinish` 读不到的东西一律放 `execute` 的局部 const（如 `sandbox`） |
| 活状态一次性快照、立即清访问器     | 阶段 ④ 的 `afterTurnCheckpoint`                   | 在阶段 ④ 开头就释放整条 `runResult` + stream + compactor 引用链      |
| 长寿闭包通过 module-level 工厂构造 | `emitTitleWhenReady`、`createAfterTurnCheckpoint` | 闭包作用域物理上看不到调用方函数的 locals                            |

inline 模式 JobQueue（desktop / dev
fallback）下，三者合力意味着：流结束、后台任务带着只引用各自必需字段的闭包入队之后，`ExecutionSession` 在 `onFinish`
返回瞬间就不可达，整条 `runResult` + step compactor + agent
stream + 消息历史随之一起丢弃。BullMQ 模式（生产服务器）下，后台任务闭包被立即丢弃（payload 序列化到 Redis、worker 重建 deps）——范式依然值得保留：它们便宜、可自说明、并且在部署模式变化时预防回归。

---

## Desktop 对照

Desktop 的 `agent-handler.ts` 与本文形状一致，只是去掉了 HTTP 相关的关注点：

| 关注点       | Server                       | Desktop                |
| ------------ | ---------------------------- | ---------------------- |
| 分布式锁     | Redis `SET NX`               | 不需要（单进程）       |
| 额度检查     | setup 前检查                 | 不需要                 |
| 可恢复 SSE   | Redis Streams buffer         | 不需要（IPC 一直存活） |
| Team 注册    | 首个启用 team 的任务延迟注册 | 不注册（无 team tier） |
| Job queue    | Redis 上的 BullMQ            | Inline fire-and-forget |
| Session 状态 | 具名 interface               | 几个 `let` 引用        |

阶段划分和三个闭包隔离范式完全一致 —— GC 自律在 desktop 侧同样关键，而且 inline 任务让保留成本最直观。

---

## 相关文档

- [Agent Engine](/docs/zh-cn/agent/agent-engine) —— ReAct 循环、子系统、架构映射
- [Context Compaction](/docs/zh-cn/agent/compaction) —— `checkpoint` 如何使用 + `endState` 三层 index 的持久化与还原
- [Streaming Architecture](/docs/zh-cn/agent/streaming) —— 可恢复 SSE 协议
- [Background Job Queue](/docs/zh-cn/agent/background-jobs) —— BullMQ vs inline，闭包语义
- [Agent Team](/docs/zh-cn/agent/agent-team) —— 基于注册表的服务查找范式
- [Memory System](/docs/zh-cn/agent/memory-system) —— Memory sandbox 生命周期 + `memory.extract` 任务
