---
title: 任务规划
description: write_todos 工具的完整工作机制 — 服务端执行管线、Agent 流式集成与前端渲染
lang: zh-cn
order: 13
---

## 1. 概述

`write_todos` 是 Zapvol
Agent 系统中的核心规划工具，让模型将复杂任务拆分为有序阶段并逐步执行。它是一个**前后端协作的完整系统**：

- **服务端**：执行不变量维护（去重、合并、状态强制、自动纠正），确保任务列表始终处于合法状态
- **Agent 流式层**：根据任务完成情况控制模型行为（强制继续调用工具直到所有阶段完成）
- **前端**：将扁平的工具调用流转换为按任务项分组的可视化结构

![write_todos 全链路工作流](/docs/images/write-todos-overview_zh.svg)

---

## 2. 数据模型

### 2.1 TodoItem 状态机

`pending → in_progress → done`（状态只能前进，跳过时前端补充占位）

- 状态**只能前进**：`pending → in_progress → done`
- `done` 项**完全不可变**（status 和 content 都不可修改）
- 服务端自动纠正违规操作，前端为跳过的项补充可视化占位

### 2.2 核心类型

```typescript
// 单个任务项
interface TodoItem {
  id: string; // 跨调用稳定的标识符
  content: string; // 任务描述
  status: "pending" | "in_progress" | "done"; // 前进式状态
}

// 工具输入 — 每次调用传全量列表
interface WriteTodosInput {
  todos: TodoItem[];
}

// 工具输出 — 服务端处理后的权威结果
interface WriteTodosOutput {
  message: string; // 给模型的 coaching 反馈
  todos: TodoItem[]; // 合并后的权威列表（可能与 input 不同）
  corrections?: TodoCorrection[]; // 自动纠正记录
}
```

### 2.3 自动纠正类型

```typescript
type TodoCorrection = {
  todoId: string;
  content: string;
  action:
    | "restore_done" // 系统恢复了一个被意外删除的 done 项
    | "drop_in_progress" // 系统移除了 in_progress 项（因重新规划）
    | "block_status_rollback" // 系统阻止了 done→非done 的状态回退
    | "block_content_change" // 系统阻止了对 done 项内容的修改
    | "demote_extra_active" // 系统将多余的 in_progress 降级为 pending
    | "drop_duplicate_id" // 系统丢弃了重复 id 的条目
    | "promote_next_pending"; // 系统将下一个 pending 晋升为 in_progress
  message?: string; // 可操作的指导信息
};
```

---

## 3. 服务端执行管线

模型每次调用 `write_todos` 时，服务端按顺序执行以下 5 步处理管线：

```
input.todos
  ↓
① deduplicateTodos  — 去重
  ↓
② mergeTodos        — 与上一次状态合并，维护不可变性
  ↓
③ autoPromote       — 无 active 项时自动晋升
  ↓
④ enforceStatusOrder — 强制单一 in_progress
  ↓
⑤ buildStageReminder — 生成 coaching 消息
  ↓
context.todos = merged   // 更新 Agent 上下文
  ↓
return { todos, message, corrections }
```

### 3.1 去重（deduplicateTodos）

按 id 去重，保留首次出现的项，后续重复项记录为 `drop_duplicate_id` correction。

### 3.2 合并（mergeTodos）

将模型提交的列表与 `context.todos`（上一次调用的结果）合并，核心规则：

| 场景                  | 处理方式                     | 纠正类型                |
| --------------------- | ---------------------------- | ----------------------- |
| done 项被省略         | **自动恢复** — done 不可删除 | `restore_done`          |
| done 项状态被修改     | **阻止** — 保持原状态和内容  | `block_status_rollback` |
| done 项内容被修改     | **阻止** — done 完全不可变   | `block_content_change`  |
| in_progress → pending | **阻止** — 状态只能前进      | `block_status_rollback` |
| in_progress 项被移除  | **允许** — 视为重新规划      | `drop_in_progress`      |
| pending 项被移除      | **允许** — 视为计划简化      | （无纠正）              |
| 新 id 出现            | **追加到末尾**               | （无纠正）              |

