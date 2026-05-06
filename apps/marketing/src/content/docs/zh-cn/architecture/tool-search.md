---
title: 工具搜索
description: 按需发现的延迟加载 MCP 工具 schema — 通过阈值门控的 activeTools 过滤，在连接大量 MCP 服务器时保持提示词精简
lang: zh-cn
order: 8
---

## 概述

当 Agent 连接到多个 MCP 服务器时，它们合起来的工具 schema 可能在用户的第一条消息发出之前，就已经吃掉了上下文窗口的相当一部分。一个满配的 Agent 挂上十几个 MCP 工具，**L2 工具指令层 (Tool
Instructions)** 轻松就能超过上下文窗口的 10%，挤占 L3 (记忆、对话、工具 I/O) 需要的预算。

`tool_search` 系统用**阈值门控的延迟加载 (threshold-gated deferral)** 来解决这个问题: MCP 工具的 schema 仍然注册在 AI
SDK 中，但通过 `activeTools` 过滤从每次发出的 API 请求里隐藏。模型只在提示词里看到一份压缩过的清单，通过调用
`tool_search` 来激活它真正需要的那些工具。

实现位置: `@zapvol/backend/src/agent/tool-discovery.ts` (池)、`@zapvol/backend/src/agent/tools/tool-search.tool.ts`
(工具)、`packages/backend/src/agent/agent-stream.ts` (`prepareStep` 接入点)。

---

## 为什么需要专门的机制

三个约束共同推出了这个设计:

1. **AI SDK 的注册是静态的** — `ToolSet` 一次性传入 agent factory。事后追加工具必须拆掉并重建整个模型调用栈。
2. **按步过滤几乎零成本** — Vercel AI SDK 的 `activeTools`
   参数在每次调用时接收一个名字列表，并从请求体里剥离未列出的 schema，无需重新注册。
3. **可发现性必须能熬过压缩**
   — 延迟工具清单是系统提示词 (L3) 的一部分，不在对话里，所以[压缩系统](/docs/zh-cn/architecture/compaction)不会在一轮对话中途把工具目录抹掉。

最终效果是一种**软门控 (soft-gated)** 的工具可见性模型 — 所有工具技术上都已注册，但每一步模型只能看见 `activeTools`
里的那些。

---

## 生命周期 (Lifecycle)

![工具搜索生命周期](/docs/images/tool-search-flow_zh.svg)

### 1. 阈值检查

在 `runAgentStream` 启动阶段，[任务编排器 (Task Orchestrator)](/docs/zh-cn/architecture/task-orchestration) 调用:

```typescript
const pool = createToolDiscovery(mcpTools, coreToolNames, agentConfig.contextWindow);
if (pool) context.toolDiscovery = pool;
```

`createToolDiscovery` 用 js-tiktoken (带字符数 /4 兜底) 估算 MCP schema 的 token 成本。当它**不超过
`contextWindow × 0.10`** 时直接返回 `null` — 整个功能完全惰性 (inert)，每个工具 schema 都照常发送到 API。只有当 MCP
schema 确实威胁到 L2 预算时，池才会被创建。

### 2. `prepareStep` 应用 `activeTools`

每次 LLM 调用都会经过 `agent-stream.ts` 中的 `prepareStep`。当池存在时:

```typescript
const pool = ctx.toolDiscovery;
const activeTools = pool?.active ? pool.getActiveToolNames() : undefined;
return {
  messages: applyCacheControl(preparedMessages, model),
  ...(hasIncompleteTodos && { toolChoice: "required" }),
  ...(activeTools && { activeTools }),
};
```

`getActiveToolNames()` 返回 `[...coreToolNames, "tool_search", ...discovered]` — AI
SDK 会从发出的请求中移除其余所有 schema。缓存列表只在 `pool.discover()` 追加新名字时才重建。

> `activeTools` 是 AI SDK 在 `prepareStep` 返回值里支持的字段之一——它只过滤不新增（工具集在 L1/L2 已固定）。完整的
> `prepareStep` 可覆盖字段与语义见 [AI SDK → prepareStep 语义](/docs/zh-cn/ai-sdk/prepare-step)。

### 3. 模型读取延迟清单

`tool_search` 的 `prompt()` 向 **L3 工具指令层** 注入一份目录:

```
### Deferred MCP Tools: `tool_search`

Some MCP tools are deferred to save context. Use `tool_search` to discover and activate them before use.

#### Available Deferred Tools

- `gmail_send_email`: Send an email via Gmail
- `gmail_list_messages`: List recent messages from a Gmail mailbox
- `linear_create_issue`: Create an issue in Linear
- ...
```

描述被截断到 80 字符，用于限定清单的总体规模。模型扫过目录后发起一次关键词查询。

### 4. `searchTools` 打分并发现

`tool_search.execute({ query, max_results })` 运行一个轻量评分器:

