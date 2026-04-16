---
title: 子代理
description: task 工具用于生成隔离的子代理 —— 支持并行子任务委派与用量追踪
lang: zh-cn
order: 14
---

## 概述

`task` 工具使代理能够**生成临时子代理**，这些子代理自主执行子任务并交付**结构化的文件 artifacts**。每个子代理被
**chroot** 到父 workspace 下属于自己的 `.tasks/{toolCallId}/`
目录中，**不**继承对话历史、运行时状态，也无法在该目录之外写入。这使得独立工作流既可以安全并行运行，又不会让编排线程的上下文膨胀。

该工具位于 `@zapvol/backend/src/agent/tools/task.tool.ts`。

---

## 架构

![task 子代理委派流程](/docs/images/task-subagent-flow_zh.svg)

### 委派流程

1. **生成** — 编排器调用 `task({ subagent_type, description, prompt })` 启动子代理
2. **Chroot** — `createScopedSandbox(parent, ".tasks/{toolCallId}")` 包裹父沙箱，子代理视角下根目录就是 `/`
3. **执行** — 子代理使用自有工具集、步数限制和专用 `TASK_PROMPT` 自主执行
4. **交付** — 子代理写入文件 artifacts 并调用 `complete({ summary, paths })`（停止工具）打包交付
5. **路径翻译** — `task` 工具提取 `complete` 调用，把 artifact 路径从子代理视角翻译回父 workspace 的绝对路径
6. **返回** — 编排器收到 `{ summary, artifacts[], skipped?, status, steps }`，可直接 `read_file` 任意 artifact

多个子代理可以在任务独立时**并行运行**。文件在 `.tasks/`
下持久存在于父任务沙箱的整个生命周期内 —— 编排器在后续任意步骤都可以重新读取它们。

### 上下文隔离

子代理接收一个**全新的 `ZapvolContext`**，仅继承环境数据，且 sandbox 被替换为 scoped 包装版本：

| 继承的内容                      | 未继承的内容                           |
| ------------------------------- | -------------------------------------- |
| `taskId`、`userId`              | 对话历史                               |
| Scoped `sandbox`（chroot 包装） | 真实父沙箱（只能拿到包装后的）         |
| `workspace = "/"`（虚拟根）     | 真实 workspace 路径                    |
| `timezone`                      | `todos`、`reminders`                   |
|                                 | `writer`（流式事件，仅父代理拥有通道） |
|                                 | `subagentDefs`（不支持嵌套）           |

由此带来的约束：

- 子代理无法向用户提问（`ask_user_question` 和 `confirm` 在 `SUBAGENT_EXCLUDED_TOOLS` 中被排除）
- 子代理无法生成更多子代理（`task` 同样被排除 —— 防止递归）
- 子代理无法在 `.tasks/{toolCallId}/` 之外读写（由 `createScopedSandbox` 强制隔离，不只是靠 prompt 约定）
- 子代理使用 `TASK_PROMPT` 系统提示词，而非 `MAIN_PROMPT` —— 通过 `agentFactory.create()` 的 `kind: "subagent"` 选择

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

工具的输入 schema 根据可用定义**动态构建**。`subagent_type` 是可用类型的枚举；`description` 是短标签， `prompt`
才是真正的委派内容：

```typescript
const dynamicTaskInputSchema = z.object({
  subagent_type: z
    .enum(agentTypes as [string, ...string[]])
    .describe(`The type of subagent to spawn. Available types:\n${descriptions}`),
  description: z.string().max(80).describe("Short label (3-7 words) for UI display and logs. Not the task itself."),
  prompt: z
    .string()
    .describe(
      "Self-contained task delegation. Must include goal, all required context (subagent has no conversation " +
        "history), expected output / file deliverables, and scope boundaries.",
    ),
});
```

`description` 和 `prompt` 是刻意拆开的：短标签用于 UI 任务卡标题和执行日志，`prompt`
则是子代理真正接收到的、作为第一条用户消息传入的完整委派文本。

---

## 输出结构

工具返回结构化的 `TaskOutput`：

```typescript
interface TaskOutput {
  summary: string; // 来自 complete({ summary }) —— 若子代理未调 complete 则回落到 stream.text
  artifacts: Artifact[]; // 由 complete 工具校验过的文件，路径已翻译回父 workspace
  skipped?: SkippedPath[]; // 子代理申报但 complete 校验失败的路径
  status: "completed" | "aborted" | "error";
  steps: number;
}

interface Artifact {
  path: string; // 父 workspace 下的绝对路径（如 /workspace/.tasks/abc/output/foo.md）
  size: number;
  fsType: "file" | "directory" | "symlink";
  modifiedAt?: string;
}
```

`task` 工具的 `compact()` 实现保留 `summary`、`status` 以及每个 artifact 的 path/size/fsType
—— 即便压缩之后，编排器也能继续解析并重新读取所有交付的文件。

---

## 执行流程

1. **验证** —— 按类型解析 `SubagentDefinition`；类型未知则抛出异常
2. **构建 scoped sandbox** —— `createScopedSandbox(ctx.sandbox, ".tasks/{toolCallId}")`
3. **创建 subContext** —— 全新的 `ZapvolContext`，sandbox 替换为 scoped 版本，`workspace = "/"`
4. **构建代理** —— `agentFactory.create({ kind: "subagent", ... })` 选择 `TASK_PROMPT` 与解析后的工具集
5. **流式传输** —— 以 `prompt` 字段作为单条用户消息传入 `subagent.stream()`
6. **转发输出** —— 每个 UI 数据块通过 `DataPartEvent.TOOL_STREAM` 转发到客户端，实现实时进度渲染
7. **提取 `complete` 调用** —— 遍历 `stream.steps` 找到最后一次 `complete` 工具的 call/result
8. **路径翻译** —— 把 artifact 路径从子代理视角（chroot 内）翻译回父 workspace 的绝对路径
9. **记录追踪** —— 将 `SubagentExecution` 记录推入 `context.subagentExecutions` 用于计费
10. **返回 `TaskOutput`** —— 编排器可立即对任意 artifact 调用 `read_file`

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

**良好的 `prompt`**：明确的目标、完整的上下文（子代理没有对话历史）、明确的文件交付物（子代理通过 `complete`
返回它们）、清晰的范围边界。

**不良的 `prompt`**：模糊的目标、引用"我们之前讨论的内容"（子代理看不到）、没有指定输出格式。

---

## 为什么走文件而非内联文本

早期版本的 `task` 把子代理的 `stream.text` 作为结果直接返回，带来两个问题：

1. **上下文膨胀** —— 子代理的长输出（报告、代码、分析）每次 `task` 调用后都会注入到编排器上下文里
2. **压缩易丢** —— 上下文压缩在丢弃这条 inline 结果后，交付物也就没了

当前设计把 _信号_ 和 _artifact_ 分开：编排器上下文里只承载 `summary` 和 path 指针；真正的交付物以文件形式存在
`.tasks/{toolCallId}/` 下，跟随父任务沙箱的生命周期持久化；编排器按需通过 `read_file` 拉回。这与 Claude
Code 的 Read/Write 工具如何让它在任意大的代码库上工作而不耗尽上下文是同一思路。
