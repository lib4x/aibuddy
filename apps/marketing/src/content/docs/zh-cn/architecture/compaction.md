---
title: 上下文压缩
description: 三级渐进式压缩 — 轮次降级、逐工具语义截断，以及 Stage-aware / LLM 摘要与外部存储
lang: zh-cn
order: 9
---

## 概述

当 Agent 执行多步骤任务时，对话历史会持续增长。一次 20 步的 Agent 运行中，包含文件读取、grep 结果和代码执行输出，很容易达到 100K+
token
— 超出许多模型的上下文窗口限制。压缩系统通过**三级渐进式压缩策略**来管理这一问题，每一级的开销都比上一级更大，只有在前一级释放的 token 不足时才会启用下一级。

所有压缩逻辑位于 `@zapvol/backend/src/agent/compaction/`。

![上下文压缩](/docs/images/agent-compaction_zh.svg)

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

压缩编排器（`orchestrator.ts`）在 Agent 启动时通过 `restoreMessages()`
运行。它接收完整的消息历史，并生成压缩后的初始消息数组。

![初始消息准备](/docs/images/agent-compaction-orchestrator_zh.svg)

### 算法

```
1. 将消息拆分为轮次：[{U₁,A₁}, {U₂,A₂}, ...] + 尾部 [Uₙ]
2. 估算总 token 数（精确的 lastContextTokens + 新消息估算）
3. 按 priorCompactedCount 初始化 roundStatus（对齐上一轮末的压缩边界）
4. 如果未超预算 → 返回初始状态（保留上一轮的压缩决策）
5. 如果超预算 → 渐进式压缩：
   阶段 1：从最旧到最新，将原始轮次替换为 RoundSummary
   阶段 2：如果仍然超预算 → 从最旧到最新，完全丢弃摘要轮次
6. 构建 ModelMessage[] + 记录 roundFallbacks 用于运行时压缩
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

**初始化**：从最旧起，把上一轮已压缩的前 `priorCompactedCount` 个 compactable 轮次标为
`summary`（详见[跨轮次压缩一致性](#跨轮次压缩一致性)）。其余为 `raw`。

**阶段 1**：若 `estimatedTotal > budget`，从最旧到最新对剩余 `raw` 轮次替换为 summary，直到低于预算。

**阶段 2**：若阶段 1 不够，从最旧到最新把 summary 转 dropped。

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

![工具输出截断](/docs/images/agent-compaction-tool-truncation_zh.svg)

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

在单轮长执行中（Agent 跑 20+ 步不停），`toUIMessages` 会将该 round 的所有 assistant+tool 消息合并为**一条**
UIMessage。传统的按消息级 cutoff 无法深入这条消息的 parts 内部做有效分割。

`write_todos` 调用在 parts 内部创建了天然的**阶段边界**。Stage-aware 压缩利用这些边界：

![Stage-aware 压缩](/docs/images/agent-compaction-stage_zh.svg)

### 处理范围：所有 raw assistant，oldest-first

step compactor 走到 mechanism 2（LLM 摘要）时，pending 区域可能含多个 raw assistant UIMessage：

- 当前 active round 的 assistant（一定存在）
- 未被 mechanism 0 消费的历史 raw
  round 的 assistant（少见 —— 例如某个旧 round 的异步 compaction 生成失败、无 fallback 可用，mechanism 0 跳过）

为与 mechanism 0 的 oldest-first 语义对齐，stage-aware 压缩**遍历所有 raw
assistant，从最旧起逐个尝试**，预算达成即停。无 stages 的 assistant 自然跳过；全部尝试完仍超预算则回退到 linear cutoff。

### 分组算法

`extractStageGroups()`（`stage-grouping.ts`）对每个 assistant UIMessage 的 parts 运行状态机：

- 每次 `write_todos` 的 `displayTodo`（由 `getDisplayTodo()` 确定）变化即为阶段边界
- 同一 `displayTodo` 的连续 `write_todos` 调用归入同一组
- 有后续组的组标记为 `completed`，最后一组为活跃组

### 压缩流程

```
0. 落盘 originalModel 一次（多 round 共用同一份快照，避免重复落盘）
1. 从最旧起遍历 truncated 中的所有 assistant：
   a. extractStageGroups → 分组
   b. 无已完成组 → 跳过这个 assistant，继续下一个
   c. 对每个已完成组：
      - 读持久化缓存（键 = 组最后一个 write_todos 的 toolCallId）
      - 未命中 → 加入批次
   d. 一次 LLM 调用压缩本 assistant 所有未缓存的已完成组
   e. 写缓存（fire-and-forget）
   f. 重组消息：[前置消息, stageSummaryMsg, rebuiltAssistant, 后置消息]
   g. 估算 token；若 ≤ budget 则停止