| 信号                          | 分值 |
| ----------------------------- | ---- |
| query token 命中完整 haystack | `+1` |
| query token 命中 name 本身    | `+2` |

分数前 `max_results` 条 (默认 5 条) 被返回，其名称追加到 `pool.discovered` (一个 `Set`)。缓存的 `activeTools`
列表失效，下一次 `prepareStep` 重新构建。

name 命中权重加倍，是因为 MCP 工具使用 `serverName_toolName` 约定 — 名字里命中 `gmail` 远比描述里出现 `gmail` 要有信号。

### 5. 下一步激活工具

在下一次 LLM 调用中，`activeTools` 已经包含新发现的工具名，因此 AI
SDK 会把它们的 schema 附加到请求里。模型直接调用 — 在当前轮次中，同一工具不需要再次 `tool_search`。

---

## 池状态与缓存

```typescript
interface ToolDiscoveryPool {
  readonly deferred: ReadonlyArray<DiscoverableToolEntry>;
  readonly discovered: ReadonlySet<string>;
  readonly coreToolNames: readonly string[];
  readonly active: boolean;
  discover(names: string[]): void;
  getActiveToolNames(): string[];
}
```

`getActiveToolNames()` 每个 LLM 步都会调用一次，但返回值通常不变 — 大多数步骤并不会调用
`tool_search`。实现缓存了完整数组，只在 `discover()` 真正新增名字时才置空:

```typescript
discover(names: string[]) {
  let changed = false;
  for (const n of names) {
    if (!discovered.has(n)) {
      discovered.add(n);
      changed = true;
    }
  }
  if (changed) cachedActiveNames = null;
}
```

基础列表 `[...coreToolNames, "tool_search"]` 在池创建时预计算，重新构建只需拼接 discovered 尾部。这一点很关键，因为
`prepareStep` 位于每次模型调用的热路径上。

---

## 临时性 (Ephemerality)

池状态只存活于一次 `runAgentStream` 调用内:

- **不**持久化到 task 记录。
- **不**跨轮次共享。同一 task 的下一轮 (新用户消息) 会创建一个全新的池。
- 由于历史中保留了先前的 `tool_call` / `tool_result`
  消息，给模型提供了明确的相关性信号，模型通常会在下一轮里自然地重新发现同样的工具。

这让整个子系统在持久层保持无状态 — 没有新的数据库字段、没有迁移、task 之间不会相互泄漏。

---

## 与相关系统的交互

| 系统                                                                 | 交互方式                                                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| [提示词系统 (Prompt System)](/docs/zh-cn/architecture/prompt-system) | L2 保持精简: 只序列化 activeTools 里的 schema；L3 一次性承载延迟清单。                      |
| [MCP](/docs/zh-cn/architecture/mcp)                                  | 所有 MCP 工具仍然正常注册；延迟加载只是共享 `ToolSet` 之上的视图层。                        |
| [压缩系统 (Compaction)](/docs/zh-cn/architecture/compaction)         | `tool_search` 定义了 `compact()`，只保留 `matchCount` + `matchNames`，丢弃 `matches` 内容。 |
| [Agent 引擎](/docs/zh-cn/architecture/agent-engine)                  | `prepareStep` 是唯一接入点 — agent-stream 其他代码完全不碰池。                              |
| [工具注册 (Tool Registry)](/docs/zh-cn/architecture/tools)           | `tool_search` 是一个普通 `ServerToolConfig`；未激活时 `createTools()` 返回 `{}`。           |

---

## 未激活时的行为

低于 10% 阈值时，`createToolDiscovery` 返回 `null`。`tool_search` 的 `createTools()` 返回 `{}`，`prompt()`
返回空字符串，所以:

- 不注册 `tool_search` 工具。
- L3 里不出现延迟清单。
- `prepareStep` 完全省略 `activeTools` — AI SDK 使用完整 `ToolSet`。

整个功能在不需要时对模型完全不可见。这让小 MCP 或不带 MCP 的 Agent 不受影响。

---

## 可调参数

| 调节项           | 位置                       | 默认值 | 说明                                                                 |
| ---------------- | -------------------------- | ------ | -------------------------------------------------------------------- |
| `thresholdRatio` | `createToolDiscovery` 参数 | `0.10` | 触发延迟加载的上下文窗口占比。调高 = 更少延迟、调低 = 更多延迟。     |
| `max_results`    | `tool_search` 输入参数     | `5`    | 单次查询返回条数上限。工具高度相关、模型需要一次性拿到更多时可调高。 |
| 描述截断 (80)    | `tool-search.tool.ts` 常量 | `80`   | 约束 L3 清单总体规模。只有当工具描述本身差异显著时才考虑调高。       |

大多数部署应保持默认 — 阈值足够保守，普通 Agent 永远不会激活池；又足够激进，重度 MCP 用户自动受益。