**设计意图**：done 项代表已经产出了输出的阶段，下游阶段可能依赖这些输出，因此必须保证不可变性。而 in_progress 和 pending 项的移除是合法的重新规划行为。

### 3.3 自动晋升（autoPromote）

当满足以下三个条件时，自动将首个 pending 项晋升为 in_progress：

1. 没有任何 in_progress 项
2. 存在至少一个 pending 项
3. 存在至少一个 done 项（排除首次创建计划的场景）

**目的**：避免模型忘记推进下一阶段时浪费一次 round-trip。记录为 `promote_next_pending` correction。

### 3.4 状态顺序强制（enforceStatusOrder）

遍历列表，确保最多只有一个 `in_progress` 项。如果发现多个，保留第一个，将后续的降级为 `pending`，记录为
`demote_extra_active`。

### 3.5 阶段提醒生成（buildStageReminder）

根据当前状态生成给模型的 coaching 消息，引导模型的下一步行为：

| 状态                | 消息模板                                                                                                                                           |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 全部完成            | `"All stages complete. Deliver the final output to the user now."`                                                                                 |
| 有 active + 有 next | `"[Stage N/M] Execute "xxx" to completion first — only after output is verified, call write_todos once to mark "xxx" done and "yyy" in_progress."` |
| 有 active + 无 next | `"[Stage N/M] Execute "xxx" to completion first (final stage) — only after output is verified, mark done then deliver to user."`                   |
| 无 active           | `"[Stage N/M] No active stage — mark the first pending item as in_progress to begin."`                                                             |

---

## 4. Agent 流式集成

### 4.1 上下文维护

工具执行后通过 `context.todos = merged` 将合并结果存入
`ZapvolContext`。这个上下文在整个 Agent 执行周期内持久存在，供后续工具调用和流式控制使用。

```typescript
// ZapvolContext 中的 todos 字段
todos: z.custom<TodoItem[]>()
  .optional()
  .describe("Active todo items from write_todos tool, blocks premature completion");
```

### 4.2 强制工具调用（toolChoice）

在 Agent 的每一轮 `prepareStep` 回调中，检查是否有未完成的任务项：

```typescript
const hasIncompleteTodos = ctx.todos?.some((t) => t.status !== "done") ?? false;
return {
  messages: applyCacheControl(preparedMessages, model),
  ...(hasIncompleteTodos && { toolChoice: "required" }),
};
```

当存在未完成项时，设置 `toolChoice: "required"`
强制模型继续调用工具，**防止模型在任务未全部完成时提前退出并生成纯文本回复**。只有所有项都为 `done`
后，模型才能自由选择是否使用工具。

---

## 5. 前端渲染管线

前端通过 `useAgentMessage` hook 将扁平的 parts 数组转换为按任务项分组的结构，供 `WriteTodosComponent`
渲染为带连接线的任务列表。

### 5.1 三级性能策略

```typescript
function useAgentMessage(message: ZapvolMessage, isStreaming?: boolean): ZapvolMessagePart[];
```

| 层级 | 条件                                                      | 复杂度                      | 说明                                   |
| ---- | --------------------------------------------------------- | --------------------------- | -------------------------------------- |
| L0   | `parts` + `isStreaming` + `finishReason` 三者全部引用未变 | O(1)                        | 直接返回缓存                           |
| L1   | `!everHadWriteTodos`                                      | O(n) scan                   | 从未出现过 write_todos，直接透传原数组 |
| L2   | 有 write_todos                                            | O(n) merge + O(n) stabilize | 完整合并 + 引用稳定化                  |

`finishReason` 来自 `message.metadata.finishReason`（assistant 消息），由 server 在 stream 终止时写入（`stop` /
`tool-calls` / `length` / `abort` / `error`）。它作为终态兜底信号纳入 memo key 与决策树。