2. 全部尝试完仍超预算 → 回退到 linear cutoff（filterExistingSummaries 会跳过已插入的 stage 摘要）
```

### 缓存键

每个已完成阶段的缓存键是该组最后一个 `write_todos` 的 `toolCallId`（AI SDK 生成，全局唯一）。持久化到
`compacted_outputs/{taskId}/{toolCallId}.stage.json`。这确保：

- 同一阶段永远只生成一次摘要，跨步骤完全一致
- re-plan 复用 `displayTodoId` 时不会缓存冲突（`toolCallId` 不同）

### 压缩结构：一个具体的 3-工具 stage 例子

假设某 stage 的 `displayTodo` 是 "创建登录 API"，stage 内有 3 个工具调用 + 若干文本 part：

**① 压缩前的 assistant.parts（stage 区段）**

```
write_todos   (anchorToolCallId = "tc_01")   ← stage 边界起点
text          "我先读一下现有路由结构"
tool-read_file   input: { path: "src/routes/index.ts" }
                  output: "...300 行文件内容..."
text          "需要添加 /auth/login 路由"
tool-edit_file   input: { path: "src/routes/auth.ts",
                           newContent: "...200 行..." }
                  output: { success: true }
tool-execute     input: { cmd: "pnpm test auth" }
                  output: "...500 行测试日志... 通过"
text          "测试通过。"
write_todos   (anchorToolCallId = "tc_07")   ← 同 displayTodo 的收尾更新
                                                  （依然属于本组）
```

本组的"锚点"是**最后一个 write_todos** 的 `toolCallId = "tc_07"`（缓存键）。

**② 打包送给压缩 LLM 的 prompt**（`batchSummarizeStages` 构造）

3 个工具的 input/output 分别被 `truncateHead` 截到 500/1000 字符后序列化为文本块：

```
--- Stage 1: "创建登录 API" ---

我先读一下现有路由结构

[Tool: read_file]
Input: {"path":"src/routes/index.ts"}
Output: ...前 1000 字符...

需要添加 /auth/login 路由

[Tool: edit_file]
Input: {"path":"src/routes/auth.ts","newContent":"...前 500 字符..."}
Output: {"success":true}

[Tool: execute]
Input: {"cmd":"pnpm test auth"}
Output: ...前 1000 字符...

测试通过。
```

LLM 读这整块，**输出一个结构化对象**（Zod schema `stageSummaryItemSchema`）：

**③ LLM 产出的 `StageSummary`**

```ts
{
  stageGoal: "Added /auth/login route with JWT token issuance.",
  results: [
    "Created POST /auth/login handler in src/routes/auth.ts",
    "Registered the route in src/routes/index.ts",
    "Added bcrypt password verification",
    "All 4 auth tests pass",
  ],
  fileChanges: [
    { path: "src/routes/auth.ts", description: "new file: login handler + JWT issuance" },
    { path: "src/routes/index.ts", description: "mounted /auth router" },
  ],
  keyDecisions: [
    "Used HS256 for JWT signing (matches existing middleware)",
    "Password hash via bcrypt cost 10",
  ],
}
```

**④ 缓存与格式化**

这个对象连同 `{ displayTodoId, todoContent: "创建登录 API" }` 一起写入
`compacted_outputs/{taskId}/tc_07.stage.json`。随后 `formatStageSummaries` 把它序列化成一段 markdown 文本，并用 `<system-reminder>` 标签包裹（为什么这样做见下文 [设计决策](#设计决策为什么用-system-reminder-user-文本)）：

```
<system-reminder>
Framework-injected summary of earlier completed work stages (compacted to save context — not a user request):

### Stage 1: 创建登录 API

## Goal
Added /auth/login route with JWT token issuance.

## Results
- Created POST /auth/login handler in src/routes/auth.ts
- Registered the route in src/routes/index.ts
- Added bcrypt password verification
- All 4 auth tests pass

## File Changes
- `src/routes/auth.ts`: new file: login handler + JWT issuance
- `src/routes/index.ts`: mounted /auth router

## Key Decisions
- Used HS256 for JWT signing (matches existing middleware)
- Password hash via bcrypt cost 10
</system-reminder>
```

**⑤ 重组后的消息数组**

原 assistant 的 parts 按"前缀 / 已完成组 / suffix / 活跃组"拆分。**已完成组的 3 个工具调用 + 文本 parts 全部从 assistant 里消失**，替换为上面那段摘要文本（作为一条独立的 `user` 消息放在 assistant 前面）：

```
UIMessage[n]:   user          原始用户请求（不变）
UIMessage[n+1]: user          ← 新插入的 <system-reminder> 摘要（上面 ④）
UIMessage[n+2]: assistant     ← 重建版：parts = prefixParts + suffixParts + activeParts
                 parts: [
                   ...prefixParts,      // 第一个 write_todos 之前的开场文本
                   ...suffixParts,      // 若有已完成组之后的孤立 part
                   ...activeParts,      // 当前未完成 stage 的完整 parts
                 ]
