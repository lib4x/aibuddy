---
title: task 工具（子代理）
description: 子代理生成 —— 用于并行子任务委派的隔离子代理，支持用量追踪
lang: zh-cn
order: 10
---

## 概述

`task`
工具使代理能够**生成临时子代理**，这些子代理自主执行子任务并返回单一结果。每个子代理完全隔离 —— 它继承沙箱和工作区，但不继承对话历史或运行时状态。这使得独立工作流的并行执行成为可能。

该工具目前处于**实验阶段**，位于 `@zapvol/backend/src/agent/tools/task.tool.ts`。

---

## 架构

![task 子代理委派流程](/docs/images/task-subagent-flow_zh.svg)

### 委派流程

1. **生成** — 编排器调用 `task(type, description, instructions)` 启动子代理
2. **执行** — 子代理使用自有工具集和步数限制自主执行
3. **返回** — 子代理生成单个 `{ result }` 字符串
4. **整合** — 编排器将子代理结果综合到主线程中

多个子代理可以在任务独立时**并行运行**。

### 上下文隔离

子代理接收一个**全新的 `ZapvolContext`**，仅继承环境数据：

| 继承的内容              | 未继承的内容                 |
| ----------------------- | ---------------------------- |
| `taskId`、`userId`      | 对话历史                     |
| `sandbox` 实例          | `todos`、`reminders`         |
| `workspace`、`timezone` | `writer`（流式事件）         |
|                         | `subagentDefs`（不支持嵌套） |

这意味着子代理无法向用户提问，无法查看之前的对话，也无法生成自己的子代理。

---

## SubagentDefinition

子代理类型由**业务层解析**，来源于数据库代理记录和层级配置，然后注入到 `ZapvolContext.subagentDefs`
中。工具在运行时读取这些定义。

每个定义包含 `agentFactory.create()` 所需的全部信息：

| 字段             | 用途                                                     |
| ---------------- | -------------------------------------------------------- |
| `type`           | 用作枚举值的标识符（如 "general"、"research"、"coding"） |
| `description`    | 人类可读的描述 —— LLM 用它来选择生成哪个子代理           |
| `modelId`        | 该子代理解析后的模型（来自层级配置）                     |
| `maxSteps`       | 步数限制                                                 |
| `stopConditions` | 停止条件                                                 |
| `toolKeys`       | 该子代理可用的工具                                       |
| `instructions`   | 代理专属指令（来自数据库）                               |

如果没有注入 `subagentDefs`，则 `task` 工具不会被注册 —— LLM 永远看不到它。

---

## 动态 Schema

工具的输入 schema 根据可用定义**动态构建**。`subagent_type` 参数会成为包含描述的可用类型枚举：

```typescript
const dynamicTaskInputSchema = z.object({
  subagent_type: z
    .enum(agentTypes as [string, ...string[]])
    .describe(`The type of subagent to spawn. Available types:\n${descriptions}`),
  description: z.string().describe("A clear, unambiguous task description that can be fully delegated"),
  instructions: z.string().optional().describe("Optional additional instructions or constraints"),
});
```

这为 LLM 提供了一个带有描述信息的、类型化的子代理类型菜单。

---

## 执行流程

1. **验证** —— 按类型解析 `SubagentDefinition`；如果类型未知则抛出异常
2. **创建上下文** —— 创建包含继承环境的全新 `ZapvolContext`
3. **构建代理** —— 使用定义中的模型、工具和指令调用 `agentFactory.create()`
4. **流式传输** —— 以单条用户消息的形式将委派内容传入 `subagent.stream()`
5. **转发输出** —— 每个 UI 数据块通过 `DataPartEvent.TOOL_STREAM` 转发到客户端，实现实时进度渲染
6. **收集结果** —— 汇总最终文本、用量和步数
7. **记录追踪** —— 将 `SubagentExecution` 记录推入 `context.subagentExecutions` 用于计费

### 用量追踪

每次子代理运行都会记录为一个 `SubagentExecution`：

| 字段                        | 用途                                    |
| --------------------------- | --------------------------------------- |
| `def`                       | 使用了哪个子代理定义                    |
| `toolCallId`                | 关联到父工具调用                        |
| `steps`                     | 子代理执行了多少个 LLM 步骤             |
| `usage`                     | token 消耗量（输入 + 输出）             |
| `status`                    | `"completed"` / `"error"` / `"aborted"` |
| `startedAt` / `completedAt` | 耗时测量                                |

业务层使用这些记录进行额度计费 —— 子代理的 token 消耗计入父任务的用量。

---

## 委派指南

工具的提示词包含了编写有效委派的结构化指南：

**何时委派**：复杂的多步骤任务、可从并行化中获益的独立工作、会导致编排线程膨胀的大量推理。

**何时不应委派**：琐碎任务（仅需几次工具调用）、不会降低复杂度的任务、或拆分只会增加延迟而无实际收益的场景。

**良好的委派**：明确的目标、完整的上下文（子代理没有对话历史）、明确的输出格式、清晰的范围边界。

**不良的委派**：模糊的目标、引用"我们之前讨论的内容"（子代理看不到）、没有指定输出格式。
