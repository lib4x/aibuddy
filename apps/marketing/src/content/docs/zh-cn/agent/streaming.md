---
title: 流式传输架构
description: 数据分片协议、传输无关的 StreamWriter，以及基于 Redis 的可恢复 SSE 与 Promise 链有序性保证
lang: zh-cn
order: 11
---

## 概述

Agent 在执行过程中会产生连续的输出流——文本 token、工具调用结果、状态转换、通知和元数据。该流必须通过可能不稳定的网络连接可靠地传递给客户端，并且必须在 Web（SSE）和桌面端（IPC）两种平台上表现一致。

流式传输架构分为四层：

1. **StreamWriter** — 传输无关的事件输出接口
2. **数据分片协议** — 与 AI SDK 内容复用的自定义事件
3. **任务传输层** — SSE（默认）或 WebSocket 可选方案，两条路径承载相同的帧格式
4. **可恢复 SSE** — 基于 Redis 的流恢复机制，仅 SSE 路径

---

## StreamWriter 接口

后端 Agent 通过传输无关的 `StreamWriter` 接口写入事件。业务层注入具体实现：

```typescript
export interface StreamWriter {
  write(event: { type: `data-${string}`; data: unknown; transient?: boolean }): void;
}
```

| 平台              | 实现方式                                                                         |
| ----------------- | -------------------------------------------------------------------------------- |
| Web — SSE（默认） | 封装 `createUIMessageStream({ execute })` 返回的 `UIMessageStreamWriter`         |
| Web — WebSocket   | 同一个 `UIMessageStreamWriter`；帧经 `wsRoom.send(connectionId, ...)` 点对点回推 |
| Chat 广播         | `wsRoom.broadcast()` 做房间级扇出（仅文本 delta，chat service 专用）             |
| 桌面端 (IPC)      | 封装 Electron IPC send                                                           |

事件分为 **持久化**（通过 `context.write()` 存储在消息历史中）和 **瞬时**（通过 `context.writeTransient()`
仅展示但不持久化）两类。状态转换和通知通常是瞬时的；工具结果和文本内容是持久化的。

---

## 数据分片协议

Vercel AI SDK 定义了用于文本和工具调用分片的标准流式协议。Zapvol 通过自定义的 **数据分片事件**
对其进行扩展，在内容流旁边传递 Agent 特有的元数据：

| 事件           | 载荷                             | 用途                                     |
| -------------- | -------------------------------- | ---------------------------------------- |
| `agent-init`   | Agent 配置、沙箱元数据、模型信息 | 在首个 token 之前初始化客户端 Agent 状态 |
| `agent-state`  | `AgentStateKey` 枚举值           | 驱动 UI 进度指示器的状态转换             |
| `notification` | 消息字符串 + 严重级别            | 将 Agent 生成的通知以 toast 消息形式展示 |
| `title-update` | 自动生成的标题字符串             | 无需单独 API 调用即可更新任务标题        |
| `tool-stream`  | stdout/stderr 行分片             | 实时流式输出工具执行结果（如构建日志）   |

所有事件与内容复用同一个 SSE 流，确保单个连接承载所有 Agent 到客户端的通信。

### 状态转换事件

`toUIMessageStream()` 函数将 AI SDK 流分片映射为状态事件：`start` → generating，`start-step` → executing，`finish` →
completed，`error` → error，`abort` → aborted。每次转换都作为瞬时的 `agent-state` 事件广播。

### 消息元数据

`messageMetadata` 回调将计时和用量数据附加到流消息上：

| 字段              | 设置时机                 | 用途                          |
| ----------------- | ------------------------ | ----------------------------- |
| `streamCreatedAt` | 流开始时                 | 延迟测量基准                  |
| `firstTokenAt`    | 首个文本/推理/工具调用时 | 首 token 时间指标             |
| `completedAt`     | 流结束时                 | 总执行时长                    |
| `totalUsage`      | 流结束时                 | Token 用量统计（输入 + 输出） |
| `finishReason`    | 流结束时                 | Agent 停止的原因              |

---

## 任务传输层 — SSE（默认）vs WebSocket（可选）

![SSE vs WebSocket 传输](/docs/images/task-transport-sse-vs-ws_zh.svg)

编排器暴露**一套流核心**（`buildUiStream`）加**两层传输包装**：