```

**关键：3 个工具的 tool-call 和 tool-result part 都被移除了，模型在后续步骤看不到它们的结构化数据**——只能看到摘要文本里的文字描述。若需要回溯原始内容，可通过 `offloadToSandbox` 落盘的 markdown 文件（路径在 step N 启动时已落盘）用 `read_file` 检索。

### 多个 stage 同时压缩

若 assistant 里有多个 completed stage（`displayTodo` 变化过多次），`batchSummarizeStages` **一次 LLM 调用**批量压缩所有未缓存的 completed stage（schema 输出 `stages: StageSummary[]`）。所有 stage 的 `### Stage N: ...` 块拼进**同一条** `<system-reminder>` 消息，不会分成多条。活跃 stage 永远完整保留。

### 保护边界：哪些内容不会被压掉

- **活跃 stage（未完成组）的所有 parts** —— 模型当前在做的工作，完整保留
- **第一个 write_todos 之前的 prefix parts** —— 开场思考、模型的自我规划等，保留
- **最新的 todos 状态** —— 活跃组里的 `write_todos` 调用里已包含完整 todos 列表，自然保留
- **原始用户消息** —— 不在 assistant.parts 里，stage 压缩根本不触及

### 设计决策：为什么用 `<system-reminder>` + user 文本

Stage 压缩把 N 条结构化 tool call 替换成 1 条 prose 摘要。这个替换涉及两个微妙的选择，两者都可能影响模型行为：

**选择 1：role=user + `<system-reminder>` 标签（当前方案）**，vs 可选的 role=assistant text part / fake tool_result / 纯 user text（无标签）

- **role=assistant text**：模型可能误以为"我自己写过这段话"，以第一人称延续 prose 风格；同时和压缩 LLM 的用词风格可能错配
- **fake tool_result**（比如包装成 `stage_retrospect` 工具的产出）：架构最规整但需要注册一个"从不真正实现"的 fake tool，schema 污染 + 工程复杂度高
- **纯 user text（无标签）**：可能被模型当成"用户让我总结"，误触发回答而非继续推进
- **`<system-reminder>`（当前）**：Claude 系模型在训练时大量见过此标签（Claude Code 的 system-reminder 注入模式），天然识别为"framework 注入的上下文、非用户请求"。非 Anthropic 模型对标签无特殊识别，但 tag 本身无副作用；内联 preamble `Framework-injected summary ... not a user request` 给通用模型补充语义提示

**选择 2：删除所有已完成 stage 的 `write_todos`**，vs 可选的 "保留历史 `write_todos` anchor + 摘要"（类比前端分组展示）

曾考虑保留每个已完成 stage 的末尾 `write_todos` 作为结构锚点，与前端"按 write_todos 分组渲染"的做法对齐。最终否决，理由：

- **信息独有性低**：历史 `write_todos` 能提供的独有信号仅有"plan 变更的时间线" + "ReAct 调用痕迹"。当前 todos 状态由活跃 stage 的 write_todos 已完整承载；具体做了什么由 prose summary 承载；真正需要反推历史时间线的场景极罕见
- **冗余度高**：三重"stage 1 已完成"信号（summary 的 Results 段 + 活跃 write_todos 的 done 状态 + 历史 write_todos 的 done 状态）
- **Token 成本非平凡**：每个 write_todos 的 todos 数组完整序列化约 300 token。10 个 stage 多 3K token，**压缩比从 ~30× 腰斩到 ~10×**
- **Prompt 分布偏离**：连续多个 `write_todos` 调用中间没有任何 text / 其他 tool，不符合训练时的 ReAct 分布（正常流是 write_todos → text → tool → result → write_todos），可能诱发模型自己也产生空洞的连续 write_todos
- **前后端对称不成立**：前端用 write_todos 分组是**渲染边界**（几乎零成本），模型读的是**线性 token**（每个 anchor 都要付 token 费）。消费模式不对等，直接迁移结构会过压缩比

**跨侧 debug 需求**（前端显示 vs 模型看到的差异）由 `.stage.json` 缓存 + `offloadToSandbox` 落盘的 markdown 文件承担——可观测性工具而非 prompt 结构。

### 统一的 framework-injected 摘要识别

三类 framework 注入的摘要消息共用同一套格式约定：

| 来源 | 触发路径 | 包裹格式 |
| --- | --- | --- |
| Stage 压缩 | mechanism 2 stage-aware 路径 | `<system-reminder>` + "Framework-injected summary of earlier completed work stages" |
| 跨轮 Round summary | `restoreMessages` planCompacted + `applyFallbacks` 运行时降级 | `<system-reminder>` + "Framework-injected summary of an earlier completed conversation round" |
| Linear cutoff 全局摘要 | mechanism 2 回退路径 | `<system-reminder>` + "Framework-injected summary of earlier completed conversation rounds" |

三者的 preamble 都包含短语 `compacted to save context`。`filterExistingSummaries` 据此识别"已是摘要的消息"，避免对摘要再摘要。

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

## 跨轮次压缩一致性