### 5.2 computeMergedParts 分组算法

**关键概念：**

- **displayTodo**：由 `getDisplayTodo()` 从 todos 列表中选出的"当前活跃任务项"
  - 优先返回 `status === "in_progress"` 的项
  - 否则返回最后一个 `status === "done"` 的项
  - 兜底返回第一项
- **group**：displayTodo 相同的连续 write_todos 调用归为一组
- **subparts**：group 期间产生的非 write_todos 内容（文本、推理、其他工具调用、文件）
- **next group（lookahead）**：当 displayTodo 切换、当前 group 被 flush 时，**新的** write_todos 调用作为 `next` 传入
  `buildMergedPart`，用于判定 dropped 与提取对应 correction

**算法流程：**

![computeMergedParts 算法流程](/docs/images/use-agent-message-algorithm_zh.svg)

**分组合并示例：**

![分组合并示例](/docs/images/use-agent-message-merge-example_zh.svg)

合并后每个 group 被包装为 `WriteTodosInputWithSubparts`：

```typescript
type WriteTodosStatusOverride =
  | "done" // 正常完成（next.todos 含此项 status=done，或 finishReason 兜底）
  | "in_progress" // 当前活跃，仍在流式中
  | "dropped" // re-plan 丢弃（next.todos 不含此项的 displayTodo）
  | "aborted" // finishReason="abort" 且仍卡在 in_progress
  | "error"; // finishReason="error" 且仍卡在 in_progress

type WriteTodosInputWithSubparts = WriteTodosInput & {
  subparts: ZapvolMessagePart[]; // 该 group 期间的非 todo 内容
  hasNext?: boolean; // 后续是否还有 group（控制连接线）
  statusOverride: WriteTodosStatusOverride;
  isStreaming?: boolean; // 控制心跳动画
  droppedCorrection?: TodoCorrection; // statusOverride='dropped' 时由 next.output.corrections 提取
};
```

**注意**：合并时优先使用 `output.todos`（服务端合并后的权威列表），回退到
`input.todos`（模型原始输出）。这确保了前端展示的状态与服务端维护的不变量一致。

### 5.3 终态判定决策树

`buildMergedPart` 按以下优先级计算 `statusOverride`，让前端展示语义与 server 的合并语义对齐：

| 优先级 | 条件                                                                      | statusOverride | UI 表现                                            |
| ------ | ------------------------------------------------------------------------- | -------------- | -------------------------------------------------- |
| 1      | `next.todos` 不含当前 displayTodo（server `drop_in_progress` 的语义对应） | `dropped`      | AlertTriangle 图标 + "replaced during re-planning" |
| 2      | 有 next group **或** 当前列表全 done                                      | `done`         | CheckCircle 图标                                   |
| 3      | `finishReason === "abort"`（仍卡在 in_progress）                          | `aborted`      | Square 图标 + "aborted"                            |
| 4      | `finishReason === "error"`（仍卡在 in_progress）                          | `error`        | XCircle 图标 + "ended with error"                  |
| 5      | `finishReason` 为其他终止值（`stop`/`tool-calls`/`length`/...）           | `done` 兜底    | CheckCircle 图标                                   |
| 6      | 仍在流式中 (`finishReason === undefined`)                                 | `in_progress`  | 心跳动画点                                         |

**dropped 检测的判定依据**——只看 `next.output.todos` 是否含 prev 的 `displayTodo.id`，不依赖 `corrections` 字段格式：

```typescript
const wasDropped = !!prevDisplayId && !!nextTodos && !nextTodos.some((t) => t.id === prevDisplayId);
```

server 是否记录 `drop_in_progress` correction 都不影响判定本身，只影响是否能从 `next.output.corrections` 中提取一条带
`message` 的解释挂到 `droppedCorrection` 字段（用于 UI 显示提示文案）。