| 包装层      | 入口                               | 客户端经由                                            | 线上格式                                                                  |
| ----------- | ---------------------------------- | ----------------------------------------------------- | ------------------------------------------------------------------------- |
| `execute`   | `POST /api/tasks/:id/messages`     | `DefaultChatTransport` 搭标准 `fetch`                 | SSE 帧 `data: <UIMessageChunk JSON>\n\n`                                  |
| `executeWs` | `/ws` 上收到的 `task:stream:start` | `DefaultChatTransport` 搭 `createWsFetch()` 合成 body | WS text 帧 `{ type: "task:stream:frame", taskId, frame: UIMessageChunk }` |

**关键性质 — 格式等价**：两条路径上 `toUIMessageStream()` 产出的 `UIMessageChunk` JSON 完全相同。SSE 加 `data:`
前缀，WS 外包一层信封。agent engine、writer、`useChat` 消费端对传输层完全无感。

### 怎么选

| 因素     | SSE                                            | WebSocket                                                                                               |
| -------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 默认启用 | 是：除非设置 `VITE_TASK_WS_TRANSPORT=1`        | 主动开启                                                                                                |
| 断连续传 | 是：Redis `streamContext.saveStream`（见下节） | 否：重连走 DB 历史，在途帧丢失                                                                          |
| 连接模型 | 每次任务一个 HTTP 请求                         | 一条长连接，和 chat、未来功能共享                                                                       |
| 桌面端   | 不适用 —— 桌面走 IPC                           | 不适用 —— `customFetch` 会绕过 WS 分支                                                                  |
| 多进程   | Redis Streams 做 resume                        | `wsRoom` 的 Redis Pub/Sub 用于 chat 广播；任务帧经 `wsRoom.send(connectionId)` 点对点回推，不过 Pub/Sub |

SSE 仍是推荐默认，因为它支持续传。WebSocket 适合将来的双向能力（更廉价的 abort 往返、实时光标提示、与 chat/presence 共用 socket），以及 SSE 被代理拦截的环境。

### Abort 流程（两条路径语义一致）

客户端 Stop 按钮始终走 `POST /api/tasks/:id/abort`。该 handler 调用 `taskOrchestrator.abort`，顺序执行两步：

1. `taskService.abort(userId, taskId)` —— 校验归属 + 置 `isActive=false`。未授权调用抛错。
2. `abortManager.abort(taskId)` —— 触发 `runAgentStream` 持有的 `AbortSignal`，LLM 在下一个 await 点被打断。

WS 的 `task:stream:abort` 走同一个 orchestrator 方法，所以两条路径 Stop 行为完全一致。（客户端侧，useChat 内部 signal
abort 只会断开本地消费端，**不会**向服务端发 abort —— 匹配 SSE 断 HTTP 时的行为。）

---

## 可恢复 SSE（基于 Redis）

长时间运行的 Agent 任务（可能持续数分钟）期间发生网络中断，通常需要重新执行。Zapvol 通过基于 Redis 的 **可恢复流协议**
解决了这一问题：

![可恢复 SSE](/docs/images/agent-resumable-sse_zh.svg)

### 三阶段协议

**第一阶段 — 正常流式传输**：写入器将每个分片追加到 Redis 流键，并发布到监听器通道。客户端实时接收分片。

**第二阶段 — 网络中断**：写入器继续向 Redis 追加分片。客户端已断开连接，但不会丢失数据——Redis 缓冲了所有内容。

**第三阶段 — 客户端重连**：客户端发送携带流 ID 的恢复请求。服务端从 Redis 重放完整历史记录，然后切换到实时流式传输。从客户端的视角来看，流从未中断过。

### 有序性保证

该设计最关键的方面是严格有序。每个监听器维护自己的
**Promise 链**——每次写入（无论是历史重放还是实时分片）都通过该链串行化执行：

```typescript
for (const listener of state.listeners) {
  listener.chain = listener.chain.then(() => publisher.publish(listener.channel, value));
}
```

这确保了
**严格 FIFO 交付**，无需序列号或去重逻辑。历史重放和实时分片流经同一条链，因此重连的客户端看到的是一个不间断的流。

### 流生命周期

| 操作     | Redis 命令             | 用途                 |
| -------- | ---------------------- | -------------------- |
| 追加分片 | `APPEND` 到流键        | 为重放缓冲数据       |
| 实时传递 | `PUBLISH` 到监听器通道 | 推送给已连接的客户端 |
| 恢复请求 | `GET` 完整历史         | 重放所有已缓冲的分片 |
| 完成     | `SET status = "done"`  | 标记流结束           |
| 清理     | 键过期（TTL）          | 自动资源回收         |