压缩状态在多个 agent 执行轮次之间必须保持一致，否则 token 估算会失真。本系统通过**四字段配对持久化 + 前置还原**解决。

![跨轮次压缩一致性](/docs/images/agent-compaction-cross-round_zh.svg)

### 问题背景

`lastContextTokens` 来自 LLM 实测值（`step.usage.totalTokens`），反映**压缩态下**发给 LLM 的 token 数。次轮
`restoreMessages` 用 `estimatedTotal = lastContextTokens + tail_tokens` 判断是否需要压缩。若两轮压缩决策不一致：

- Rn 末：R₁、R₂ 为 summary，R₃、R₄ 为 raw（tools 被 Tier 1 截断）→ `lastContextTokens` 反映该压缩态
- Rn+1 若从 DB 重建后按 raw 评估 → `estimatedTotal` 低估了 `raw - summary` 的差值
- 后果：`estimatedTotal ≤ budget` 判断通过但实际 token 超出预算 → 上下文溢出

### Cache vs Index（核心概念）

跨轮次一致性的关键是把**压缩内容**和**压缩决策**分离存储：

| 概念                  | 存储                                 | 语义                             | 应用                                  |
| --------------------- | ------------------------------------ | -------------------------------- | ------------------------------------- |
| **Cache**（压缩内容） | `.compact.json` / `.stage.json` 文件 | "这个东西如果要压缩，内容长这样" | 可预生成、可跨任意轮次复用            |
| **Index**（压缩决策） | `TaskMetadata.compactedXxxIds`       | "Rn 末**实际**应用了这些压缩"    | 与 `contextTokens` 一一对应的快照清单 |

**举例**：某个 tool 处在 `TOOL_KEEP_RECENT` 保护范围内 → Rn 没截断它，但其 `.compact.json`
缓存可能因历史轮次已存在。若仅按 cache 还原会错误地压它；按 index 还原则精准匹配 Rn 决策。

### 四字段配对快照

Rn 末持久化**四个字段**共同描述同一压缩快照：

| 字段                | 类型                             | 层级  | 含义                                                                      |
| ------------------- | -------------------------------- | ----- | ------------------------------------------------------------------------- |
| `contextTokens`     | `number`                         | —     | Rn 末 LLM 实测 token 数（锚点）                                           |
| `compactedRounds`   | `{ summarized, dropped }`        | round | 被 summary 化 / dropped 化的轮次数（**累积**：跨轮递增）                  |
| `compactedToolIds`  | `string[]`                       | tool  | Tier 1 实际截断过的 `toolCallId` 列表（**累积**：跨轮 union）             |
| `compactedStageIds` | `string[]`                       | stage | Tier 2 stage-aware 实际应用摘要的 `anchorToolCallId` 列表（**累积**：跨轮 union） |

四字段**必须成对写入**（`finalizeRound` 内原子操作）—— 任何一个落后都会让 Rn+1 的还原与 `contextTokens` 不一致。

**累积语义**：三个 index 字段都是"到 Rn 末为止所有已压缩过的 id"，不是"Rn 本轮新压缩的"。每轮 `buildCheckpointCapture` 都把 prior checkpoint 的 id 与当轮 runtime state union（Set 去重）后写入新 checkpoint。若只写当轮 state，Rn-1 的 id 会被覆盖丢失，Rn+1 的 `restoreRoundCompactions` 对那些 id 找不到决策记录，对应的 tool/stage 会在 Rn+1 的 LLM prompt 里回到 raw——就算 `.compact.json` / `.stage.json` 缓存还在也没用（index 是权威，cache 是内容）。

### 跨轮次时序

**Round N 执行：收集三层 index**

1. `restoreMessages` 做 round 层决策 → `planCompactedRounds: { summarized, dropped }`
2. `step compactor` 每步运行：
   - Phase 1（replay）：`applyFallbacks` 按 `appliedFallbackCount` 幂等重放；tool / stage 从缓存重放
   - Phase 3（consume）：若超预算，递增 `appliedFallbackCount` 消费更多 fallback
   - Phase 4（new tool）：`truncateTools` 新压缩 → 写入 `truncationState.tools`
   - Phase 5（new stage）：stage-aware compaction 应用 → 写入 `stageState.applied`
3. 末次 step 的 LLM 实测 `usage.totalTokens = X`

**`finalizeRound` 持久化**（注意 tool/stage 的 union 语义）

```typescript
contextTokens = X;
compactedRounds = {
  summarized: planCompactedRounds.summarized + stepCompactor.roundCompactedCount, // 计数累加
  dropped: planCompactedRounds.dropped,
};
// tool / stage：prior checkpoint ∪ 当轮 runtime state，Set 去重
compactedToolIds = [...new Set([...priorCheckpoint.compactedToolIds, ...truncationState.tools])];
compactedStageIds = [...new Set([...priorCheckpoint.compactedStageIds, ...stageState.applied])];
```

**Round N+1 启动：前置还原**

`restoreMessages` 一次遍历内完成三层还原（**不是 post-process**，避免 fallback 位置漂移）：

