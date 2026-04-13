---
title: 记忆系统
description: 基于 Sandbox 文件系统的跨会话持久记忆 — 自动提取、显式保存、智能召回
lang: zh-cn
order: 5
---

## 概述

Zapvol 的记忆系统让 AI Agent 能跨对话持久化知识 — 用户偏好、项目上下文、过去的纠正。记忆以 `.md` 文件存储在独立的 Memory
Sandbox 中，通过 `ISandbox` 接口操作，Web 和 Desktop 共享同一套逻辑。

![Memory Architecture](/docs/images/memory-architecture_zh.svg)

## 架构总览

| 层级   | 名称           | 持久性          | 作用域     | 状态       |
| ------ | -------------- | --------------- | ---------- | ---------- |
| 第一层 | Auto-Memory    | 跨会话持久      | 按用户隔离 | **已实现** |
| 第二层 | Session Memory | 会话内          | 当前对话   | 计划中     |
| 第三层 | Team Memory    | 跨会话 + 跨用户 | 按项目隔离 | 计划中     |

## 存储架构

当前 task sandbox 是 per-task 的（`~/zapvol-sandbox/{taskId}/`），但记忆需要跨对话持久化。解决方案：**Memory Sandbox**
— 独立于 task sandbox 的持久实例。

```
~/zapvol-sandbox/
  ├── {taskId-1}/              # 临时：Task sandbox
  ├── {taskId-2}/              # 临时：Task sandbox
  └── .memory/                 # 持久：Memory sandbox 根目录
      ├── {userId-A}/          # 用户 A 的私有记忆
      │   ├── MEMORY.md        # 索引文件（200 行 / 25KB 上限）
      │   ├── feedback_testing.md
      │   ├── user_role.md
      │   └── project_release.md
      └── team/{projectId}/    # 团队共享记忆（计划中）
```

Memory Sandbox 通过 `getMemoryWorkspace(userId)` 解析路径，使用 `NodeSandbox` 的 workspace 参数绕过 per-task 隔离：

```typescript
const memorySandbox = new NodeSandbox(undefined, getMemoryWorkspace(userId));
await memorySandbox.ensureReady();
```

## 文件格式

每条记忆是一个 `.md` 文件，带 YAML frontmatter。使用 `gray-matter` 解析：

```markdown
---
name: 测试偏好
description: 集成测试必须用真实数据库，不使用 mock
type: feedback
---

集成测试必须使用真实数据库，不能 mock。 **Why:** 上季度 mock 测试全部通过，但生产环境迁移失败。 **How to apply:**
编写测试时默认使用真实数据库连接。
```

### 四种记忆类型

| 类型        | 含义                       | 存储时机             | 示例                                 |
| ----------- | -------------------------- | -------------------- | ------------------------------------ |
| `user`      | 用户角色、偏好、知识背景   | 了解到用户信息时     | "用户是数据科学家，关注可观测性"     |
| `feedback`  | 用户对工作方式的纠正/确认  | 用户纠正或认可做法时 | "不要在回复末尾总结"                 |
| `project`   | 项目上下文（非代码可推导） | 了解项目动态时       | "3/5 合并冻结，移动端发版"           |
| `reference` | 外部系统资源指针           | 了解外部资源时       | "pipeline bug 在 Linear INGEST 项目" |

**明确排除不保存的内容：** 代码模式、架构、文件路径（读代码即可获得）、调试方案（修复已在代码中）、临时任务细节。

## 模块结构

记忆系统作为 agent 子模块实现，与 `agent/compaction/` 同级：

```
packages/backend/src/agent/memory/
  index.ts              — barrel export
  memory-service.ts     — 核心 CRUD（scan / read / save / delete / loadIndex）
  memory-prompts.ts     — MEMORY_PARTIAL + MEMORY_TOOL_PROMPT
  memory-extraction.ts  — 后台自动提取（fire-and-forget）

packages/backend/src/agent/tools/
  memory.tool.ts        — save_memory + recall_memory 工具定义
```

