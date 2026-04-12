---
title: 上下文压缩
description: 三级渐进式压缩 — 轮次降级、逐工具语义截断，以及 Stage-aware / LLM 摘要与外部存储
lang: zh-cn
order: 7
---

## 概述

当 Agent 执行多步骤任务时，对话历史会持续增长。一次 20 步的 Agent 运行中，包含文件读取、grep 结果和代码执行输出，很容易达到 100K+
token
— 超出许多模型的上下文窗口限制。压缩系统通过**三级渐进式压缩策略**来管理这一问题，每一级的开销都比上一级更大，只有在前一级释放的 token 不足时才会启用下一级。

所有压缩逻辑位于 `@zapvol/backend/src/agent/compaction/`。

![上下文压缩](/docs/images/agent-compaction.svg)

---

## 三级架构

| 级别       | 策略                                               | 开销                  | Token 缩减  |
| ---------- | -------------------------------------------------- | --------------------- | ----------- |
| **Tier 0** | 将原始轮次替换为预计算的 `RoundSummary`            | O(1) — 零 LLM 开销    | 每轮约 90%  |
| **Tier 1** | 通过 `compact()` 钩子进行逐工具语义截断            | O(n) — 逐工具钩子调用 | 因工具而异  |
| **Tier 2** | Stage-aware 阶段摘要（优先）/ LLM 全局摘要（回退） | O(n) + LLM 调用       | 每轮 80–95% |

预算阈值为模型上下文窗口的 **80%**（`BUDGET_RATIO`）。剩余的 20% 为系统提示词、工具定义和 LLM 输出生成预留空间。

---

## 编排器：初始消息准备

压缩编排器（`orchestrator.ts`）在 Agent 启动时通过 `prepareInitialMessages()`
运行。它接收完整的消息历史，并生成压缩后的初始消息数组。

![初始消息准备](/docs/images/agent-compaction-orchestrator.svg)

### 算法

```
1. 将消息拆分为轮次：[{U₁,A₁}, {U₂,A₂}, ...] + 尾部 [Uₙ]
2. 估算总 token 数（精确的 lastContextTokens + 新消息估算）
3. 如果未超预算 → 返回所有原始消息
4. 如果超预算 → 渐进式压缩：
   阶段 1：从最旧到最新，将原始轮次替换为 RoundSummary
   阶段 2：如果仍然超预算 → 从最旧到最新，完全丢弃摘要轮次
5. 构建 ModelMessage[] + 记录 roundFallbacks 用于运行时压缩
```

### 轮次拆分

消息按轮次配对（用户 + 助手）。连续的用户消息（例如用户在 Agent 响应之前发送了多条消息）会被合并为单条用户消息。例如：`[U₁, U₂, A₁, U₃]`
→ `rounds=[{U₁∪U₂, A₁}], tail=[U₃]`。

### 轮次状态决策

每个轮次获得以下三种状态之一：

| 状态      | 含义                           |
| --------- | ------------------------------ |
| `raw`     | 保留原始消息不变               |
| `summary` | 替换为预计算的 `RoundSummary`  |
| `dropped` | 完全丢弃（优先丢弃最旧的摘要） |

阶段 1 从最旧到最新替换轮次，直到低于预算。如果阶段 1 不够，阶段 2 会丢弃最旧的摘要。

### 轮次回退

对于仍为 `raw` 的轮次，编排器会记录**回退条目**
— 每个条目包含消息数组中的位置范围、预构建的摘要消息以及预期的 token 缩减量。运行时步骤压缩器可以在不进行 LLM 调用的情况下直接替换这些轮次。

---

## 运行时步骤压缩

`createStepCompactor()` 函数返回一个闭包，在 Agent 执行期间**每次 LLM 调用之前**运行。它按顺序应用三个级别的压缩：

### 级别 1：滑动轮次降级

从最旧到最新消费 `roundFallbacks` — 每次替换将原始轮次替换为其预计算的摘要。由于摘要已经预计算，因此零 LLM 开销。