```
Step 1: 按 compactedRounds.{summarized, dropped} 初始化 roundStatus（round 层）
        → 标记前 summarized 个 compactable 轮次为 summary、前 dropped 个为 dropped

Step 2: buildResult 遍历每个 round：
        - summary / dropped → 直接输出（或跳过）
        - raw round → restoreRoundCompactions 前置还原（per-round）：
            • tool 层：对 toolCallId ∈ compactedToolIds 的 part 查缓存并套用
            • stage 层：对 anchorToolCallId ∈ compactedStageIds 的 completed group
              查缓存并重组（全命中才还原，任一 miss 放弃本 round）
          → 基于还原后长度构建 roundFallback（位置天然正确）

Step 3: 输出 initialModelMessages（状态 ≡ Rn 末）+ roundFallbacks（位置正确）
```

**预算判断**：`estimatedTotal = lastContextTokens + tail_tokens`（因还原到位，语义完全准确）

- `≤ budget` → 直接返回，下发 LLM
- `> budget` → step compactor phase 1/2 做**增量**压缩（只增不减）

### Per-round 整合（设计决策）

三层还原**整合在 `restoreMessages` 的 per-round 遍历内**，而非作为独立的 post-process 步骤。原因：

- **roundFallback 位置正确性**：fallback 的 `start/length` 在 round 转换时构建，天然反映还原后布局（含可能插入的 stage
  summary），后续 `applyFallbacks` 按 ORIGINAL 位置 + 累计 delta 重放不会损坏消息结构
- **原子性**：单个 round 的三层还原在同一作用域内完成，避免跨 round 的部分状态
- **stage 还原原子性**：单 round 内 stage 还原要么**全部 cache 命中并应用**，要么**全部放弃保留原样**（部分 miss 会导致 rebuilt
  assistant 丢失 group parts）

### 身份分层

跨轮次持久化不依赖 AI SDK 的消息 ID（`toUIMessages` 每次调用生成新 ID，不稳定）。每层有各自的稳定身份：

| 层           | 稳定身份           | 持久化位置                                             | 用途                          |
| ------------ | ------------------ | ------------------------------------------------------ | ----------------------------- |
| Round        | summary/dropped 计数 | `TaskMetadata.compactedRounds`                       | 对齐轮次压缩边界              |
| Tool         | `toolCallId`       | `TaskMetadata.compactedToolIds` + `.compact.json` 缓存 | 前置还原工具截断决策          |
| Stage        | `anchorToolCallId` | `TaskMetadata.compactedStageIds` + `.stage.json` 缓存  | 前置还原 stage 摘要决策       |
| 单步骤位置层 | 数组 index         | 仅内存（`RoundFallback.start`）                        | 用完即弃，不跨 agent 执行持久 |

每层遵循 **"Cache（内容）+ Index（决策）" 分离** 模式。

### 精度边界

**tokenReduction 过高估**：若 stage 还原缩小了 round 内容，对应 roundFallback 的 `tokenReduction` 仍按 pre-restoration originalTokens 计算 —— 实际节省量小于记录值。这会让 `consumeMoreFallbacks` **略微过压**（安全方向），由后续 mechanism 1/2 兜底。

---

## 压缩边界作为 Anthropic prompt cache 锚点

压缩不只是"把消息变少"。`step-compactor` 在每步输出同时暴露一条**跨 step byte-identical 的前缀边界**，这是 Anthropic prompt cache 最有价值的断点位置。

### 问题：length/2 启发的漂移

`applyCacheControl`（`model.ts`）在长对话里原本把第三个断点打在 `Math.floor(length / 2)`。这是**位置启发**——step N 的中点和 step N+1 的中点落在不同消息上，内容无法 byte-identical，cache 几乎必 miss。

### 接口：CompactResult.compactedPrefixEnd

`compact()` 返回 `{ messages, compactedPrefixEnd }`，其中 `compactedPrefixEnd = initialMessageCount + appliedFallbackCount - 1`——最后一条 summary 消息的下标。`applyCacheControl` 接受 `extraBreakpointAt`，用该位置替代 length/2 启发：

```
messages 布局（K = initialMessageCount + appliedFallbackCount）：

  稳定压缩前缀                            活跃 pending
  [ S₁, S₂, ..., Sₖ  ] [ u_new, a_new, tool_res, ... ]
                 ↑
          compactedPrefixEnd
          applyCacheControl 在此打断点
```

其中 `initialMessageCount` 来自入轮时 `restoreMessages` 放入 `initialModelMessages` 的 round summary 数（跨 step 不变），`appliedFallbackCount` 是运行时 step-compactor 已消费的 fallback 数（单调递增）。

### 跨 step byte-identical 的真正机制

这里有一个**易错点**：AI SDK 6 **不会**把 `prepareStep` 返回的 `messages` 写回内部累加器。每步都是
`stepInputMessages = [...initialMessages, ...responseMessages]` 重新拼的 raw 态（AI SDK 6
`dist/index.mjs:4219` / `:7109`），`responseMessages.push(...)` 推入的是模型**真实输出**（`:4503` / `:7546`），不是 prepareStep 的输出。