### MemoryService

通过 `ISandbox` 接口操作文件，平台无关：

```typescript
function createMemoryService(deps: { sandbox: ISandbox; log?: Logger }) {
  return {
    scanMemories(): Promise<MemoryHeader[]>,   // glob *.md + 读 frontmatter
    readMemory(filename): Promise<MemoryFile | null>,
    saveMemory(file: MemoryFile): Promise<{ filename: string }>,
    deleteMemory(filename): Promise<void>,     // shell rm
    loadIndex(): Promise<string>,              // MEMORY.md 截断至 200 行 / 25KB
    rebuildIndex(): Promise<void>,             // 从 scanMemories 重建
    formatManifest(headers): string,           // 格式化清单用于提示词
  }
}
```

文件名由模型自由决定（如 `user_role.md`、`feedback_no_mocks.md`），安全性交给 Memory Sandbox 的路径校验。

### Agent 工具

Agent 通过两个专用工具操作记忆，不直接访问 Memory Sandbox 文件系统：

#### `save_memory` — 保存记忆

| 参数          | 类型   | 说明                                          |
| ------------- | ------ | --------------------------------------------- |
| `filename`    | string | 文件名，模型自由命名（如 `user_role.md`）     |
| `name`        | string | 人类可读的记忆名称                            |
| `description` | string | 一行摘要，用于召回匹配                        |
| `type`        | enum   | `user` / `feedback` / `project` / `reference` |
| `content`     | string | 完整记忆内容（markdown）                      |

**触发时机：** 用户说"记住这个"、用户纠正做法、或 Agent 判断需要持久化的信息。

```typescript
save_memory({
  filename: "feedback_no_mocks.md",
  name: "测试偏好",
  description: "集成测试必须用真实数据库",
  type: "feedback",
  content: "集成测试不能用 mock。\n**Why:** 上季度 mock 全过但生产迁移失败。",
});
// → { saved: true, filename: "feedback_no_mocks.md", message: "Memory \"测试偏好\" saved." }
```

#### `recall_memory` — 召回记忆

| 参数    | 类型   | 说明       |
| ------- | ------ | ---------- |
| `query` | string | 搜索关键词 |

**触发时机：** 用户的请求可能受益于过去的上下文、偏好或决策。

```typescript
recall_memory({ query: "测试" });
// → { memories: [{ filename, description, content }], message: "Found 2 relevant memories." }
```

当前使用关键词匹配 `name` + `description` 字段，返回 top 5 结果。后续可升级为 LLM sideQuery 或向量相似度。

#### 工具注册

两个工具作为 `"memory"` 配置组注册（与 `filesystem` 包含 6 个工具同模式）：

```typescript
// register-core-tools.ts
registerToolConfig(memoryServerConfig);
registerToolNameMappings({
  save_memory: "memory",
  recall_memory: "memory",
});
```

工具仅在 `context.memorySandbox` 存在时生效。缺失时 `prompt()` 返回空字符串，`createTools()` 返回空对象 —
Agent 完全无感知。

## 写入路径：双通道互斥

![Memory Lifecycle](/docs/images/memory-lifecycle_zh.svg)

### 通道 A：显式写入（save_memory 工具）

用户说"记住这个"或 Agent 判断需要保存时，调用 `save_memory` 工具：

```typescript
// Agent 调用 save_memory
save_memory({
  filename: "feedback_testing.md",
  name: "测试偏好",
  description: "集成测试必须用真实数据库",
  type: "feedback",
  content: "...",
});
// → memoryService.saveMemory() → sandbox.writeFile() + rebuildIndex()
```

### 通道 B：后台自动提取（memory-extraction）

每轮对话结束后，在 `onFinish` 回调中 fire-and-forget 触发。与 compaction summary 同级：

```typescript
// task-orchestrator.ts / chat-execution-service.ts / agent-handler.ts
defer(
  extractMemories({
    messages, // 完整消息历史
    memorySandbox, // Memory Sandbox
    createModel, // 模型工厂
    compactionModelId, // 轻量模型（haiku）
    log,
  }),
);
```

