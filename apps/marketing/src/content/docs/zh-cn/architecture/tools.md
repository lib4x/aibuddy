---
title: 工具系统
description: 自描述的工具配置，支持能力过滤、压缩钩子、动态 MCP 分发，以及新增工具指南
lang: zh-cn
order: 6
---

## 概述

工具系统围绕**注册表模式**构建，每个工具（或工具组）都由一个 `ServerToolConfig`
来描述。这个单一配置封装了系统所需的一切：如何创建 AI
SDK 工具定义、如何在提示词中描述该工具、如何压缩其输出以进行上下文管理，以及如何精简其输出以用于客户端流。

所有工具逻辑位于 `@zapvol/backend/src/agent/tools/`。注册表本身位于 `tools/index.ts`。

---

## ServerToolConfig 接口

```typescript
export interface ServerToolConfig {
  name: string;
  requiredCapabilities?: (keyof SandboxCapabilities)[];

  createTools(context: ZapvolContext): Promise<ToolSet>; // 生成 AI SDK 工具定义
  prompt(context: ZapvolContext): Promise<string>; // 生成 L3 使用指导文本
  compact?(toolName: string, input, output, hint): CompactResult; // 用于上下文管理的压缩
  toClientOutput?(toolName: string, output): unknown; // 精简客户端流输出
}
```

| 方法               | 调用时机         | 用途                                                    |
| ------------------ | ---------------- | ------------------------------------------------------- |
| `createTools()`    | Agent 启动时     | 返回包含 Zod schema 和 `execute` 函数的 AI SDK 工具定义 |
| `prompt()`         | 提示词组装（L3） | 返回包含在系统提示词中的使用指导文本                    |
| `compact()`        | 压缩 Tier 1      | 领域特定的输出压缩 — 保留语义结构                       |
| `toClientOutput()` | 流输出时         | 精简冗长的工具输出以用于客户端 UI（减小负载大小）       |

---

## 注册

工具在应用启动时通过 `initToolRegistry()` 进行注册，该函数对每个工具调用 `toolRegistry.register()`，并通过
`toolRegistry.registerNameMappings()` 将各个工具名称映射回其配置键。此映射由 `toolRegistry.getConfigByName()`
使用，将压缩、输出精简和提示词调用路由到正确的配置。

---

## 工具分类

### 流程控制

管理 Agent 执行流程的核心工具：

| 工具                | 用途                                                                       |
| ------------------- | -------------------------------------------------------------------------- |
| `ask_user_question` | 暂停执行并请求用户输入                                                     |
| `complete`          | 发出任务完成信号并停止 Agent 循环                                          |
| `confirm`           | 在继续之前请求用户明确确认                                                 |
| `write_todos`       | 创建和管理规划待办列表（[详细文档](/docs/zh-cn/architecture/write-todos)） |

### 系统

与沙箱交互的环境能力工具：