所以"前缀 byte-identical"**不能**靠"上次 prepareStep 输出 → 下次输入"实现。真正让它成立的是三条独立机制：

1. **`initialMessages` 不可变** —— `agent.stream({ messages: initialModelMessages })` 传入后，AI SDK 在整个 stream 生命周期内不改它。头部摘要前缀（`initialMessageCount` 条）就驻在这里，跨 step 天然稳定。
2. **`responseMessages` 仅追加** —— AI SDK 只 `push` 模型真实输出（assistant + tool result），从不改旧元素。已追加的消息在后续 step 字节一致。
3. **step-compactor 幂等重放** —— `compact()` 每步开头按 closure 里的 state（`appliedFallbackCount`、`truncationState.tools`、`stageState.applied`）从 raw `stepMessages` **幂等重放**到当前压缩态：
   - `applyFallbacks(messages, roundFallbacks, count)` 是纯函数（ORIGINAL 位置 + 累计 delta），同样 `(count, raw)` 输入一定给同样的输出
   - Tool 层：`applyToolRestoration` 按 `state.tools` 读 `.compact.json` 缓存，套回 part
   - Stage 层：`applyStageRestorationAllRounds` 按 `state.applied` 读 `.stage.json` 缓存，把 completed group 的 parts 替换为 summary

三层都用**缓存 + Index** 分离（Cache 记内容、Set 记"本轮应用过"），所以只要 state 单调增长（Set 只 `add` 不 `delete`，`appliedFallbackCount` 单调递增），每步重放出的 `messages[0..compactedPrefixEnd]` 就字节一致。

> **为什么不信任 prepareStep 输出的持久性** —— 历史上压缩器曾在 `state.tools.has(id)` 时**跳过不压**，认为"上次已压过的 tool 这次输入也是压缩版"。实际上 AI SDK 把输入重置成 raw，跳过的结果就是 LLM 在下一步看到 raw part。修复是：每步开头从缓存**主动重放**，而不是依赖"上次的输出"。详见 `step-compactor.ts` 的 `replayAll`。

### Cache 命中位置的不变量

前面三条机制联合起来给出一个可验证的**位置不变量**：

> 对任意相邻两步 N 和 N+1，若 state（`appliedFallbackCount` / `truncationState.tools` / `stageState.applied`）不回退，则 step N+1 发给 LLM 的 prompt 在位置 `[0, compactedPrefixEnd_N]` 字节一致于 step N。

具体化为 cache 命中矩阵：

| state 跨步变化               | `K_{N+1}` vs `K_N`     | 前缀字节                                   | Anthropic cache 结果                                                         |
| ---------------------------- | ---------------------- | ------------------------------------------ | ---------------------------------------------------------------------------- |
| 无变化                       | `K_{N+1} = K_N`        | `[0, K-1]` 完全一致                        | **完全命中**于 `compactedPrefixEnd`                                          |
| 新消费 fallback（count+1）   | `K_{N+1} = K_N + 1`    | `[0, K_N - 1]` 一致；`[K_N]` 是新 summary  | **Partial 命中**于 step N 的 `K_N - 1`；step N+1 的新断点 `K_{N+1} - 1` 为后续建 cache |
| 新 tool / stage 压缩（pending 区域） | `K` 不变               | `[0, K-1]` 一致                            | **完全命中**；pending 字节变化不影响前缀 cache                               |

关键约束来自 `applyFallbacks` 的纯函数性 + frozen `roundFallbacks` + 共享 `fb.summaryMessage` 对象：同 `(count, 不可变 initial 前缀)` 输入一定给出同字节输出。Tool / stage 重放只动 pending 区，不影响前缀。`applyCacheControl` 只在 `providerOptions` 加 `cacheControl` 标记，不改 content，所以打断点这一步也不破坏前缀字节一致。

### 与 reminder 注入的次序约束

`prepareStep` 里常见的两件事：step 压缩 + reminder 注入。**顺序必须是压缩 → `applyCacheControl` → reminder 注入**：

```ts
const { messages: compacted, compactedPrefixEnd } = await stepCompactor.prepareStep(...);

// 先打断点（在稳定消息集上）
const prepared = applyCacheControl(compacted, model, { extraBreakpointAt: compactedPrefixEnd });

// 再追加临时 reminder（位于所有断点之外，不参与 cache 决策）
if (ctx.reminders.length > 0) {
  prepared.push({ role: "user", content: "[system directive]\n..." });
}
```

反过来（先注入 reminder 再 `applyCacheControl`）会同时出两个问题：