### 级别 2：工具输出截断

对较旧的工具调用结果应用逐工具的 `compact()` 钩子。详见下方 [Tier 1 详情](#tier-1--工具输出截断)。

### 级别 3：LLM 摘要（Stage-aware）

当级别 1–2 不足时，触发 LLM 摘要。系统会先尝试 **Stage-aware 路径**：如果 assistant 消息中包含 `write_todos`
调用，按阶段分组压缩，每个已完成阶段生成独立摘要。无 `write_todos` 时回退到全局 cutoff 摘要。详见下方
[Stage-aware 压缩](#stage-aware-压缩)。

**冷却机制**防止过度的摘要调用 — 在 Tier
2 调用之后，压缩器会跟踪结果 token 数，只有当 token 数显著超过该基线时才会重新调用。

---

## Tier 0 — 轮次降级

当一个轮次首次被摘要化（通过 Tier 2）时，系统会同时存储原始消息和
`RoundSummary`。在后续的预算压力下，它可以将原始消息替换为摘要 — 这是一个 O(1) 操作，因为摘要已经预计算。

这种**双重存储策略**将未来的压缩从昂贵的 LLM 调用转化为廉价的替换操作。输出结构遵循可预测的格式：

```
[Round summary]
Results: Searched for TODO comments via grep (500 matches across 42 files)
Files changed: src/api/routes.ts — added rate limiting middleware
Facts: Rate limit threshold set to 100 req/min per user
Key decisions: Chose token bucket over sliding window for simplicity
```

---

## Tier 1 — 工具输出截断

`tool-truncation.ts` 中的 `truncateTools()`
函数实现梯度截断：它完整保留最近 N 个工具结果，并从最旧到最新压缩较旧的结果。

![工具输出截断](/docs/images/agent-compaction-tool-truncation.svg)

### 算法

```
1. 收集所有未处理的工具部分（最旧 → 最新）
2. 保护最后 N 个部分（TOOL_KEEP_RECENT）— 这些部分为 LLM 的下一步提供信息
3. 从最旧的候选项开始：调用工具的 compact() 钩子
4. 每次压缩后检查是否低于预算 — 如果是则停止
5. 记录已处理的 toolCallIds 以避免在后续步骤中重复压缩
```

### 关键不变量

**最后一个工具输出始终完整保留**。LLM 最近的工具结果最可能影响其下一步推理 — 压缩它会降低输出质量。

### 逐工具压缩

每个工具定义自己的压缩逻辑，因为通用截断（在字符边界截断 JSON）会产生无效输出：

- **`read_file`** — 保留前/后 N 行，中间替换为 `[... {count} lines omitted ...]`
- **`write_file`** — 将内容值压缩为 `[{length} chars written]`，保留路径和元数据
- **`grep`** — 采样代表性匹配项，追加 `{total} total matches`
- **`execute`** — 截断 stdout/stderr，始终保留退出码
- **`mcp_*`** — 通用 JSON 值截断（保留键，缩短值）

### 卸载与缓存

在压缩之前，完整的工具数据通过 `offloadToolData()` 卸载到外部存储。压缩后，结果通过 `writeCompactCache()` 按
`toolCallId` 缓存 — 相同的工具部分不会被重复压缩。卸载路径包含在压缩输出中，使 Agent 能够稍后通过 `read_file`
检索完整数据。

---

## Stage-aware 压缩

在单轮长执行中（Agent 跑 20+ 步不停），`toUIMessages` 会将所有 assistant+tool 消息合并为**一条**
UIMessage。传统的按消息级 cutoff 无法深入这条消息的 parts 内部做有效分割。

`write_todos` 调用在 parts 内部创建了天然的**阶段边界**。Stage-aware 压缩利用这些边界：

![Stage-aware 压缩](/docs/images/agent-compaction-stage.svg)

### 分组算法

`extractStageGroups()`（`stage-grouping.ts`）对 assistant UIMessage 的 parts 运行状态机：

- 每次 `write_todos` 的 `displayTodo`（由 `getDisplayTodo()` 确定）变化即为阶段边界
- 同一 `displayTodo` 的连续 `write_todos` 调用归入同一组
- 有后续组的组标记为 `completed`，最后一组为活跃组

### 压缩流程

```
1. 在 truncated UIMessage 中找到 assistant 消息
2. extractStageGroups → 分组
3. 无已完成组 → 回退到传统 cutoff 逻辑
4. 对每个已完成组：
   a. 读持久化缓存（键 = 组最后一个 write_todos 的 toolCallId）
   b. 未命中 → 加入批次
5. 一次 LLM 调用压缩所有未缓存的已完成组
6. 写缓存（fire-and-forget）
7. 重组消息：[前置消息, stageSummaryMsg, rebuiltAssistant, 后置消息]
```

### 缓存键

每个已完成阶段的缓存键是该组最后一个 `write_todos` 的 `toolCallId`（AI SDK 生成，全局唯一）。持久化到
`compacted_outputs/{taskId}/{toolCallId}.stage.json`。这确保：

- 同一阶段永远只生成一次摘要，跨步骤完全一致
- re-plan 复用 `displayTodoId` 时不会缓存冲突（`toolCallId` 不同）

### 压缩后的消息结构

```
UIMessage[0]: user（原始请求）
UIMessage[1]: user（已完成阶段摘要）
  "[Context summary of completed work stages]
   ### Stage 1: 创建API端点
   ## Results
   - Created /src/routes/api.ts ...
   ### Stage 2: 添加认证
   ## Results
   - Added JWT middleware ...
   [End of stage summaries]"
UIMessage[2]: assistant（重建）
  parts: [前缀文本, write_todos(最新状态), 活跃阶段 raw parts...]
```

模型看到：完成阶段的**高保真摘要** + **完整的 todos 状态**（知道做到哪里了）+ 当前阶段的**完整工作上下文**。

---

## Tier 2 — LLM 摘要（传统 cutoff 回退）

当 Stage-aware 路径不适用（无
`write_todos`）或 LLM 失败时，回退到传统的全局摘要。系统调用一个更小、更快的模型来生成结构化的 `RoundSummary`：

```typescript
interface RoundSummary {
  results: string[]; // Agent 完成了什么
  fileChanges: FileChange[]; // 修改的文件及每个文件的描述
  facts: string[]; // 发现的关键事实
  keyDecisions: string[]; // 做出的决策及其理由
}
```

### 卸载路径

完整的轮次数据在摘要化之前会被持久化到外部存储（服务端为 Cloudflare R2，桌面端为本地文件系统）。卸载路径（例如
`tasks/abc123/round-3.json`）包含在摘要中，使 Agent 能够稍后通过 `read_file` 检索详细信息。

### 摘要模型

Tier 2 使用专用的压缩模型（通常比主 Agent 模型更小、更快）以最小化成本和延迟。模型 ID 在
`CompactionDeps.compactionModelId` 中配置。

### 冷却策略

在 Tier 2 调用之后，压缩器会记录结果 token 数（`lastSummaryTokens`）。它不会再次调用 Tier
2，直到当前 token 数显著超过该基线 — 防止每一步都触发昂贵的摘要化的反馈循环。

---

## 配置

`config.ts` 中的关键常量：

| 常量                     | 默认值 | 用途                                                    |
| ------------------------ | ------ | ------------------------------------------------------- |
| `BUDGET_RATIO`           | 0.8    | Token 预算占上下文窗口的比例                            |
| `TOOL_KEEP_RECENT`       | 6      | 完整保留的最近工具结果数量                              |
| `TOOL_TRUNCATE_CHARS`    | 1000   | 步骤内截断时传递给工具 `compact()` 钩子的字符预算       |
| `SUMMARY_KEEP_RECENT`    | 10     | LLM 摘要时保留最近的 tool parts 数量                    |
| `SUMMARY_COOLDOWN_RATIO` | 0.1    | 摘要冷却比例（上次摘要后 token 增长须达 budget × 此值） |