**提取流程：**

1. **互斥检查** — 扫描 assistant 消息的 parts，如果 `save_memory` 已被调用则跳过
2. **提取最近对话** — 取最后 2 对用户+助手消息的纯文本
3. **读已有记忆清单** — `scanMemories()` + `formatManifest()` 避免重复
4. **`aiGenerateStructured`** — 用 compaction 同款轻量模型 + Zod schema 提取结构化记忆候选
5. **逐条保存** — `memoryService.saveMemory()` 写入文件 + 重建索引

**提取规则（注入轻量模型的系统提示）：**

- 只从对话文本中提取，不做代码验证
- 四种类型各有判断标准
- 排除可从代码推导的、临时的、已存在的记忆
- 输出为空数组时不写入

## 读取路径

### 启动时：MEMORY.md 索引注入

每次 agent 执行前，`memoryService.loadIndex()` 读取 MEMORY.md（截断至 200 行 / 25KB），通过
`promptRegistry.resolve({ memory })` 注入 system prompt：

```
[System Prompt]
  ...
  ## User Memory
  The following is an index of persistent memories...
  - [测试偏好](feedback_testing.md) — 集成测试必须用真实数据库
  - [用户角色](user_role.md) — 后端开发者，主要用 Go
  ...
```

`MEMORY_PARTIAL` 模板包含行为指令：验证过时记忆、事实冲突时信任当前状态、不要向用户复述记忆内容。

### 运行时：recall_memory 工具

Agent 主动调用 `recall_memory` 搜索关键词匹配的记忆：

```typescript
recall_memory({ query: "测试" });
// → scanMemories() → 关键词匹配 name + description → 读取 top 5 全文
```

当前为关键词匹配（Phase 2），后续可升级为 LLM sideQuery 选择或向量相似度。

## 执行路径注入

三个入口（Server Task / Server Chat / Desktop）遵循相同模式：

```
[1] 创建 task sandbox（per-task）
[2] 创建 memory sandbox（per-user，持久）
[3] loadIndex() → 读取 MEMORY.md
[4] 设置 context.memorySandbox（供 memory 工具使用）
[5] runAgentStream({ memory: memoryIndex })（注入 system prompt）
[6] onFinish → defer(extractMemories(...))（后台自动提取）
```

| 入口        | 文件                        | fire-and-forget 方式          |
| ----------- | --------------------------- | ----------------------------- |
| Server Task | `task-orchestrator.ts`      | `defer(extractMemories(...))` |
| Server Chat | `chat-execution-service.ts` | `void extractMemories(...)`   |
| Desktop     | `agent-handler.ts`          | `void extractMemories(...)`   |

## 安全考量

| 威胁                 | 防护                                                       |
| -------------------- | ---------------------------------------------------------- |
| 路径穿越             | Memory Sandbox 的 `resolvePath` 限制访问范围               |
| 跨用户访问           | Memory Sandbox 按 userId 隔离，Agent 通过工具间接访问      |
| 记忆膨胀             | 文件数上限 200、索引 200 行 / 25KB、frontmatter 扫描 30 行 |
| Task sandbox 越权    | Agent 不直接访问 Memory Sandbox，只能通过 memory 工具      |
| 密钥泄露（团队记忆） | 写入前正则扫描（未来实现）                                 |

## 设计原则

1. **文件即记忆** — `.md` + YAML frontmatter，人类可读、Agent 可操作、grep 可搜索
2. **排除规则比包含规则更重要** — 防止记忆膨胀的关键是明确"什么不该存"
3. **双通道互斥** — 显式写入和自动提取不同时发生，防止重复
4. **信任但验证** — 记忆会过时，基于记忆给建议前必须验证当前状态
5. **Sandbox 是天然的持久层** — 完整的 `ISandbox` 文件操作接口，无需额外存储基础设施
6. **模型自由命名** — 文件名由模型决定，安全性交给 sandbox 路径校验