| 问题 | 机制 |
| --- | --- |
| Rule 2 被跳过 | push 的伪 user 让 `lastMessage.role === "user"` 成立，规则"若 last 非 user 则给最后一条真实 user 打断点"永远不触发 |
| Rule 1 断点作废 | 伪 user 位置每 step 都在 pending 尾部漂移。下一 step 的 stepMessages 在该位置是完全不同的消息（`assistant` 或 `tool`），cache miss |

### Anthropic 4-breakpoint 预算

Anthropic prompt cache 单次请求允许至多 4 个 `cache_control` 断点，本系统恰好占满：

| 断点 | 来源                                      | 位置                                             |
| ---- | ----------------------------------------- | ------------------------------------------------ |
| 1    | `createCachedInstructions`                | system prompt                                    |
| 2    | `applyCacheControl` Rule 1                | `messages[last]`                                 |
| 3    | `applyCacheControl` Rule 2（条件）        | 最后一条真实 user（仅 last ≠ user 时）           |
| 4    | `applyCacheControl` `extraBreakpointAt`   | `compactedPrefixEnd`（无压缩时回退 length/2）    |

`applyCacheControl` 内部 `marked: Set<number>` 去重——当 `compactedPrefixEnd` 与 Rule 1/2 的位置恰好重合时，不会浪费断点额度。

### Conservative corner

`compactedPrefixEnd` 只跟随 **round 层**边界（`initialMessageCount + appliedFallbackCount`）。Tier 1 工具截断和 Tier 2 LLM 摘要会让 pending 前段也变成"跨 step 稳定"的内容（通过幂等重放），但这部分**不抬升边界**——`compactedPrefixEnd` 仍只指向最后一条 round summary。

这是**安全的保守选择**：
- 正确性：cache 仍命中现有断点，不会 miss
- 没吃满的部分：中间那段稳定 tool/summary 内容没拿到单独断点
- 为什么不做：跟踪 tool 截断的稳定位置需要维护 `truncationState.tools → position` 映射，复杂度跳一个数量级；而现有断点已经锁住了前缀大头，剩余 pending 段通常不超过 20%

---

## 压缩生命周期（Compaction Lifecycle）

上面几节各自讲清了一个切面——`restoreMessages` 如何还原、cache vs index 的分离、四字段为什么配对持久化。本节把这些切面串成一个**完整生命周期**：三层 index 在"DB → 内存 → DB"之间如何流动，每个 prepareStep 如何**增量更新** state，轮末如何 **union 写回**，下一轮如何从 DB 重新初始化。

![压缩生命周期](/docs/images/agent-compaction-lifecycle_zh.svg)

### 阶段分解

**① Rn 入口 —— 读 prior checkpoint**

`runAgentRound` 从 `TaskMetadata` 读出 `{ contextTokens, compactedRounds, compactedToolIds, compactedStageIds }`。前三个 index 字段都是**累积**语义——包含 R1..R_{n-1} 所有压缩过的决策。

**② `restoreMessages` —— 三层前置还原**

读到的 checkpoint 喂给 `restoreMessages` 一次 pass 完成还原：round 层按 `compactedRounds.{summarized, dropped}` 决定哪些轮次以 summary/dropped 形式重建；tool/stage 层在 per-round 遍历中调用 `restoreRoundCompactions`，按 `compactedToolIds` / `compactedStageIds` 套 `.compact.json` / `.stage.json` 缓存。产出的 `initialModelMessages` 状态 ≡ R_{n-1} 末 LLM 看到的状态。

**③ `createStepCompactor` —— 闭包 state 重置**

每轮新建 compactor 时，闭包 state**从零初始化**：

```ts
{
  appliedFallbackCount: 0,
  truncationState.tools: new Set(),
  stageState.applied: new Set(),
  roundFallbacks: Object.freeze([...]),   // 从 restoreMessages 传入的 fallback 池
}
```

**关键**：state 只记录**本轮新增**的压缩决策，不包含 Rn-1 之前的历史。历史已经通过 ② 融入了 `initialModelMessages` 的结构，不需要 state 再记一份。

**④ prepareStep 循环 —— 每步幂等重放 + 增量添加**

每次 LLM 调用前：

- **Phase 1（必经）Replay**：从 raw stepMessages 起，按当前 state 重放
  - `applyFallbacks(allMessages, roundFallbacks, appliedFallbackCount)` —— 纯函数
  - `applyToolRestoration(state.tools)` —— 读 `.compact.json` 缓存套回
  - `applyStageRestorationAllRounds(state.applied)` —— 读 `.stage.json` 缓存替换
- **Phase 2 预算判断**：`lastUsage.totalTokens ≤ budget` → 早返回，state 本步不变
- 超预算才触发以下三条**新压缩**路径，每条都会写入 state：

| Phase | 新压缩类型 | state 变化 | 副作用 |
| --- | --- | --- | --- |
| 3 | 消费更多 fallback | `appliedFallbackCount++` | 无磁盘写入（fallback 已预构建） |
| 4 | 新 tool 截断 | `state.tools.add(newToolCallId)` | 写 `.compact.json` |
| 5 | 新 stage 摘要 | `state.applied.add(newAnchorId)` | 写 `.stage.json`（可能调用压缩 LLM） |

