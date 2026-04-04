# write_todos 可靠性方案

## 问题背景

AI Agent 使用 `write_todos` 工具进行任务规划和进度追踪。在实际运行中发现两类问题导致任务执行不可靠。

### 问题 1：Agent 提前终止

AI SDK `streamText` 的内部循环是**递归 `streamStep()`**，终止判断硬编码在 `flush()` 阶段：

```javascript
// node_modules/ai — streamText 内部（简化）
if (
  clientToolCalls.length > 0 && // 前提：本步有 tool call
  !stopConditionMet // 且 stopWhen 没触发
) {
  streamStep(next); // → 继续下一步
} else {
  enqueue({ type: "finish" }); // → 结束整个流
  closeStream();
}
```

当模型输出**纯文本**（不调用任何 tool）时，`clientToolCalls.length === 0`，循环直接退出——**`stopWhen`
条件根本不会被评估**。即使 todos 还有未完成项，agent 也会终止。

### 问题 2：模型传入残缺 todos

模型在多次调用 `write_todos` 时，可能只传入部分 todo 项（尤其在上下文压缩后），导致：

- `ctx.todos` 被覆盖为残缺数据 → 终止条件误判
- 前端已完成的步骤突然消失 → 用户困惑
- `completed/total` 进度计算倒退

```
第 1 次: write_todos([{id:1, done}, {id:2, in_progress}, {id:3, pending}])  ✅
第 2 次: write_todos([{id:3, in_progress}, {id:4, pending}])                ❌ id:1, id:2 丢失
```

---

## 方案架构：三层防御

![三层防御架构](svg/write-todos-defense.svg)

| 层级    | 策略       | 作用                    | 位置                                             |
| ------- | ---------- | ----------------------- | ------------------------------------------------ |
| Layer 1 | 提示词约束 | 预防 — 降低模型犯错概率 | Schema describe / Tool prompt / Tool description |
| Layer 2 | 数据合并   | 纠正 — 自动修复 + 反馈  | `write_todos.execute` 内 `mergeTodos()`          |
| Layer 3 | 终止控制   | 兜底 — 确保不提前终止   | `prepareStep` + `stopOnComplete`                 |

---

## Layer 1：提示词约束

在三个层面告知模型"必须传完整列表"：

### Schema describe（模型生成参数时直接参考）

```typescript
todoItemSchema = z.object({
  content: z.string().describe("The task description or content"),
  status:  z.enum([...]).describe("Current status: pending → in_progress → done (forward only)"),
  id:      z.string().describe("Stable identifier that persists across calls (e.g. '1', '2')"),
});

writeTodosInputSchema = z.object({
  todos: z.array(todoItemSchema).describe("COMPLETE list of ALL todos with current statuses — never omit items"),
});
```

### Tool description（Key Rules 新增规则）

```
- FULL LIST REQUIRED: Every call must include ALL todos with current statuses. Never omit completed items.
- Each todo must have a stable `id` that persists across calls
- Status can only move forward (pending → in_progress → done), never backward
```

### Tool prompt（系统提示词新增段落）

```
CRITICAL: Every call MUST include the COMPLETE todo list — all items with their current statuses,
not just the ones you are changing. Omitting items causes data loss. The server will auto-restore
missing done/in_progress items and warn you if corrections are applied.
```

---

## Layer 2：数据合并

### mergeTodos 流程

![合并流程](svg/write-todos-merge.svg)

### 合并规则

在 `write_todos.execute` 中，基于 `id` 主键将 incoming 与 previous 合并：

| 情况                             | 处理                    | 原因                 |
| -------------------------------- | ----------------------- | -------------------- |
| 传入的 id 已存在，状态正常推进   | 更新                    | 正常操作             |
| 传入的 id 已存在，done → 非 done | **拒绝回退**，保持 done | 已完成工作不可撤销   |
| 已有 `done` 项未传入             | **自动恢复**            | 完成的工作不可丢失   |
| 已有 `in_progress` 项未传入      | **自动恢复**            | 正在做的工作不可跳过 |
| 已有 `pending` 项未传入          | 允许删除                | 模型可精简未来计划   |
| 传入全新 id                      | 追加                    | 模型可扩展计划       |

### 核心实现

```typescript
function mergeTodos(
  previous: TodoItem[] | undefined,
  incoming: TodoItem[],
): { merged: TodoItem[]; corrections: TodoCorrection[] } {
  if (!previous || previous.length === 0) {
    return { merged: incoming, corrections: [] };
  }

  const corrections: TodoCorrection[] = [];
  const incomingById = new Map(incoming.map((t) => [t.id, t]));
  const merged: TodoItem[] = [];

  for (const prev of previous) {
    const inc = incomingById.get(prev.id);
    if (inc) {
      if (prev.status === "done" && inc.status !== "done") {
        merged.push(prev); // 阻止回退
        corrections.push({ todoId: prev.id, content: prev.content, type: "status_rollback_blocked" });
      } else {
        merged.push(inc); // 正常更新
      }
      incomingById.delete(prev.id);
    } else {
      if (prev.status === "done") {
        merged.push(prev); // 恢复 done
        corrections.push({ todoId: prev.id, content: prev.content, type: "restored_done" });
      } else if (prev.status === "in_progress") {
        merged.push(prev); // 恢复 in_progress
        corrections.push({ todoId: prev.id, content: prev.content, type: "restored_in_progress" });
      }
      // pending → 允许删除
    }
  }

  for (const [, item] of incomingById) {
    merged.push(item); // 新增项
  }

  return { merged, corrections };
}
```

### 反馈机制

corrections 通过两个通道反馈：