### 5.4 dropped + 空 subparts 静默规则

当一个 group 同时满足两个条件时，`flushGroup` 会**不渲染**它：

1. `wasDropped === true`（被 re-plan 丢弃）
2. `subparts.length === 0`（plan 完即被替换、未产出任何实际工作）

这避免了"模型刚 plan 一项就立即重新规划掉它"的零产出空壳进入 UI（call2→call3 之间只有 step-start 的典型场景）。如果 dropped 的 group 期间已经产出了 subparts（例如模型先输出了一段 text 再 re-plan），则保留渲染并在标题旁加 AlertTriangle 图标 "replaced
during re-planning"，避免丢失中间产出。

### 5.5 跳过检测

当模型在两次 `write_todos`
之间将某些任务项从 pending/in_progress 直接标记为 done（跳过了 in_progress 阶段），hook 会为这些被跳过的项插入空的占位 group，确保 UI 上每个完成的任务项都有视觉表现。

![跳过检测示例](/docs/images/use-agent-message-skip-detection_zh.svg)

### 5.6 引用稳定化（stabilizeRefs）

流式消息场景下，每次接收新 chunk 都会产生新的 parts 数组。`stabilizeRefs`
通过逐项对比，复用内容未变的旧引用，使 React 的浅比较能高效命中，避免子组件不必要的重渲染。

合并 part 的关键比对字段：`statusOverride`、`isStreaming`、`todos`、`droppedCorrection`、`hasNext`、`subparts`
元素引用。

![引用稳定化过程](/docs/images/use-agent-message-stabilization_zh.svg)

---

## 6. 关键设计决策

| 决策                                                                | 理由                                                                                                        |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 服务端维护 todos 不变量而非信任模型                                 | LLM 会遗忘、产生幻觉、回退状态；服务端作为 guardrail 确保数据一致性                                         |
| done 项完全不可变（status + content）                               | 下游阶段可能依赖已完成阶段的输出，修改会破坏因果链                                                          |
| 自动恢复缺失的 done 项                                              | 模型可能在重新规划时意外遗漏已完成项，自动恢复避免数据丢失                                                  |
| 自动晋升首个 pending 为 in_progress                                 | 模型常忘记在标记 done 的同时推进下一项，自动晋升避免浪费 round-trip                                         |
| `toolChoice: "required"` 阻止提前退出                               | 防止模型在任务未全部完成时跳过剩余阶段直接输出文本                                                          |
| corrections 携带 message 字段                                       | 纠正不是静默操作——模型需要理解发生了什么以避免重复犯错                                                      |
| 前端优先使用 `output.todos`                                         | 服务端合并后的结果是权威来源，可能包含自动恢复或纠正的项                                                    |
| `useRef` 而非 `useMemo`                                             | 需要跨渲染周期保持 `everHadWriteTodos` 标记位                                                               |
| 流式 part 仅更新不触发 displayTodo 对比                             | 流式阶段 input 不完整，displayTodo 计算不可靠                                                               |
| 占位 group 的 toolCallId 加 `_skip_` 后缀                           | 保证唯一性，避免 React key 冲突                                                                             |
| dropped 检测用 `next.todos` presence，不读 corrections              | server 合约的权威信号是合并后的列表本身；presence 检查与 corrections 字段格式解耦，前后端契约更窄           |
| `metadata.finishReason` 作为终态兜底                                | 流终止时模型未必显式 done 最后一项；finishReason 把残留的 in_progress 收尾为 done/aborted/error，避免悬挂态 |
| dropped + 空 subparts 静默丢弃                                      | "plan 完即被替换、零产出"的空壳信息价值低；保留 subparts 时才渲染，避免 UI 噪声又不丢失中间产出             |
| `droppedCorrection` 由 hook 从 next group 提前提取注入到 prev group | 解决 "correction 写在 next.output、但要展示在 prev group" 的归属错位问题，组件无需 lookahead                |