| 工具                 | 用途                                                                          |
| -------------------- | ----------------------------------------------------------------------------- |
| `filesystem`（组）   | `ls`、`read_file`、`write_file`、`edit_file`、`glob`、`grep` — 完整的文件操作 |
| `execute`            | 在沙箱中执行 Shell 命令                                                       |
| `tavily_search`      | 通过 Tavily API 进行网络搜索                                                  |
| `exa_people_search`  | 通过 Exa API 进行人物搜索                                                     |
| `exa_company_search` | 通过 Exa API 进行企业搜索                                                     |
| `tool_search`        | 按需发现并激活延迟加载的 MCP 工具（[详见下文](#工具搜索)）                    |

### 高级

更高层次的推理和编排工具：

| 工具           | 用途                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| `reflect`      | 内部推理步骤 — 让模型在不产生用户可见输出的情况下进行思考                                              |
| `task`         | 子 Agent 派生（实验性） — 将子任务委派给专门的 Agent                                                   |
| `load_skill`   | 按需从技能注册表加载完整的 L2 技能指令                                                                 |
| `memory`（组） | `save_memory` + `recall_memory` — 跨会话持久记忆（[详细文档](/docs/zh-cn/architecture/memory-system)） |

---

## 能力过滤

并非所有沙箱都支持所有操作。每个工具配置通过 `requiredCapabilities`
声明其所需的能力。在 Agent 启动时，注册表会检查所有必需的能力标志是否满足 — 不满足要求的工具会被静默排除。

此过滤对 LLM 是透明的 — 它永远看不到无法使用的工具，从而消除了"工具不可用"的运行时错误。例如，一个没有文件系统访问权限的云沙箱将不会暴露文件系统工具。

---

## 压缩钩子

每个工具可以定义一个 `compact()` 方法，用于在 [Tier 1 压缩](/docs/zh-cn/architecture/compaction)
期间进行领域特定的压缩。这有意设计为*非通用*的 — 在 JSON 键中间截断会产生无效输出，从而使 LLM 产生混淆。相反，每个工具了解自身的输出结构：

| 工具            | 压缩策略                                                     |
| --------------- | ------------------------------------------------------------ |
| `read_file`     | 保留前/后 N 行，中间替换为 `[... {count} lines omitted ...]` |
| `write_file`    | 压缩写入的内容值，保留文件路径、大小和操作元数据             |
| `grep`          | 从每个文件中采样代表性匹配项，追加 `{total} total matches`   |
| `execute`       | 将 stdout/stderr 截断至 token 预算，始终保留退出码           |
| `save_memory`   | 保留 saved 标记和 message，去掉完整内容                      |
| `recall_memory` | 保留 memoryCount 和 message，去掉完整记忆内容                |
| MCP 工具        | 通过 Proxy 回退进行通用 JSON 值截断（保留键，缩短值）        |

### 完整数据卸载

在压缩之前，完整的工具输入/输出会被卸载到外部存储（Cloudflare
R2 或本地文件系统）。压缩后的输出中包含引用路径，以便 Agent 在后续需要时可以通过 `read_file` 检索原始数据：

```
_compacted: "Content has been compacted. Full data saved to: /offload/tc_1.json. Use read_file to retrieve if needed."
```

---

## 动态 MCP 工具分发

MCP 工具在运行时被发现 — 它们的名称（`${serverName}_${toolName}`）在注册时是未知的。压缩器注册表使用
**Proxy 陷阱**将未知工具名回退到 MCP 压缩器：

```typescript
return new Proxy(staticCompactors, {
  get(target, prop: string) {
    if (prop in target) return target[prop];
    // 非核心工具 → MCP 工具（以 serverName_toolName 命名）
    return (input, output, hint) => mcpCompact(prop, input, output, hint);
  },
});
```

这使压缩系统保持可扩展性，而无需 MCP 服务器注册自定义压缩器。

---

## 工具搜索

当连接的 MCP 服务器较多时，其工具 schema 的总和可能占据上下文窗口的相当比例。`tool_search`
系统通过延迟加载 MCP 工具 schema 来节省 token，利用 Vercel AI SDK 的 `activeTools`
过滤机制控制每一步中模型可见的工具集。

### 工作原理

1. **阈值检测** — Agent 启动时估算 MCP 工具 schema 的总 token 数。若超过模型上下文窗口的 10%，则创建 `ToolDiscoveryPool`
   并激活延迟加载。

2. **activeTools 过滤** — 在 `prepareStep` 中，仅将核心工具 + `tool_search` + 已发现的工具列入 `activeTools`。AI
   SDK 会从 API 请求中移除未列出的工具 schema，节省 token。

3. **发现** — 模型在系统提示词中看到所有延迟工具的名称和简短描述。通过关键词调用 `tool_search`
   来发现相关工具，匹配的工具被加入已发现集合。

4. **激活** — 下一轮 LLM 调用时，`prepareStep` 将新发现的工具纳入 `activeTools`，模型即可正常调用。

### 架构

```
Agent 构建: ToolSet = { ...coreTools, tool_search, ...allMcpTools }
                                                      ↑ 全部存在但被过滤

prepareStep（每次 LLM 调用）:
  activeTools = [...coreToolNames, "tool_search", ...discovered]
  → 仅这些工具的 schema 被发送到 API

tool_search.execute({ query: "gmail" }):
  → 匹配延迟工具 → pool.discover(matchedNames)
  → 下一步 prepareStep 包含新发现的工具
```

### 核心组件

| 组件                | 位置                              | 用途                                  |
| ------------------- | --------------------------------- | ------------------------------------- |
| `ToolDiscoveryPool` | `agent/tool-discovery.ts`         | 有状态的池，跟踪延迟和已发现的工具    |
| `tool_search` 工具  | `agent/tools/tool-search.tool.ts` | 基于关键词的工具发现 ServerToolConfig |
| `prepareStep`       | `agent/agent-stream.ts`           | 根据池状态返回 `activeTools`          |
| 池创建              | `task-orchestrator.ts`            | MCP 连接后，超过阈值时创建池          |

### 未激活时的行为

低于 10% 阈值时，`createToolDiscovery` 返回 `null`，`tool_search` 的 `createTools()` 返回 `{}`。不进行 `activeTools`
过滤 — 所有工具正常可见。当不需要时，该功能完全透明。

---

## 添加新工具

要向 Agent 系统添加新工具：

1. **创建工具配置** — `@zapvol/backend/src/agent/tools/{name}.tool.ts`

```typescript
export const myToolServerConfig: ServerToolConfig = {
  name: "my_tool",
  requiredCapabilities: ["execute"], // 可选 — 如果不需要沙箱功能则省略

  async createTools(context: ZapvolContext): Promise<ToolSet> {
    return {
      my_tool: tool({
        description: "What this tool does",
        parameters: z.object({
          /* ... */
        }),
        execute: async (input) => {
          /* ... */
        },
      }),
    };
  },

  async prompt(context: ZapvolContext): Promise<string> {
    return "## my_tool\nUsage guidance for the LLM...";
  },

  compact(toolName, input, output, hint) {
    // 领域特定的压缩 — 返回 { input?, output? } 或 undefined
  },

  toClientOutput(toolName, output) {
    // 精简客户端流输出
  },
};
```

2. **注册** — 将 `toolRegistry.register(myToolServerConfig)` 添加到 `init-tools.ts`。

3. **加入工具键列表** — 添加到 `ALL_TOOL_KEYS` 或 Agent 的工具键列表中。

该工具将自动纳入能力过滤、提示词组装（L3）、压缩和客户端流输出精简。