| 通道                 | 载体                                   | 接收方                       |
| -------------------- | -------------------------------------- | ---------------------------- |
| `output.reminder`    | 追加 `⚠ Auto-corrections applied: ...` | 模型（下一轮看到并纠正行为） |
| `output.corrections` | `TodoCorrection[]` 数组                | 前端（展示 warning UI）      |

---

## Layer 3：终止控制

### 问题分析

![终止控制](svg/write-todos-termination.svg)

`streamText` 有两条可能导致 todos 未完成就终止的退出路径：

| 退出路径             | 触发条件                                        | 问题                  |
| -------------------- | ----------------------------------------------- | --------------------- |
| **A. 纯文本退出**    | 模型不调 tool，`clientToolCalls.length === 0`   | `stopWhen` 完全不检查 |
| **B. 提前 complete** | 模型调 `complete`，`stopOnComplete()` 返回 true | 不检查 todos 状态     |

### 封堵路径 A：`prepareStep` + `toolChoice`

`prepareStep` 在每步 LLM 调用**之前**执行，可以返回 `toolChoice`
覆盖。当 todos 存在且未全部完成时，强制模型必须调用 tool：

```typescript
// agent-stream.ts — prepareStep
const todos = ctx.todos;
const hasPendingTodos = todos?.some((t) => t.status !== "done") ?? false;

return {
  messages: applyCacheControl(preparedMessages, model),
  ...(hasPendingTodos && { toolChoice: "required" as const }),
};
```

**效果**：`toolChoice: "required"` → 模型被迫调 tool → `clientToolCalls.length > 0` → 进入 `stopWhen` 评估。

### 封堵路径 B：增强 `stopOnComplete`

在检测到 `complete` tool 调用时，额外检查 `ctx.todos` 状态：

```typescript
// stop-conditions.ts
export function stopOnComplete(): StopCondition<ToolSet> {
  return ({ steps }) => {
    const lastStep = steps[steps.length - 1];
    const hasComplete = lastStep?.toolCalls?.some((call) => call.toolName === "complete") ?? false;
    if (!hasComplete) return false;

    const ctx = lastStep.experimental_context;
    const todos = ctx?.todos;
    if (todos && todos.some((t) => t.status !== "done")) {
      return false; // 有未完成 todos → 拒绝终止
    }
    return true;
  };
}
```

### 条件触发（不影响正常流程）

| 场景               | ctx.todos           | toolChoice   | stopOnComplete |
| ------------------ | ------------------- | ------------ | -------------- |
| 从未调 write_todos | `undefined`         | 不设（auto） | 正常放行       |
| 调过，有未完成项   | `[done, ip, ...]`   | `"required"` | 拒绝终止       |
| 调过，全部 done    | `[done, done, ...]` | 不设（auto） | 正常放行       |

---

## 前后端数据一致性

### 核心问题

`part.input` 是 AI SDK 从模型 tool call 中解析的原始数据，**不可修改**。如果模型传入残缺列表，`part.input.todos`
就是残缺的。而前端的分组逻辑（`useAgentMessage` → `computeMergedParts`）依赖完整的 todos 列表。

### 解决方案：output 为权威数据源

```
Server:
  mergeTodos(previous, incoming) → merged
  ctx.todos    = merged    ← stopOnComplete / prepareStep 读
  output.todos = merged    ← 前端读（权威）

Frontend:
  getTodos(part) = output.todos ?? input.todos
```

- `part.input.todos` = 模型原始传入（可能残缺，保留做原始记录）
- `part.output.todos` = 服务端合并后（权威、完整）
- 前端统一通过 `getTodos()` 优先读取 `output.todos`

### 前端数据流

```
SSE Stream → part.output.todos (merged)
               ↓
useAgentMessage → getTodos(part) → output.todos ?? input.todos
               ↓
computeMergedParts:
  • computeAllDone()      → 用完整数据判断
  • getDisplayTodo()      → 用完整数据选展示项
  • buildMergedPart()     → 覆写 input.todos 为完整数据
  • 跳过检测              → 基于完整数据，更准确
               ↓
WriteTodosComponent:
  • corrections 为空     → 正常渲染（CheckCircle 图标）
  • corrections 非空     → AlertTriangle 图标 + warning 标签
```

### Correction UI 展示

| correction.type           | 图标            | 标签文本                     |
| ------------------------- | --------------- | ---------------------------- |
| `restored_done`           | ⚠ AlertTriangle | (auto-restored)              |
| `restored_in_progress`    | ⚠ AlertTriangle | (auto-restored, was skipped) |
| `status_rollback_blocked` | ⚠ AlertTriangle | (rollback blocked)           |

### 流式阶段兼容

Tool part 处于 `state: "input-streaming"` 时，`part.output` 还不存在。`getTodos()` 自动 fallback 到
`part.input.todos`，execute 完成后切换到 `output.todos`。

---

## 改动清单

| 文件                               | 包         | 改动                                                                                              |
| ---------------------------------- | ---------- | ------------------------------------------------------------------------------------------------- |
| `tools/write-todos.tool.ts`        | common     | 新增 `TodoCorrection` 类型；`WriteTodosOutput` 增加 `todos` + `corrections`；Schema describe 优化 |
| `tools/write-todos.tool.ts`        | agent-core | 新增 `mergeTodos()` 合并函数；execute 改用 merged 数据；提示词增加完整列表要求                    |
| `tools/stop-conditions.ts`         | agent-core | `stopOnComplete()` 增加 todos 完成状态检查                                                        |
| `agent-stream.ts`                  | agent-core | `prepareStep` 增加条件 `toolChoice: "required"`                                                   |
| `hooks/use-agent-message.ts`       | app        | 新增 `getTodos()` 优先读 output；分组/跳过检测统一使用                                            |
| `components/tools/write-todos.tsx` | app        | 检测 corrections 并渲染 warning UI                                                                |