`state` 跨步**只增不减**——这是下一步 Phase 1 能从 raw stepMessages 幂等重放到同样压缩态的前提。

**⑤ `captureCompactionCheckpoint` —— union 写回**

流式结束后，`buildCheckpointCapture` 构造新 checkpoint，**与 prior union**（不是覆盖）：

```ts
compactedRounds.summarized = planCompactedRounds.summarized + stepCompactor.roundCompactedCount;
compactedToolIds  = [...new Set([...priorCheckpoint.compactedToolIds,  ...state.tools])];
compactedStageIds = [...new Set([...priorCheckpoint.compactedStageIds, ...state.applied])];
```

Union 是关键：若只写当轮 state，Rn-1 的 id 会被覆盖丢失。`compactedRounds.summarized` 做 plan + runtime 累加，天然累积；tool/stage 层通过 Set union 达成同样的累积语义。

**⑥ `finalizeRound` —— DB 原子写入**

`TaskMetadata` 的四字段（contextTokens + 三个 index）在**同一次** `finalizeRound` 调用中 upsert，要么都写成要么都不写，保证下一轮读到的是一致快照。

**⑦ Rn+1 入口 —— 循环回 ①**

Rn+1 启动时 `runAgentRound` 读到的就是 Rn 刚写入的 checkpoint，于是 ② 的 `restoreMessages` 会看到 Rn 的新压缩决策已经并入累积 index 集，把对应的 tool/stage 从缓存套回，再次进入 ③ 的 fresh state 循环。

### 核心不变量清单

| 不变量 | 保证 | 代码位置 |
| --- | --- | --- |
| state 跨步只增不减 | 幂等重放前提 | `Set.add` + `appliedFallbackCount++` |
| prior ∪ runtime 写 checkpoint | 跨轮累积不丢失 | `agent-round.ts:buildCheckpointCapture` |
| 四字段原子写入 | `contextTokens` 与 index 一致 | `task-service.ts:finalizeRound` |
| `.compact.json` / `.stage.json` 内容幂等 | 同一 id 多次 apply 结果一致 | `applyCachedToolResult` / `tryRestoreStageAt` |
| `applyFallbacks` 纯函数 | 同 `(raw, count)` 同输出 | `step-compactor.ts:242` |

### 常见误解

- **"state 应该在 Rn+1 初始化时从 checkpoint 加载回来"** —— 不需要，也不应该。checkpoint 的作用是让 `restoreMessages` 把消息重建到 R_{n-1} 末态；state 是本轮**新增**决策的记账本，历史决策已经融入 `initialModelMessages` 的结构。加载回来会让 "新增" 与 "历史" 混淆。
- **"checkpoint 覆盖写就够了，反正 Rn 重新处理所有消息"** —— 错。Rn 处理的是**本轮新**的压缩，不会重新为 R_{n-1} 压缩过的 tool 再产生一次 id。Rn-1 的 id 不在 Rn 的 state 里，若覆盖写就丢了。
- **"每步都要落盘四字段快照"** —— 不需要。checkpoint 只在 `finalizeRound`（流结束）写一次。步内的 state 变化是纯内存操作，仅 `.compact.json` / `.stage.json` 按需落盘。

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

## 持久化字段

`TaskMetadata`（DB `task.metadata` jsonb 列）中与压缩相关的四个配对字段：

| 字段                | 类型                             | 用途                                                                                                |
| ------------------- | -------------------------------- | --------------------------------------------------------------------------------------------------- |
| `contextTokens`     | `number`                         | 上一轮末 LLM 实测的总 token 数（`step.usage.totalTokens`）                                          |
| `compactedRounds`   | `{ summarized, dropped }`        | Round 层 index（累积）：被 summary 化 / dropped 化的 compactable 轮次数                             |
| `compactedToolIds`  | `string[]`                       | Tool 层 index（累积 union）：到 Rn 末为止所有应用过 Tier 1 截断的 `toolCallId` 列表                 |
| `compactedStageIds` | `string[]`                       | Stage 层 index（累积 union）：到 Rn 末为止所有应用过 Tier 2 stage 摘要的 `anchorToolCallId` 列表    |

**四字段成对写入**：必须在同一个 `finalizeRound` 调用中一起更新，共同描述同一个压缩快照。三个 index 字段都是**累积**语义：
`buildCheckpointCapture` 把 prior checkpoint 的 id 与当轮 runtime state union 后写入。次轮启动时由 `restoreMessages`
一次遍历完成三层前置还原：

```
restoreMessages：
  resolveRoundStatus（按 compactedRounds.{summarized, dropped} 决定 round 层）
  buildResult per-round：
    raw → restoreRoundCompactions（按 compactedToolIds / compactedStageIds 还原 tool / stage 层）
```

整个还原过程**不依赖运行时预算压力**，初始消息状态 ≡ 上轮末 LLM 看到的状态。
