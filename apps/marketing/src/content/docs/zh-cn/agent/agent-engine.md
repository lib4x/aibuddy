---
title: Agent Engine
description: ReAct 式 Agent 执行引擎概述 — 执行循环、状态机和子系统架构
lang: zh-cn
order: 2
---

## 概述

Agent 系统实现了一个 **ReAct 式执行循环**（Reason + Act）— 这是 LLM
Agent 架构中成熟的模式，模型在推理当前状态和通过工具调用采取行动之间交替进行。与无状态的聊天补全不同，Agent 在多轮工具调用之间维护持久上下文，随着对话增长自动压缩上下文，并将中间结果实时流式推送到客户端。

所有 Agent 逻辑位于 `@zapvol/backend/src/agent/`，在 web 服务端（通过 SSE — 默认 — 或 WebSocket，参见
[Streaming Architecture → 任务传输层](/docs/zh-cn/agent/streaming#任务传输层--sse默认vs-websocket可选)）和桌面应用（通过 IPC）上以完全相同的方式运行。平台边界不穿越 Agent
— 它完整地处于共享的 backend 层中。

### 子系统导航

Agent 引擎由多个子系统组成，每个子系统都有独立的文档页面：

| 子系统       | 描述                                                                                 | 详细文档                                        |
| ------------ | ------------------------------------------------------------------------------------ | ----------------------------------------------- |
| 沙箱         | 多提供商执行环境 — Node / Daytona / E2B + 能力过滤                                   | [沙箱 →](/docs/zh-cn/agent/sandbox)             |
| 提示词系统   | 四层提示词组装（策略 → 记忆 → 工具 → 环境）                                          | [提示词系统 →](/docs/zh-cn/agent/prompt-system) |
| 工具系统     | 自描述工具配置，含能力过滤、压缩钩子、动态 MCP 分发                                  | [工具系统 →](/docs/zh-cn/agent/tools)           |
| MCP 集成     | Model Context Protocol 运行时工具桥接 + 凭证作用域                                   | [MCP 集成 →](/docs/zh-cn/agent/mcp)             |
| 上下文压缩   | append-only raw 流 + rolling summary 投影 —— 轮末急切 fold、滞后读、in-loop 工具压缩 | [上下文压缩 →](/docs/zh-cn/agent/compaction)    |
| 记忆系统     | 跨会话持久记忆 — 显式保存 + 后台自动提取                                             | [记忆系统 →](/docs/zh-cn/agent/memory-system)   |
| 流式传输架构 | Data part 协议 + 双传输层（SSE 默认 / WebSocket 可选）+ Redis 支持的 SSE 续传        | [流式传输架构 →](/docs/zh-cn/agent/streaming)   |
| 任务规划     | write_todos 服务端不变量强制的规划工具                                               | [任务规划 →](/docs/zh-cn/agent/write-todos)     |
| Skill 加载   | view_skill(name, path?) 按需加载 SKILL.md / L3 资源，遵循 agentskills.io 规范        | [Skill 加载 →](/docs/zh-cn/agent/load-skill)    |
| 子代理       | task 工具生成隔离子代理，支持并行子任务委派                                          | [子代理 →](/docs/zh-cn/agent/task)              |
| Agent 团队   | 多代理协作 — 共享任务列表、成员通信、Team Card UI                                    | [Agent 团队 →](/docs/zh-cn/agent/agent-team)    |

后续章节按三组语义组织：**输入到模型的内容**（提示词、工具、MCP、Skills）、**状态管理**（记忆、压缩）、**输出**（流式架构）。

> **编排器层子系统** — [后台任务队列](/docs/zh-cn/agent/background-jobs)（流结束后的扣费、摘要、记忆提取）由
> [Task Orchestrator](/docs/zh-cn/agent/task-orchestration) 管理，不属于引擎。

Agent 系统与 [Harness 工程](/docs/zh-cn/harness-engineering/overview) 概念框架的映射关系，参见
[Agent 概览 → Agent 系统的架构映射](/docs/zh-cn/agent/overview#agent-系统的架构映射)。

---

## 引擎入口：`runAgentLoop`

![Agent 执行流程](/docs/images/agent-execution-flow_zh.svg)

引擎的唯一入口是 `runAgentLoop(params)`。调用方（server 的 [Task Orchestrator](/docs/zh-cn/agent/task-orchestration)
或 desktop 的 agent
handler）负责组装参数（消息历史、sandbox、MCP 工具等）和消费结果。引擎本身不触碰 DB、锁、额度或 SSE传输——它只做"拿到消息，跑 ReAct 循环，返回流"。

引擎内部四步：

1. **Turn 起手 prefix 构建** (`buildTurnInput`) —— 用 `pickReadAnchor` 选滞后读锚（保最近若干完成 turn 逐字），经
   `findSummaryAtOrBefore` 取该锚 at-or-before 的 rolling summary，拼出
   `[system + Task Context Σ + raw 窗口 + tail]`。输出 `ModelMessage[]`，不写任何状态 —— prefix 每轮从 raw +
   `task_compaction` 重建。
2. **构建 Agent** (`agentFactory.create`) — 组装 model + [四层系统提示词](/docs/zh-cn/agent/prompt-system) + 工具集 +
   `prepareStep` 回调。`prepareStep` 在每步 LLM 调用前执行:运行
   [in-loop step 压缩](/docs/zh-cn/agent/compaction)（最老优先换入已存工具压缩态 → drop →
   throw）、注入 reminders、设置 cache control。
3. **流式执行** (`agent.stream`) — Vercel AI SDK 的 `ToolLoopAgent`
   驱动 ReAct 循环：LLM 生成 → 工具执行 → 追加结果 → 继续生成，直到模型调用 `complete` 工具或达到步数上限。每步结束时
   `onStepFinish` 累积 token 用量。

4. **返回结果** —— `AgentLoopResult { agentStream, stepUsages }`，一个普通对象，调用方可丢掉 `runResult` 引用，让底层
   `StreamTextResult` + step runner 被 GC。没有跨 turn checkpoint —— 每轮从 raw + `task_compaction`
   重建 prefix，无压缩态需跨轮快照。

> **AI SDK 底层机制**：`prepareStep` 的消息引用语义、`onStepFinish` / `onFinish` 的双层触发、`stopWhen`
> 的默认值兜底等反直觉点，详见 [AI SDK → 运行生命周期](/docs/zh-cn/ai-sdk/lifecycle) 和
> [消息引用模型](/docs/zh-cn/ai-sdk/message-model)。

### 状态机

Agent 引擎通过 `context.writeTransient()` 广播状态事件，客户端 UI 据此渲染进度：

| 阶段       | 状态                              | 描述                        |
| ---------- | --------------------------------- | --------------------------- |
| ReAct 循环 | `generating` ⇄ `executing`        | LLM 推理 ↔ 工具执行（重复） |
| 终止       | `completed` / `error` / `aborted` | 最终状态                    |

`generating ⇄ executing` 循环是 ReAct 的核心 — LLM 在生成文本和调用工具之间交替，直到发出完成信号或达到步数上限。

> **注**：`agent_building` / `mcp_connecting` / `agent_running` 这些初始化状态由
> [Task Orchestrator](/docs/zh-cn/agent/task-orchestration) 的流构建阶段发射，不属于引擎内部。

---

## 四层提示词系统

![四层提示词系统](/docs/images/agent-prompt-layers_zh.svg)

系统提示词由四层组装而成，每层有独立的所有者、生命周期和 token 预算：

| 层                   | 内容                                                  | Token 预算            |
| -------------------- | ----------------------------------------------------- | --------------------- |
| **L1 — 系统策略**    | Agent 角色、策略优先级（P0–P3）、工作流规则、输出标准 | 固定 ~1,500–3,000     |
| **L2 — 记忆/上下文** | 消息历史 + 轮次压缩摘要                               | 弹性 — 由压缩系统管理 |
| **L3 — 工具指令**    | 各工具使用指南、技能元数据、MCP 工具 schema           | 与工具数成正比        |
| **L4 — 环境**        | 工作区路径、沙箱能力、时区、项目元数据                | 小量固定 < 500        |

L3 动态组装 — 添加新工具自动将其使用指南包含在提示词中。详见[提示词系统](/docs/zh-cn/agent/prompt-system)了解组装管线、缓存控制策略和 token 预算细节。

---

## 工具注册表

工具系统围绕 **注册表模式** 构建，使用自描述配置。每个 `ServerToolConfig`
将工具创建、提示词生成、输出压缩和客户端流裁剪封装在单个对象中。工具在启动时通过 `initToolRegistry()` 注册。

核心能力：

- **工具组** — 单个配置产出多个命名工具（如 filesystem → 6 个工具）
- **能力过滤** — 工具声明所需沙箱能力；不可用工具被静默排除
- **动态 MCP 分发** — 运行时发现的 `mcp_*` 工具通过 Proxy 陷阱路由压缩

详见[工具](/docs/zh-cn/agent/tools)了解完整接口、工具分类、压缩钩子和新工具添加指南。

---

## MCP 集成

[Model Context Protocol](https://modelcontextprotocol.io/)
服务器在运行时为 Agent 扩展第三方工具 — 无需代码部署。MCP 工具提供者将外部工具 schema 桥接到 Vercel AI SDK
ToolSet 中，使其可被 LLM 像内置工具一样调用：

1. **注册** — 用户通过 UI 配置 MCP 服务器（服务器名称、传输方式：stdio/SSE/HTTP、可选的加密凭证）
2. **发现** — Agent 启动时，提供者连接到每个已注册的服务器并枚举可用工具及其 JSON schema
3. **凭证注入** — 加密凭证（通过 `KeyEncryption` 基础设施接口存储）在连接时解密并注入传输头
4. **工具桥接** — 发现的 MCP 工具与内置工具合并到 AI SDK ToolSet 中，使用 `mcp_` 名称前缀避免冲突
5. **透明执行** — LLM 以与内置工具相同的方式调用 MCP 工具；提供者处理传输、序列化和错误映射

两种凭证作用域控制可见性：

| 作用域     | 存储                              | 可见范围         |
| ---------- | --------------------------------- | ---------------- |
| **平台级** | 专用凭证表，由管理员管理          | 平台上的所有用户 |
| **用户级** | 加密内联在用户的 MCP 服务器记录中 | 仅所有者         |

---

## Skills 集成

Skills 通过 **渐进式披露**
模型扩展 Agent 的领域知识：Agent 在系统提示词中看到所有可用技能的轻量 L1 元数据（名称 + 描述，每个约 100 token），并通过
`view_skill(name, path?)`
工具按需加载完整 L2 指令（path 缺省）或 L3 资源文件（path 存在）。这使基线提示词保持精简，同时使任意深度的知识在需要时可用。

完整规范参见 [Agent Skills 概述](/docs/zh-cn/agent-skills/overview)。

---

## 记忆系统

Agent 通过 **Memory Sandbox**（独立于 task sandbox 的持久实例）维护跨会话记忆。记忆以 `.md` 文件 + YAML
frontmatter 存储在 `~/zapvol-sandbox/.memory/{userId}/`，通过 `ISandbox` 接口操作。

**双通道写入（互斥）：**

- **显式** — Agent 调用 `save_memory` 工具（用户说"记住这个"、纠正做法时）
- **自动** — `onFinish` 回调中 fire-and-forget 调用 `extractMemories()`，用轻量模型分析最近对话

**读取注入：**

- **启动时** — `MEMORY.md` 索引注入 system prompt（L2 记忆层）
- **运行时** — Agent 调用 `recall_memory` 工具按关键词搜索

四种记忆类型：`user`（偏好/角色）、`feedback`（纠正/确认）、`project`（项目上下文）、`reference`（外部资源）。详见[记忆系统](/docs/zh-cn/agent/memory-system)了解存储架构、工具参数、提取流程和安全机制。

---

## 上下文压缩

20 步的 Agent 运行很容易达到 100K+ token。消息流（`task_message`）始终**纯 raw、只追加**
—— 永不改写。所有压缩态都活在从它计算出的投影里，所以被压掉的内容永不丢失（可经 `view_turn`
取回）。两套机制对应上下文增长的两种方式：

- **跨 turn —— rolling summary。** 每个 turn 末，一个异步 job 把刚完成的 turn 折进累积的 rolling
  summary 行（`task_compaction`）。读路径保最近若干完成 turn raw，把更早的历史渲染成 `## Task Context`
  块 —— 近因保护住在读，不在 fold。
- **in-loop —— 单个巨型 turn。** 单个 turn 自己撑过预算时，`prepareStep` 的 step
  runner 从 raw 重投影，仅在压力下逐级升级：

| Phase | 操作                                                | 开销                 |
| ----- | --------------------------------------------------- | -------------------- |
| 0     | `≤ trigger` → 原样透传 raw                          | 无                   |
| 1     | 最老优先换入已存工具压缩态（到 `stop`），保最近 raw | O(1) — 已 precompute |
| 2     | 最小 `dropTools` 兜底（最旧 tool → 占位符）         | O(1) — 无 LLM        |
| 3     | 向主循环抛 `ContextLengthError`                     | 终态                 |

唯一调 LLM 的工作是 `onToolCallFinish`
上的急切单工具预压，不在关键路径；runner 本身只读确定性的已存态，所以 prefix 字节稳定、对 cache 友好。详见[上下文压缩](/docs/zh-cn/agent/compaction)了解三条铁律、fold 契约、BUFFER
hysteresis 与取回。

---

## 流式架构

Vercel AI SDK 的标准流式协议通过自定义 **data
part 事件**（`agent-init`、`agent-state`、`notification`、`title-update`、`tool-stream`）扩展，在内容流旁边携带 Agent 元数据。

对于长时间运行的 Agent 任务，**Redis 支持的可恢复 SSE**
协议确保客户端可以重连并接收完整历史重放，无需重新执行。每个监听器维护一个序列化的 Promise 链保证严格 FIFO 交付。

详见[流式架构](/docs/zh-cn/agent/streaming)了解 data part 协议、可恢复 SSE 机制和 Promise 链排序保证。
