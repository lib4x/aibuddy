---
title: 上下文压缩
description: 四级渐进式压缩 — Ct 工具截断、Cs 段摘要、Cr 整轮折叠、Drop 兜底，配合 hysteresis 防颠簸
lang: zh-cn
order: 9
---

## 概述

当 Agent 执行多步骤任务时，对话历史会持续增长。一次 20 步的 Agent 运行中，包含文件读取、grep 结果和代码执行输出，很容易达到 100K+
token
— 超出许多模型的上下文窗口限制。压缩系统通过**四级渐进式压缩策略**来管理这一问题，每一级的开销和信息损失都比上一级更大，只有在前一级释放的 token 不足时才会启用下一级。

> **完整状态机定义**见
> [`compaction-state-machine.md`](/docs/zh-cn/architecture/compaction-state-machine)。本文档聚焦于"实现层 / 集成"，状态机定义的不变量、tier 顺序、保护规则在那里。

所有压缩逻辑位于 `@zapvol/backend/src/agent/compaction/`。

![上下文压缩](/docs/images/agent-compaction_zh.svg)

### Round vs Loop vs Step —— 术语消歧

压缩系统横跨两个抽象层，每层有自己的词汇。混用这些词会让本文剩余部分无法理解，先把它们钉死：

| 层     | 术语                               | 含义                                              | 生命周期           | 归属                      |
| ------ | ---------------------------------- | ------------------------------------------------- | ------------------ | ------------------------- |
| 对话层 | **round**                          | 一个 `(user, assistant)` 消息对，持久化在 DB      | 持久               | 本系统                    |
| 执行层 | （一次 **`agent.stream()`** 调用） | 一次 ReAct 调用，产出一个 round 的 assistant 响应 | 一次调用的生命周期 | AI SDK 的 `ToolLoopAgent` |
| 子迭代 | **step**                           | 一次调用内的一次 LLM call + 其工具调用            | 一次 LLM 往返      | AI SDK 内部               |

对应关系：**一个 round = 一次 `agent.stream()` 调用 = 多个 AI SDK step**。AI SDK 6 把它的执行模型叫"tool-use
loop"（这就是 `ToolLoopAgent` 类名的由来），但**它并不把 "loop" 当名词**指代"一次调用"——调用就叫 `agent.stream()` /
`agent.generate()`。AI SDK 没有"round"概念，因为它不管对话历史持久化，这是调用方的责任。

**本代码库统一使用 "round"** 指代对话对的概念（`runAgentRound`、`compactedRounds`、`RoundSummary`、`Cr` =
Compact-round、`roundReplacements`）。压缩操作在**对话层**——决定 DB 里存什么、下次 LLM 调用看到什么——不在 step-loop 层（AI
SDK 内部调度）。本文出现 "round" 都指对话对；出现 "step" 都指一个 round 内的一次 prepareStep → LLM call 循环。

---

## 四级架构（Ct / Cs / Cr / Drop）

| Tier     | 命名（spec）                   | 策略                                                    | 开销                          | Token 缩减   |
| -------- | ------------------------------ | ------------------------------------------------------- | ----------------------------- | ------------ |
| **Ct**   | **Compact-tool**（per-tool）   | 单 tool 的 `compact()` 钩子（结构化截断 + LLM）         | O(n) 逐 tool（受限并发）      | 因工具而异   |
| **Cs**   | **Compact-stage**（per-stage） | Stage-aware（write_todos 分组）/ Linear cutoff（回退）  | O(n) + LLM 调用               | 每轮 80–95%  |
| **Cr**   | **Compact-round**（per-round） | 把整 round 折叠成预计算的 `RoundSummary`                | O(1) 替换（零 LLM，已预生成） | 每轮约 90%   |
| **Drop** | **Drop tier**（D0/D1/D2）      | 无 LLM 固定 placeholder（D1）+ ContextLengthError（D2） | O(1) 替换 + 落盘              | > 90% 节省比 |

**两道阈值（hysteresis）**（防颠簸）：

- **Trigger** = `budget` = `(W - W_system - W_tools - W_output) × BUDGET_RATIO` —— 超过即触发压缩
- **Stop** = `target` = `budget × HYSTERESIS_TARGET_RATIO` —— 实际压到此值才停（默认 0.85）

> trigger > stop 留出 15% 余量给本步新增 tool_result + tokenizer 误差，避免每步刚跨阈值都重新触发压缩。

---

## 编排器：初始消息准备

压缩编排器（`orchestrator.ts`）在 Agent 启动时通过 `prepareInitialMessages()`
运行。它接收完整的消息历史，并生成压缩后的初始消息数组。

![初始消息准备](/docs/images/agent-compaction-orchestrator_zh.svg)

### 算法

```
1. 将消息拆分为轮次：[{U₁,A₁}, {U₂,A₂}, ...] + 原始尾部 [Uₙ]
2. sanitizeOversizeTail —— 单个 text part > budget × TAIL_CEILING_RATIO 时落盘换占位
   （Cr 无能为力：tail 未配对，不在任何 round 内；不预处理则用户单次粘贴巨量文本
   就让首个 LLM 调用穿顶）
3. 估算总 token 数（精确的 lastContextTokens + 净化后的 tail 估算）
4. 按 prevCompactedCount 初始化 roundStatus（对齐上一轮末的压缩边界）
5. 如果未超预算 → 返回初始状态（保留上一轮的压缩决策）
6. 如果超预算 → 渐进式压缩：
   阶段 1：从最旧到最新，将原始轮次替换为 RoundSummary
   阶段 2：如果仍然超预算 → 从最旧到最新，完全丢弃摘要轮次
7. 构建 ModelMessage[] + 记录 roundReplacements 用于运行时压缩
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

**初始化**：从最旧起，把上一轮已压缩的前 `prevCompactedCount` 个 compactable 轮次标为
`summary`（详见[跨轮次压缩一致性](#跨轮次压缩一致性)）。其余为 `raw`。

**阶段 1**：若 `inputTokens > budget`，从最旧到最新对剩余 `raw` 轮次替换为 summary，直到低于预算。

**阶段 2**：若阶段 1 不够，从最旧到最新把 summary 转 dropped。

### 轮次回退

对于仍为 `raw` 的轮次，编排器会记录**回退条目**
— 每个条目包含消息数组中的位置范围、预构建的摘要消息以及预期的 token 缩减量。运行时步骤压缩器可以在不进行 LLM 调用的情况下直接替换这些轮次。

---

## 运行时步骤压缩

`createStepCompactor()` 函数返回一个闭包，在 Agent 执行期间**每次 LLM 调用之前**运行（`prepareStep` 回调）。按 spec
§8.4 的 tier 顺序（信息损失递增）调用：

### Phase 1：重放（Replay）

每步开头从 raw `stepMessages` 起，按当前 closure state 幂等重放所有历史压缩决策（`appliedCrCount` /
`toolCompactionState.applied` / `stageState.applied`）。AI SDK
6 不会把 prepareStep 返回的 messages 写回累加器，所以"前缀稳定"靠这一步重新产生（详见后文
[跨 step byte-identical](#跨-step-byte-identical-的真正机制)）。

### Phase 2：预算判断

读 `getLastStepTotalTokens()`（= 上一步 `usage.totalTokens` + 新 tool_results 的 tail 增量），与 `budget`
比较。未超 → 直接返回。

### Phase 3：Ct（per-tool 压缩）

对未在 `state.applied` 的 tool parts 调 `compact()` 钩子（结构化截断 + 可选 LLM）。stop 用
`target`（hysteresis）。详见下方 [Ct — 工具压缩](#ct--工具压缩)。

### Phase 4：Cs（per-stage / linear cutoff 摘要）

Ct 不够时，先尝试 **Stage-aware 路径**：如果 assistant 消息中包含 `write_todos`
调用，按阶段分组压缩，每个已完成阶段生成独立摘要。无 `write_todos` 时回退到 **linear cutoff**：把 `[0..cutoff]`
区间的消息合并成一条摘要。详见下方 [Stage-aware 压缩](#stage-aware-压缩)。

**冷却机制**防止过度的摘要调用 —— Cs 调用之后跟踪结果 token 数，只有当 token 数显著超过该基线时才会重新调用。

### Phase 5：Cr（per-round 整轮折叠）

Cs 不够时，反应式消费 `roundReplacements`（由 `prepareInitialMessages` 在轮起点构建，每个 fallback 是预计算的
`RoundSummary`）—— 把最旧的非保护轮整 round 替换成单条 user-role summary
message。零 LLM 调用（precompute 已落地）。详见下方 [Cr — 整轮折叠](#cr--整轮折叠)。

### Phase 5 ↔ Orchestrator —— 两者如何协作

Phase
5 和 orchestrator 表面上都在"把 round 换成 summary"，但它们操作的 round 集合**不相交**，并且通过一组固定的 handoff 接口交换工作 —— 这是协作而不是重复。Orchestrator 在轮起点把 round 划分为 3 种 status，把结果交给 step-compactor 的闭包，step-compactor 之后每个 step 都基于这份 handoff 工作。

![编排器 → 步进压缩器 协作](/docs/images/agent-compaction-handoff_zh.svg)

**分流口** —— `buildResult` 对 `roundStatus[i]` 的 switch 是关键划分：

- `"summary"` round（数量 = 上一轮 checkpoint 的 `prevCompactedRounds.summarized`）→ 写一条 user-role summary 消息进
  `initialModelMessages` 前缀，**永不**到 `roundReplacements.push`。
- `"dropped"` round → 完全跳过（无消息、无 fallback）。
- `"raw"` round → 保留原消息 **并且** push 一条 `RoundReplacement{start, length, summaryMessage, ...}`
  进数组。这是 Phase 5 唯一能折叠的 round 集合。

**Handoff 接口** —— `InitialMessagesResult` 把 4 个东西从 orchestrator 传给 step-compactor 的闭包：

| 字段                   | 类型                    | 生命周期                          | 使用方                                                                              |
| ---------------------- | ----------------------- | --------------------------------- | ----------------------------------------------------------------------------------- |
| `initialModelMessages` | `ModelMessage[]`        | 整轮 frozen（AI SDK 永不 mutate） | 直接传给 AI SDK `agent.stream({messages})`                                          |
| `summarizedRoundCount` | `number`                | 轮内不可变                        | step-compactor 的 `compactedPrefixEnd` 公式                                         |
| `roundReplacements`    | `RoundReplacement[]`    | 闭包内 `Object.freeze` 冻结       | Phase 1 replay（`applyRoundReplacements`）+ Phase 5 `activateMoreRoundReplacements` |
| `setupCompactedRounds` | `{summarized, dropped}` | 由 `agent-round.ts` 在轮末读取    | `createCheckpointCapture` 把 `summarized + appliedCrCount` 写回                     |

**不相交不变量** —— 每条 fallback 的 `start ≥ summarizedRoundCount`。Summary 前缀驻留在
`initialModelMessages[0 .. summarizedRoundCount - 1]`，被 AI SDK frozen；`applyRoundReplacements`
切片范围全在前缀之后。所以 Phase 1 replay 的 `applyRoundReplacements` 永远碰不到已摘要前缀。

**两个计数器组合** —— `compactedPrefixEnd = summarizedRoundCount + appliedCrCount - 1`。轮末 `createCheckpointCapture`
把 `setupCompactedRounds.summarized + stepCompactor.roundCompactedCount` 写回作为下一轮的
`prevCompactedRounds.summarized`，同一个分流口再次读取它。是分层接力而不是重复工作。

### Phase 6：D1 dropTools（无 LLM placeholder 兜底）

Ct + Cs + Cr 都跑完仍 > budget 时，最后一道护栏：把所有未在 `state.applied` 的大 tool
part 替换成固定 placeholder（`makeDropToolCacheEntry` 生成的 cache 条目，节省比 > 90%）。stop 用 `budget` 而非
`target`（drop 是底线，到 budget 即放行）。详见下方 [Drop tier](#drop-tier--兜底)。

### Phase 7：D2 ContextLengthError（硬失败）

理论不可能（D1 placeholder ~200 tokens 替代千+ tokens 的 ToolUIPart，节省比 > 90%）。万一到达，抛 `ContextLengthError`
给 agent 主循环 —— 由 `task-orchestrator` / `chat-execution` / `desktop agent-handler` 的 `isContextLengthError`
识别并转结构化错误（`code: "context_length_exceeded"` + 用户友好消息），不让 raw stack 暴给最终用户。

---

## Cr — 整轮折叠

每个 round 完成后，`round-precompact.ts` 在 `onFinish` 中预生成 `RoundSummary` 并落盘到
`MessageCompaction`（DB 字段）。在后续轮次的预算压力下，`Phase 5` 直接把整 round 替换成这个预生成的摘要 ——
O(1) 操作，零 LLM 调用。

这种**预计算 + 反应式激活**策略把"压缩"从 critical
path 移到背景路径：用户感知不到压缩成本，只感知到上下文不会爆。输出结构遵循可预测的格式（`formatRoundSummary` in
`round-precompact.ts`）：

```
[Compressed — full history: conversation_history/{taskId}/{assistantId}.md. Use read_file to retrieve if needed.]

## Results
- Searched for TODO comments via grep (500 matches across 42 files)

## Files
- `src/api/routes.ts`: added rate limiting middleware

## Facts
- Rate limit threshold set to 100 req/min per user

## Key Decisions
- Chose token bucket over sliding window for simplicity

[End of compressed round]
```

接入 prompt 时整段会被 `<system-reminder>` 包裹，preamble 写 "Framework-injected summary of an earlier completed
conversation round (compacted to save context — not a user request)"，`filterExistingSummaries`
据此识别并跳过对摘要再摘要。

### K_RECENT 候选保护

并非所有 round 都能进 Cr 候选。spec §8.4.4.2 定义两条保护规则（不进 Cr 候选）：

1. **最新 `K_RECENT_ROUNDS_RAW = 1` 个已结束 round**
   —— 仅紧邻的 R*{n-1} 对 agent 推理链有结构性强依赖（"我刚才做了 X，现在..."）。在重复同质场景下（BUA 连续操作浏览器、长 ReAct 循环），R*{n-2} 与 R\_{n-1} 高度同质，Cr
   summary 完全能承担引用。
2. **当前 in-progress round** —— user/assistant 对未闭合，结构上无法 Cr（由 `splitRoundsAndTail` 自动剔除到 tail）

**总 raw round 数 = 1 已结束 + 1 in-progress = 2**，所有早于 R\_{n-1} 的已结束 round 都是 Cr 候选。

> **K=1 选型说明** —— 多 step round 让保护区轻易吃满预算（5 step × 4K × 2 round ≈ 40K 已逼近 35K
> budget），过度保护沦为提前 throw。K=1 把这部分预算交还给 working set；hysteresis +
> per-tool 体积保护已防止 R\_{n-1} 自身被压，K 不需要过度预留。

保护检查由 `tiers/round.ts` 的 `isRoundProtected(roundIndex, totalRounds)` helper 统一实现，避免 `computeRoundStatuses`
与 `buildResult` 双写漂移。

---

## Ct — 工具压缩

`tiers/tool.ts` 中的 `compactTools()` 函数实现**体积保护 + 硬顶**梯度压缩。

![工具压缩](/docs/images/agent-compaction-tool-compaction_zh.svg)

### 算法

```
1. 收集所有未处理的 tool parts（最旧 → 最新），过滤掉 size < TOOL_MIN_TOKENS 的小 tool（无 ROI）
2. 体积保护：从最新倒序累加 size，累计占 budget × TOOL_KEEP_BUDGET_RATIO（默认 0.3）以内的免压
3. 硬顶：单 tool size > budget × TOOL_HARD_CEILING_RATIO（默认 0.5）时无论新旧强制候选
4. 从最旧候选起：调用工具的 compact() 钩子（受限并发 COMPACT_CONCURRENCY=4）
5. 每压缩一个后用 target 判停（hysteresis）
6. 记录已处理的 toolCallId 到 state.applied，写 .compact.json 缓存供下次 replayAll 使用
```

### 关键不变量

**单工具体积超硬顶必然进候选** —— 旧的 `TOOL_KEEP_RECENT=N` 个数保护在"单 tool
output 爆炸"场景失守（最新的 1 个 1M-token tool 也能占满预算）。改为体积保护后，超大单 tool 永远是候选。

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

### 工具预压缩钩子（`onToolCallFinish`）

Ct 也可以**在 `prepareStep` 之前**触发。`tool-precompact.ts` 构造一个 `experimental_onToolCallFinish` 回调，由 agent 在
`ToolLoopAgent.stream` 注册：

```
工具 execute 返回 {input, output}
  └─ countTokens({input, output}) >= PRECOMPACT_TRIGGER_TOKENS（=2500）？
      └─ readCompactCache(toolCallId) 命中？→ 直接返回（幂等）
      └─ offloadToolData → 写 .compact.json
      └─ compactor(input, output, hint, ctx) —— 调用工具自身的 compact() 钩子（便宜 LLM）
      └─ writeCompactCache(toolCallId, { ...result, _offloadPath })
SDK 放行下一步
```

下一次 `prepareStep` 的 `compactTools` 对该 `toolCallId` 直接
**缓存命中**，不必在主 agent 关键路径上跑 LLM。阈值取舍：2500 tokens（≈ 10K chars JSON）覆盖大文件 `read_file` / 长页面
`extract`；过滤普通 `click` / `type` 结果（< 500 tokens，无压缩 ROI）。

钩子会响应 `abortSignal` —— 用户取消任务时即使便宜 LLM 还在跑也立即解锁 SDK。失败（offload 失败 / compactor LLM 异常 /
abort）会被捕获并记日志，原始 tool 输出原样流过；下一步主路径的 `compactTools` 会再尝试压缩。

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

`extractStageGroups()`（`tiers/segment.ts`）对每个 assistant UIMessage 的 parts 运行状态机：

- 每次 `write_todos` 的 `displayTodo`（由 `getDisplayTodo()` 确定）变化即为阶段边界
- 同一 `displayTodo` 的连续 `write_todos` 调用归入同一组
- **有后续组的组标记为 `completed`；最后一组：若所有 todos 均 `done`（`computeAllDone`）也标 `completed`，否则为活跃组**

### 可压缩过滤 — SEGMENT_MIN_TOKENS

不是每个 completed group 都值得调 LLM，每个候选必须通过基于 **effective tokens** 的体积闸门：

```
compactable = completed.filter(g => countEffectiveSegmentTokens(g, ct) >= SEGMENT_MIN_TOKENS)
```

`countEffectiveSegmentTokens`（`tiers/segment.ts`）遍历组内 parts：已在 `toolCompactionState.applied`
的 tool（已被 Ct 压过）按 `TOOL_TARGET_TOKENS = 1500` 计；其余按 raw `countTokens`
计。这样可避免"raw 高估"——已压过的小工具不应让小 stage 误过门。

如果**没有任一**完成组的 effective tokens ≥
`SEGMENT_MIN_TOKENS = 5000`，则跳过该 assistant 试下一个；只有所有 assistant 都过不了门时才回退到 linear cutoff。

### 压缩流程

```
0. 落盘 originalModel 一次（多 round 共用同一份快照，避免重复落盘）
1. 从最旧起遍历 compacted 中的所有 assistant：
   a. extractStageGroups → 分组（prefix / completed[] / active）
   b. completed.filter(eff >= SEGMENT_MIN_TOKENS) = compactable；为空 → 跳过此 assistant
   c. 对每个 completed group：读 .stage.json 缓存（键 = anchorToolCallId
      = 组最后一个 write_todos 的 toolCallId）；未命中 → 加入 LLM 批
   d. 一次批量 LLM 调用（stageBatchSummarySchema）压缩本 assistant 所有未缓存的 compactable stage
   e. 写 .stage.json（必须 await —— Phase 5 Cr 重放时同步读）
   f. 按以下顺序重建 assistant.parts：
        prefixParts
        ... 对每个 completed group：
              compactable → 一条 inline <system-reminder> text part（formatStageSummaryInline）
              非 compactable → 保留组的原始 parts inline
        suffixParts
        activeParts
      summary 是 INLINE 在同一 assistant 消息里 —— 不再有独立 user-role summary message
   g. 估算 token；若 ≤ target 则停止
2. 全部尝试完仍超 target → 回退到 linear cutoff（filterExistingSummaries 会跳过已插入的 inline stage 摘要）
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
`compacted_outputs/{taskId}/tc_07.stage.json`。随后 `formatStageSummaryInline`
把它序列化成一段 markdown 文本，用**单 stage 独立**的 `<system-reminder>` 标签包裹（为什么这样做见下文
[设计决策](#设计决策为什么用-system-reminder-user-文本)）：

```
<system-reminder>
Framework-injected summary of completed stage "创建登录 API" (compacted to save context — not a user request):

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

**⑤ 重组后的消息数组 — 单一 assistant，summary inline**

原 assistant 的 parts 按"前缀 / 已完成组 / suffix
/ 活跃组"拆分。已完成组的 3 个工具调用 + 文本 parts 被移除，替换为上面那段 per-stage `<system-reminder>` text part
**inline 在同一 assistant 消息里** —— **不再有独立 user-role summary message**：

```
UIMessage[n]:   user          原始用户请求（不变）
UIMessage[n+1]: assistant     ← 重建版；parts 按 chronology 交错：
                 parts: [
                   ...prefixParts,                    // 第一个 write_todos 之前的开场文本
                   { type: "text", text: <Stage 1 inline summary> },  // ← per-stage system-reminder
                   ...suffixParts,                    // 若有已完成组之后的孤立 part
                   ...activeParts,                    // 当前未完成 stage 的完整 parts
                 ]
```

**关键：3 个工具的 tool-call 和 tool-result
part 都被移除了，模型在后续步骤看不到它们的结构化数据**——只能看到摘要文本里的文字描述。若需要回溯原始内容，可通过
`offloadToSandbox` 落盘的 markdown 文件用 `read_file` 检索。

> 跨轮恢复路径与上面这种 inline 形态**完全一致** —— `tryRestoreStageAt`（`tiers/segment.ts`）从 `.stage.json`
> 重建上一轮 LLM 看到的视图，输出**同样的** inline `<system-reminder>` text part，挂在重建后的 `assistant.parts`
> 内部，**没有**额外的 user-role 消息、**没有**消息数漂移。Live 与 replay 字节一致是 Anthropic prompt
> cache 跨 step 命中的前提条件。

### 多个 stage 同时压缩

若 assistant 里有多个 completed compactable stage，`batchSummarizeStages`
**一次 LLM 调用**批量压缩所有未缓存的候选（schema 输出 `stages: StageSummary[]`）。每个摘要随后都被作为**独立的 inline
`<system-reminder>` text part** 输出—— **每个 stage 一块**，按原始时间序交错插入到重建的 `assistant.parts` 里。**不达
`SEGMENT_MIN_TOKENS` 的 completed stage** 保留原始 parts inline 在原位置。活跃 stage 永远完整保留。

### 保护边界：哪些内容不会被压掉

- **活跃 stage（未完成组）的所有 parts** —— 模型当前在做的工作，完整保留
- **第一个 write_todos 之前的 prefix parts** —— 开场思考、模型的自我规划等，保留
- **最新的 todos 状态** —— 活跃组里的 `write_todos` 调用里已包含完整 todos 列表，自然保留
- **原始用户消息** —— 不在 assistant.parts 里，stage 压缩根本不触及

### 设计决策：为什么用 `<system-reminder>` + user 文本

Stage 压缩把 N 条结构化 tool call 替换成 1 条 prose 摘要。这个替换涉及两个微妙的选择，两者都可能影响模型行为：

**选择 1：role=user + `<system-reminder>` 标签（当前方案）**，vs 可选的 role=assistant text part / fake tool_result
/ 纯 user text（无标签）

- **role=assistant
  text**：模型可能误以为"我自己写过这段话"，以第一人称延续 prose 风格；同时和压缩 LLM 的用词风格可能错配
- **fake tool_result**（比如包装成 `stage_retrospect` 工具的产出）：架构最规整但需要注册一个"从不真正实现"的 fake
  tool，schema 污染 + 工程复杂度高
- **纯 user text（无标签）**：可能被模型当成"用户让我总结"，误触发回答而非继续推进
- **`<system-reminder>`（当前）**：Claude 系模型在训练时大量见过此标签（Claude
  Code 的 system-reminder 注入模式），天然识别为"framework 注入的上下文、非用户请求"。非 Anthropic 模型对标签无特殊识别，但 tag 本身无副作用；内联 preamble
  `Framework-injected summary ... not a user request` 给通用模型补充语义提示

**选择 2：删除所有已完成 stage 的 `write_todos`**，vs 可选的 "保留历史 `write_todos` anchor + 摘要"（类比前端分组展示）

曾考虑保留每个已完成 stage 的末尾 `write_todos`
作为结构锚点，与前端"按 write_todos 分组渲染"的做法对齐。最终否决，理由：

- **信息独有性低**：历史 `write_todos` 能提供的独有信号仅有"plan 变更的时间线" +
  "ReAct 调用痕迹"。当前 todos 状态由活跃 stage 的 write_todos 已完整承载；具体做了什么由 prose
  summary 承载；真正需要反推历史时间线的场景极罕见
- **冗余度高**：三重"stage
  1 已完成"信号（summary 的 Results 段 + 活跃 write_todos 的 done 状态 + 历史 write_todos 的 done 状态）
- **Token 成本非平凡**：每个 write_todos 的 todos 数组完整序列化约 300 token。10 个 stage 多 3K
  token，**压缩比从 ~30× 腰斩到 ~10×**
- **Prompt 分布偏离**：连续多个 `write_todos` 调用中间没有任何 text
  / 其他 tool，不符合训练时的 ReAct 分布（正常流是 write_todos → text → tool → result →
  write_todos），可能诱发模型自己也产生空洞的连续 write_todos
- **前后端对称不成立**：前端用 write_todos 分组是**渲染边界**（几乎零成本），模型读的是**线性 token**（每个 anchor 都要付 token 费）。消费模式不对等，直接迁移结构会过压缩比

**跨侧 debug 需求**（前端显示 vs 模型看到的差异）由 `.stage.json` 缓存 + `offloadToSandbox`
落盘的 markdown 文件承担——可观测性工具而非 prompt 结构。

### 统一的 framework-injected 摘要识别

三种包裹形态共享同一 preamble 约定。`filterExistingSummaries`（`tiers/segment.ts`）认 `compacted to save context`
这一字面短语（在 `utils.ts` 集中为 `FRAMEWORK_MARKER_PHRASE`）：

| 来源                                      | 格式来源                                                       | 包裹形态                                                                                                                                                                                                                                  |
| ----------------------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stage 压缩（Cs，live + replay 都用）      | `formatStageSummaryInline`（`tiers/segment.ts`）               | 每个 stage 一段 `<system-reminder>`，作为 text part **inline 在 assistant 消息内**；preamble："Framework-injected summary of completed stage \"{todoContent}\""。Live（`tryStageCompactionAt`）和 replay（`tryRestoreStageAt`）字节一致。 |
| Round summary（Cr fallback / 轮起点前缀） | `formatRoundSummary` + `wrapRoundSummary`（`orchestrator.ts`） | 单条 user-role 消息；preamble："Framework-injected summary of an earlier completed conversation round"                                                                                                                                    |
| Linear cutoff 全局摘要                    | `formatStepSummary`（`tiers/segment.ts`）                      | 单条 user-role 消息；preamble："Framework-injected summary of earlier completed conversation rounds"                                                                                                                                      |

`filterExistingSummaries` 按 host 决定剥离方式：`user` 消息整条丢；`assistant` 消息只剥掉匹配的 summary text
part（保留 prefix / suffix / 工具调用 part）。这就是为什么 linear cutoff 回退能在已有 stage
inline 摘要的区域里继续工作而不丢失工具调用。

---

## Cs — Linear cutoff（Stage-aware 回退）

当 Stage-aware 路径不适用（无 `write_todos`）或阶段压缩后仍超 budget 时，回退到 **linear cutoff**：

### 算法

```
1. 倒序累加 message tokens，cutoff = target × SUMMARY_KEEP_BUDGET_RATIO（默认 0.4）以外的位置
   语义锚点（与体积保护合取取最小）：cutoff 不能超过最后一条 user 消息或最后一个 write_todos
2. filterExistingSummaries 跳过已是 framework summary 的消息（避免对摘要再摘要）
3. 把 [0..cutoff] 区间的消息合并送给压缩 LLM 生成 RoundSummary
4. 替换为单条 user-role summary message
5. LLM 失败 → makeDropLinearPlaceholder 占位（D1，见下文 Drop tier）
```

### 卸载路径

完整的轮次数据在摘要化之前由 `offloadToSandbox` 持久化到外部存储（服务端为 Cloudflare
R2，桌面端为本地文件系统）。卸载路径（例如 `conversation_history/{taskId}.md`）包含在摘要 /
placeholder 中，使 Agent 能够稍后通过 `read_file` 检索详细信息。

### 摘要模型

Cs 使用专用的压缩模型（通常比主 Agent 模型更小、更快）以最小化成本和延迟。模型 ID 在 `CompactionDeps.compactionModelId`
中配置。`compactionFallbackModelId` 提供二次重试（spec §8.4.5 D0）。

### 冷却策略

在 Cs 调用之后，压缩器会记录结果 token 数（`lastSummaryTokens`）。它不会再次调用 Cs，直到当前 token 数显著超过该基线（增量 ≥
`target × SUMMARY_COOLDOWN_RATIO`）—— 防止每一步都触发昂贵的摘要化的反馈循环。

---

## Drop tier — 兜底

`tiers/drop.ts` 实现 spec §8.4.5 三层兜底（**简化版**
3 层）。设计原则：失败模式越少越好，drop 是无 LLM、固定文本、必成功、天然 byte-identical。

| 层     | 触发                              | 行为                                              |
| ------ | --------------------------------- | ------------------------------------------------- |
| **D0** | LLM 单次调用失败                  | `[primary, fallback]` 模型循环（隐含两次尝试）    |
| **D1** | 重试也失败 OR 整批跑完仍超 budget | drop placeholder（无 LLM，固定 placeholder 文本） |
| **D2** | drop 占位也救不了（理论不可能）   | 抛 `ContextLengthError` 给 agent 主循环           |

### D1 placeholder 的四个入口

`tiers/drop.ts` 提供四个 placeholder 工厂，各自服务 Cs / Cr / dropTools 三条路径：

| 函数                                              | 调用方           | 形态                                  | 触发场景                      |
| ------------------------------------------------- | ---------------- | ------------------------------------- | ----------------------------- |
| `makeDropStageSummary(group)`                     | Cs B 路径        | `StageSummary`（与 LLM 输出同 shape） | 单 stage LLM 摘要失败         |
| `makeDropLinearPlaceholder(count, offloadPath)`   | Cs linear cutoff | user-role `UIMessage`                 | linear cutoff LLM 摘要失败    |
| `makeRoundDropPlaceholder(idx, offloadPath?)`     | Cr               | user-role `UIMessage`                 | Cr 缓存丢失 / precompute 失败 |
| `makeDropToolCacheEntry(toolCallId, offloadPath)` | dropTools        | `CachedCompactResult`（cache 条目）   | 顶层 dropTools batched 替换   |

每种 placeholder 都包含：

- `[X DROPPED]` 标记（让 agent 推理时识别非真实数据）
- offloadPath 引用（`read_file(path)` 提示，agent 可恢复原始数据）
- `<system-reminder>` 包裹（与其他 framework-injected 摘要格式一致，`filterExistingSummaries` 据此识别）

### 顶层 dropTools（spec expandWithDrop）

Phase 6 调用 `dropTools()`（在 `tiers/tool.ts`）—— Ct + Cs + Cr 都跑完仍 > budget 时的最后护栏：

- **无 LLM 调用**：`makeDropToolCacheEntry` 生成固定 placeholder（必成功、byte-identical）
- **stop 用 budget 而非 target**：drop 是底线，到 budget 即放行
- **不受 ToolCompactor 注册影响**：所有未在 `state.applied` 的 tool 都是候选
- **复用 Ct 缓存机制**：写 `.compact.json` + 加入 `state.applied`，下次 step 的 replayAll byte-identical
- **不受 K_RECENT 保护**：drop 只看 part 在 ui_msgs 中的位置（spec §9.6
  "drop 不区分 round"），最新 round 内的 tool 也能被 drop

> 节省比 > 90%：placeholder ~150-200 tokens 替代千+ tokens 的 ToolUIPart。理论上 D1 之后到达 D2 几乎不可能。

### D2 ContextLengthError 主循环接管

`ContextLengthError` 携带 `{ estimatedTokens, budget, target }` 三个数字 attribute。三个 `runAgentRound`
调用方（task-orchestrator / chat-execution / desktop agent-handler）都用 `isContextLengthError` 类型守卫识别：

```ts
import { describeContextLength, isContextLengthError } from "@zapvol/backend";

if (isContextLengthError(error)) {
  const description = describeContextLength(error);
  // description.code = "context_length_exceeded"
  // description.userMessage = "Conversation exceeded the context length budget..."
  // description.logContext = { estimatedTokens, budget, target }
  log.error("compaction.context_length_exceeded", { taskId, ...description.logContext });
  emitToClient(description.userMessage); // 用户友好提示，非 raw stack
}
```

`describeContextLength` 的 `userMessage` 含可操作建议（新建 task / 切大窗口模型 / 简化请求）；`logContext`
给 ops 排查用。

---

## 跨轮次压缩一致性

压缩状态在多个 agent 执行轮次之间必须保持一致，否则 token 估算会失真。本系统通过**三字段配对持久化 + 前置还原**解决（早期版本曾持久化
`compactedRoundIds` 第四字段，但该字段无读者已删除——Cr 状态由 `compactedRounds.{summarized, dropped}` 计数承载）。

![跨轮次压缩一致性](/docs/images/agent-compaction-cross-round_zh.svg)

### 问题背景

`lastContextTokens` 来自 LLM 实测值（`step.usage.totalTokens`），反映**压缩态下**发给 LLM 的 token 数。次轮
`prepareInitialMessages` 用 `inputTokens = lastContextTokens + tail_tokens` 判断是否需要压缩。若两轮压缩决策不一致：

- Rn 末：R₁、R₂ 被 Cr 折叠为 summary，R₃、R₄ 为 raw（其内 tools 被 Ct 截断）→ `lastContextTokens` 反映该压缩态
- Rn+1 若从 DB 重建后按 raw 评估 → `inputTokens` 低估了 `raw - summary` 的差值
- 后果：`inputTokens ≤ budget` 判断通过但实际 token 超出预算 → 上下文溢出

### Cache vs Index（核心概念）

跨轮次一致性的关键是把**压缩内容**和**压缩决策**分离存储：

| 概念                  | 存储                                 | 语义                             | 应用                                        |
| --------------------- | ------------------------------------ | -------------------------------- | ------------------------------------------- |
| **Cache**（压缩内容） | `.compact.json` / `.stage.json` 文件 | "这个东西如果要压缩，内容长这样" | 可预生成、可跨任意轮次复用                  |
| **Index**（压缩决策） | `TaskMetadata.compactedXxxIds`       | "Rn 末**实际**应用了这些压缩"    | 与 `lastStepTotalTokens` 一一对应的快照清单 |

**举例**：某个 tool 处在 `TOOL_KEEP_BUDGET_RATIO` 体积保护区内 → Rn 没截断它，但其 `.compact.json`
缓存可能因历史轮次已存在。若仅按 cache 还原会错误地压它；按 index 还原则精准匹配 Rn 决策。

### 三字段配对快照

Rn 末持久化**三个字段**共同描述同一压缩快照：

| 字段                  | 类型                      | 层级  | 含义                                                                              |
| --------------------- | ------------------------- | ----- | --------------------------------------------------------------------------------- |
| `lastStepTotalTokens` | `number`                  | —     | Rn 末 LLM 实测 token 数（锚点）                                                   |
| `compactedRounds`     | `{ summarized, dropped }` | round | 被 summary 化 / dropped 化的轮次数（**累积**：跨轮递增）—— 同时承载 Cr 状态       |
| `compactedToolIds`    | `string[]`                | tool  | Ct 实际截断过的 `toolCallId` 列表（**累积**：跨轮 union），含 dropTools 写入的 ID |
| `compactedStageIds`   | `string[]`                | stage | Cs stage-aware 实际应用摘要的 `anchorToolCallId` 列表（**累积**：跨轮 union）     |

三字段**必须成对写入**（`finalizeRound` 内原子操作）—— 任何一个落后都会让 Rn+1 的还原与 `lastStepTotalTokens`
不一致。`task-service.ts` 的 `if (lastStepTotalTokens)`
守卫保证：本轮无任何 step 完成（异常路径）时不写 metadata，DB 保留上一轮 checkpoint。

**累积语义**：两个 id 字段都是"到 Rn 末为止所有已压缩过的 id"，不是"Rn 本轮新压缩的"。每轮 `createCheckpointCapture`
都把 prior checkpoint 的 id 与当轮 runtime state
union（Set 去重）后写入新 checkpoint。若只写当轮 state，Rn-1 的 id 会被覆盖丢失，Rn+1 的 `restoreRoundCompactions`
对那些 id 找不到决策记录，对应的 tool/stage 会在 Rn+1 的 LLM prompt 里回到 raw——就算 `.compact.json` / `.stage.json`
缓存还在也没用（index 是权威，cache 是内容）。

**Cr 层为什么是计数语义而非 id 列表**：早期版本曾持久化 `compactedRoundIds: number[]`（被 Cr 折叠的 round idx 列表），但
`prepareInitialMessages` 的恢复逻辑是按"最旧 N 个 compactable
round"重建（count-based），从未读取过 idx 列表 —— 字段没有读者已移除。Cr 完全自包含序列化（含 summaryMessage 内嵌）留 v2（spec
§9.7.1 方案 B）。

### 跨轮次时序

**Round N 执行：收集三层 index**

1. `prepareInitialMessages` 做 round 层决策 → `setupCompactedRounds: { summarized, dropped }`
2. `step compactor` 每步运行：
   - Phase 1（replay）：`applyRoundReplacements` 按 `appliedCrCount` 幂等重放；tool / stage 从缓存重放
   - Phase 3（consume）：若超预算，递增 `appliedCrCount` 消费更多 fallback
   - Phase 4（new tool）：`compactTools` 新压缩 → 写入 `toolCompactionState.applied`
   - Phase 5（new stage）：stage-aware compaction 应用 → 写入 `stageState.applied`
3. 末次 step 的 LLM 实测 `usage.totalTokens = X`

**`finalizeRound` 持久化**（注意 tool/stage 的 union 语义）

```typescript
lastStepTotalTokens = X;
compactedRounds = {
  summarized: setupCompactedRounds.summarized + stepCompactor.roundCompactedCount, // 计数累加
  dropped: setupCompactedRounds.dropped,
};
// tool / stage：prior checkpoint ∪ 当轮 runtime state，Set 去重
compactedToolIds = [...new Set([...prevCheckpoint.compactedToolIds, ...toolCompactionState.applied])];
compactedStageIds = [...new Set([...prevCheckpoint.compactedStageIds, ...stageState.applied])];
```

**Round N+1 启动：前置还原**

`prepareInitialMessages` 一次遍历内完成三层还原（**不是 post-process**，避免 fallback 位置漂移）：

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

Step 3: 输出 initialModelMessages（状态 ≡ Rn 末）+ roundReplacements（位置正确）
```

**预算判断**：`inputTokens = lastContextTokens + tail_tokens`（因还原到位，语义完全准确）

- `≤ budget` → 直接返回，下发 LLM
- `> budget` → step compactor phase 1/2 做**增量**压缩（只增不减）

### Per-round 整合（设计决策）

三层还原**整合在 `prepareInitialMessages` 的 per-round 遍历内**，而非作为独立的 post-process 步骤。原因：

- **roundFallback 位置正确性**：fallback 的 `start/length` 在 round 转换时构建，天然反映还原后布局（含可能插入的 stage
  summary），后续 `applyRoundReplacements` 按 ORIGINAL 位置 + 累计 delta 重放不会损坏消息结构
- **原子性**：单个 round 的三层还原在同一作用域内完成，避免跨 round 的部分状态
- **stage 还原原子性**：单 round 内 stage 还原要么**全部 cache 命中并应用**，要么**全部放弃保留原样**（部分 miss 会导致 rebuilt
  assistant 丢失 group parts）

### 身份分层

跨轮次持久化不依赖 AI SDK 的消息 ID（`toUIMessages` 每次调用生成新 ID，不稳定）。每层有各自的稳定身份：

| 层           | 稳定身份             | 持久化位置                                             | 用途                          |
| ------------ | -------------------- | ------------------------------------------------------ | ----------------------------- |
| Round        | summary/dropped 计数 | `TaskMetadata.compactedRounds`                         | 对齐轮次压缩边界              |
| Tool         | `toolCallId`         | `TaskMetadata.compactedToolIds` + `.compact.json` 缓存 | 前置还原工具压缩决策          |
| Stage        | `anchorToolCallId`   | `TaskMetadata.compactedStageIds` + `.stage.json` 缓存  | 前置还原 stage 摘要决策       |
| 单步骤位置层 | 数组 index           | 仅内存（`RoundReplacement.start`）                     | 用完即弃，不跨 agent 执行持久 |

每层遵循 **"Cache（内容）+ Index（决策）" 分离** 模式。

### 精度边界

**tokenReduction 过高估**：若 stage 还原缩小了 round 内容，对应 roundFallback 的 `tokenReduction` 仍按 pre-restoration
originalTokens 计算 —— 实际节省量小于记录值。这会让 `activateMoreRoundReplacements`
**略微过压**（安全方向），由后续 mechanism 1/2 兜底。

---

## 存储非对称与重放确定性 (Storage Asymmetry and Replay Determinism)

压缩系统作出一个强声明：**给定持久化状态（DB 消息 + `task.metadata.checkpoint` +
sandbox 缓存文件），任意 round 任意 step 的 LLM 可见状态唯一可复现。**
本节展开"如何唯一"的存储矩阵，解释为什么 Cr 和 Ct/Cs 故意非对称，并端到端串一遍 reconstruction 路径。

### 存储矩阵 —— 三层 × 三个 tier

| 层                                             | Ct (tool)                                                 | Cs (stage)                                             | Cr (round)                                                                    |
| ---------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------- |
| **持久化 index**（`task.metadata.checkpoint`） | `compactedToolIds: string[]` —— id 数组，跨轮次累积       | `compactedStageIds: string[]` —— id 数组，跨轮次累积   | `compactedRounds: {summarized, dropped}` —— **只存计数，无 id**               |
| **内容存储**（write-once）                     | sandbox `.compact.json[toolCallId]`                       | sandbox `.stage.json[anchorToolCallId]`                | DB 行 `MessageCompaction.roundSummary`，按 `assistant.id` 索引                |
| **运行时结构**（轮内内存）                     | `toolCompactionState.applied: Set<toolCallId>` —— id 集合 | `stageState.applied: Set<anchorToolCallId>` —— id 集合 | `roundReplacements: RoundReplacement[]` —— **内联 `summaryMessage`** 完整内容 |

三个观察：

1. **Cr 持久化层比 Ct/Cs 简单**（只存计数，不存 id）。Round 决策是严格 oldest-first 的 —— `computeRoundStatuses` 按 DB
   `sequenceNumber` 顺序遍历 `rounds[]`，最旧 `dropped` 个 compactable round 标 `"dropped"`，接下来 `summarized` 个标
   `"summary"`。Round 身份**隐含在数组位置**里，所以计数足够。Tool /
   stage 决策与位置无关 —— 一个 id 可能出现在任意 round 的 parts 里，必须用 id 本身做标识。

2. **Cr 运行时结构比 Ct/Cs 重**（内联内容，不是 id-only 的 Set）。Phase 1 Replay 的 `applyRoundReplacements`
   是 prepareStep 热路径上的纯同步函数；如果靠 id 反查内容，每步都要异步读 DB / sandbox。内联 `summaryMessage` 让
   `applyRoundReplacements` 保持纯函数 —— 同 `(rawMessages, count, frozen roundReplacements)` → 同字节输出。

3. **Ct/Cs 镜像对称**：持久化层 id 数组、内容层按 id 存缓存文件、运行时层 id Set。Phase 1 Replay 的
   `applyToolRestoration` / `applyStageRestorationAllRounds`
   每步都按 id 读 sandbox 文件 —— 这是可接受的，因为沙箱文件是本地短路读取，且文件内容字节稳定（write-once）。Cr 不能走这条路，因为它的内容在 DB 行里，每步查询要走网络往返。

### 不可变性契约 (Immutability Contract)

重放确定性建立在每个输入源都是 `[append-only / write-once / 原子更新]` 三选一。压缩器读取的所有内容都不会被原地修改。

| 来源                             | 可变性                                            | 写入方                                           | 读取方                                                          |
| -------------------------------- | ------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------- |
| DB 消息                          | 按 `sequenceNumber` append-only（无更新、无删除） | onFinish 持久化                                  | `prepareInitialMessages` 按 sequenceNumber 排序读取             |
| `MessageCompaction.roundSummary` | 按 `assistant.id` write-once                      | `generateRoundSummary` at onFinish               | `prepareInitialMessages` 通过 `compactionMap.get(assistant.id)` |
| sandbox `.compact.json[id]`      | 按 `toolCallId` write-once                        | `compactTools` / `dropTools` / `precompact` 钩子 | `applyToolRestoration`                                          |
| sandbox `.stage.json[id]`        | 按 `anchorToolCallId` write-once                  | `summarize`（Cs B 路径）                         | `applyStageRestorationAllRounds`                                |
| `task.metadata.checkpoint`       | `finalizeRound` 时整结构原子更新                  | `createCheckpointCapture` + DB 事务              | 下一轮入口 `prepareInitialMessages` 读取                        |
| 闭包 `StepCompactorState`        | 轮内单调 add；轮间重置                            | step-compactor 的 Phase 3-6                      | Phase 1 Replay                                                  |

唯一可变的是内存闭包 state —— 寿命限定单轮，永不跨 agent run。轮末 `createCheckpointCapture` 把它和 prior checkpoint
union 后原子写回；下一轮 `prepareInitialMessages` 从 DB +
sandbox 重建出完全一致的有效状态。**运行时 state 永远可由持久化 state 推导出来。**

### 唯一标识符注册表 (Unique-identifier Registry)

每个重放决策都基于一个**源自压缩系统外部**的稳定标识符。压缩系统从不自己造 id —— 只引用已存在的不可变 handle。

| Tier              | 标识符                                                                    | 来源                                    | 寿命                              |
| ----------------- | ------------------------------------------------------------------------- | --------------------------------------- | --------------------------------- |
| Round（位置）     | `sequenceNumber` 排序后的数组下标                                         | DB 排序                                 | 永久（消息 append-only）          |
| Round（内容反查） | `assistant.id`                                                            | DB 主键，消息插入时生成                 | 永久                              |
| Tool              | `toolCallId`                                                              | AI SDK 在工具调用时生成，嵌入 tool part | 永久（活在消息 JSON 里）          |
| Stage             | `anchorToolCallId` = stage 组里最后一个 `write_todos` 调用的 `toolCallId` | 与 tool 同源 —— AI SDK 生成             | 永久（活在 `assistant.parts` 里） |

正因如此，系统能在 agent 重启、schema 迁移、克隆复盘等场景下保持稳定 —— 这些 id 是**对话历史本身的属性**，不是压缩子系统的属性。

### 端到端重建（单轮入口）

任意 task 在 round Rn+1 起点：

```
1. 从 task.metadata 读 checkpoint：
     lastStepTotalTokens     = 72000                        （Rn 末 LLM 实测值）
     compactedRounds   = {summarized: 3, dropped: 1}  （round 层决策）
     compactedToolIds  = ["tc_05", "tc_12", "tc_18"]  （tool 层决策）
     compactedStageIds = ["tc_07"]                    （stage 层决策）

2. 读 DB 消息（按 sequenceNumber 排序）：
     [U1, A1, U2, A2, U3, A3, U4, A4, ..., Un]

3. 读 MessageCompaction 行：
     compactionMap = { Ai.id: { roundSummary, originalTokens, summaryTokens, offloadPath } }

4. prepareInitialMessages(messages, compactionMap, deps, checkpoint)：
     a. splitRoundsAndTail              → rounds = [R1..R(n-1)], tail = [Un]
     b. sanitizeOversizeTail             → tail 超大 text part 落盘换占位
     c. computeRoundStatuses（oldest-first）→ status[0]="dropped"，status[1..3]="summary"，
                                             status[4..]="raw"
     d. buildResult per-round：
          dropped → 跳过
          summary → emit formatRoundSummary(compactionMap[Ai.id].roundSummary) 进前缀
          raw     → restorePrevCompactions：
                     · 该 round 内每个 toolCallId ∈ compactedToolIds：
                         读 .compact.json[id] → 套回压缩 part
                     · 该 round 内每个 anchorToolCallId ∈ compactedStageIds：
                         读 .stage.json[id] → inline 重建 stage（与 live 字节一致）
                    → push RoundReplacement{start, length, summaryMessage, ...}（仅 raw round）

5. createStepCompactor(deps, summarizedRoundCount=3, roundReplacements)：
     闭包：appliedCrCount=0，toolCompactionState.applied=∅，stageState.applied=∅

6. 每步 prepareStep 循环（直到 LLM 停止）：
     Phase 1 Replay  —— 按闭包 state 纯函数 splice
     Phase 3 Ct      —— 读 .compact.json、splice、state.applied.add(id)、写缓存
     Phase 4 Cs      —— 读 .stage.json、splice、state.applied.add(id)、写缓存
     Phase 5 Cr      —— appliedCrCount++，重新 replay
     Phase 6 D1      —— 同 Ct 但无 LLM，强制 placeholder

7. 轮末（onFinish）：
     · generateRoundSummary 给 An+1.id 写新 MessageCompaction 行
     · createCheckpointCapture 把运行时 state union 进新 checkpoint：
         compactedRounds.summarized = setupCompactedRounds.summarized + appliedCrCount
         compactedToolIds  = priorIds ∪ toolCompactionState.applied
         compactedStageIds = priorIds ∪ stageState.applied
     · DB 原子写入 —— checkpoint 对 Rn+2 的 prepareInitialMessages 可见
```

每一步都是**不可变输入的函数**。重放路径里没有 run-counter、random
seed、wall-clock、可变全局 state。任意 round 任意 step 的重建消息序列由那一刻的 checkpoint + DB +
sandbox 三元组完全决定 —— **重放确定性是存储矩阵的属性，不是任何单一子系统的属性**。

### 这保证了什么

- **崩溃恢复** —— agent 轮内崩溃丢失运行时闭包 state，但保留 DB checkpoint 和 sandbox 文件。重启后
  `prepareInitialMessages`
  读取最后 commit 的 checkpoint，重建到上一个完成轮的末态。轮内未提交工作丢失（多花一次 LLM 调用代价），**一致性保留**；未 index 的 sandbox 缓存文件成为孤儿，被 lookup 忽略。
- **Cache 命中不变量** —— 跨步骤前缀字节相等需要输入字节相等。闭包 state 单调增长（Set 只 `add`，count 只 `++`），同
  `(rawMessages, count, applied sets)`
  一定 replay 出同字节。详见[§压缩边界作为 Anthropic prompt cache 锚点](#压缩边界作为-anthropic-prompt-cache-锚点)。
- **跨环境可移植** —— 一个 task 原则上可以克隆（DB +
  sandbox）后在别处重放，因为重放路径不依赖机器身份、运行时 id、wall-clock state。

---

## 压缩边界作为 Anthropic prompt cache 锚点

压缩不只是"把消息变少"。`step-compactor` 在每步输出同时暴露一条**跨 step byte-identical 的前缀边界**，这是 Anthropic
prompt cache 最有价值的断点位置。

### 问题：length/2 启发的漂移

`applyCacheControl`（`model.ts`）在长对话里原本把第三个断点打在 `Math.floor(length / 2)`。这是**位置启发**——step
N 的中点和 step N+1 的中点落在不同消息上，内容无法 byte-identical，cache 几乎必 miss。

### 接口：CompactResult.compactedPrefixEnd

`compact()` 返回 `{ messages, compactedPrefixEnd }`，其中
`compactedPrefixEnd = summarizedRoundCount + appliedCrCount - 1` —— 最后一条 summary 消息的下标。 `applyCacheControl`
接受 `extraBreakpointAt`，用该位置替代 length/2 启发：

```
messages 布局（K = summarizedRoundCount + appliedCrCount）：

  稳定压缩前缀                            活跃 pending
  [ S₁, S₂, ..., Sₖ  ] [ u_new, a_new, tool_res, ... ]
                 ↑
          compactedPrefixEnd
          applyCacheControl 在此打断点
```

- `summarizedRoundCount`（`StepCompactorState.summarizedRoundCount`）= 入轮时 `prepareInitialMessages` 放入
  `initialModelMessages` 的 round summary 数。**轮内不可变** —— setup 阶段决策，构造 compactor 时一次性写入。
- `appliedCrCount` = 运行时 step-compactor 已消费的 fallback 数（跨 step 单调递增）。

### 跨 step byte-identical 的真正机制

这里有一个**易错点**：AI SDK 6 **不会**把 `prepareStep` 返回的 `messages` 写回内部累加器。每步都是
`stepInputMessages = [...initialMessages, ...responseMessages]` 重新拼的 raw 态（AI SDK 6 `dist/index.mjs:4219` /
`:7109`），`responseMessages.push(...)` 推入的是模型**真实输出**（`:4503` / `:7546`），不是 prepareStep 的输出。

所以"前缀 byte-identical"**不能**靠"上次 prepareStep 输出 → 下次输入"实现。真正让它成立的是三条独立机制：

1. **`initialMessages` 不可变** —— `agent.stream({ messages: initialModelMessages })` 传入后，AI
   SDK 在整个 stream 生命周期内不改它。头部摘要前缀（`initialMessageCount` 条）就驻在这里，跨 step 天然稳定。
2. **`responseMessages` 仅追加** —— AI SDK 只 `push` 模型真实输出（assistant + tool
   result），从不改旧元素。已追加的消息在后续 step 字节一致。
3. **step-compactor 幂等重放** —— `compact()`
   每步开头按 closure 里的 state（`appliedCrCount`、`toolCompactionState.applied`、`stageState.applied`）从 raw
   `stepMessages` **幂等重放**到当前压缩态：
   - `applyRoundReplacements(messages, roundReplacements, count)` 是纯函数（ORIGINAL 位置 + 累计 delta），同样
     `(count, raw)` 输入一定给同样的输出
   - Tool 层：`applyToolRestoration` 按 `state.applied` 读 `.compact.json` 缓存，套回 part
   - Stage 层：`applyStageRestorationAllRounds` 按 `state.applied` 读 `.stage.json` 缓存，把 completed
     group 的 parts 替换为 summary

三层都用**缓存 + Index** 分离（Cache 记内容、Set 记"本轮应用过"），所以只要 state 单调增长（Set 只 `add` 不
`delete`，`appliedCrCount` 单调递增），每步重放出的 `messages[0..compactedPrefixEnd]` 就字节一致。

> **为什么不信任 prepareStep 输出的持久性** —— 历史上压缩器曾在 `state.applied.has(id)`
> 时**跳过不压**，认为"上次已压过的 tool 这次输入也是压缩版"。实际上 AI
> SDK 把输入重置成 raw，跳过的结果就是 LLM 在下一步看到 raw
> part。修复是：每步开头从缓存**主动重放**，而不是依赖"上次的输出"。详见 `step-compactor.ts` 的 `replayAll`。

### Cache 命中位置的不变量

前面三条机制联合起来给出一个可验证的**位置不变量**：

> 对任意相邻两步 N 和 N+1，若 state（`appliedCrCount` / `toolCompactionState.applied` /
> `stageState.applied`）不回退，则 step N+1 发给 LLM 的 prompt 在位置 `[0, compactedPrefixEnd_N]` 字节一致于 step N。

具体化为 cache 命中矩阵：

| state 跨步变化                              | `K_{N+1}` vs `K_N`  | 前缀字节                                        | Anthropic cache 结果                                                                   |
| ------------------------------------------- | ------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------- |
| 无变化                                      | `K_{N+1} = K_N`     | `[0, K-1]` 完全一致                             | **完全命中**于 `compactedPrefixEnd`                                                    |
| 新消费 fallback（Phase 5 Cr 触发；count++） | `K_{N+1} = K_N + 1` | `[0, K_N - 1]` 一致；`[K_N]` 是新 round summary | **Partial 命中**于 step N 的 `K_N - 1`；step N+1 的新断点 `K_{N+1} - 1` 为后续建 cache |
| 新 Ct / Cs / D1 压缩（pending 区域）        | `K` 不变            | `[0, K-1]` 一致                                 | **完全命中**；pending 字节变化不影响前缀 cache                                         |

关键约束来自 `applyRoundReplacements` 的纯函数性 + frozen `roundReplacements` + 共享 `cand.assistantSummary` 对象：同
`(count, 不可变 initial 前缀)` 输入一定给出同字节输出。Tool / stage 重放只动 pending 区，不影响前缀。`applyCacheControl`
只在 `providerOptions` 加 `cacheControl` 标记，不改 content，所以打断点这一步也不破坏前缀字节一致。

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

| 问题            | 机制                                                                                                                               |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Rule 2 被跳过   | push 的伪 user 让 `lastMessage.role === "user"` 成立，规则"若 last 非 user 则给最后一条真实 user 打断点"永远不触发                 |
| Rule 1 断点作废 | 伪 user 位置每 step 都在 pending 尾部漂移。下一 step 的 stepMessages 在该位置是完全不同的消息（`assistant` 或 `tool`），cache miss |

### Anthropic 4-breakpoint 预算

Anthropic prompt cache 单次请求允许至多 4 个 `cache_control` 断点，本系统恰好占满：

| 断点 | 来源                                    | 位置                                          |
| ---- | --------------------------------------- | --------------------------------------------- |
| 1    | `createCachedInstructions`              | system prompt                                 |
| 2    | `applyCacheControl` Rule 1              | `messages[last]`                              |
| 3    | `applyCacheControl` Rule 2（条件）      | 最后一条真实 user（仅 last ≠ user 时）        |
| 4    | `applyCacheControl` `extraBreakpointAt` | `compactedPrefixEnd`（无压缩时回退 length/2） |

`applyCacheControl` 内部 `marked: Set<number>` 去重——当 `compactedPrefixEnd` 与 Rule
1/2 的位置恰好重合时，不会浪费断点额度。

### Conservative corner

`compactedPrefixEnd` 只跟随
**round 层**边界（`summarizedRoundCount + appliedCrCount - 1`）。Ct 工具压缩和 Cs 段摘要会让 pending 前段也变成"跨 step 稳定"的内容（通过幂等重放），但这部分**不抬升边界**——`compactedPrefixEnd`
仍只指向最后一条 round summary。

这是**安全的保守选择**：

- 正确性：cache 仍命中现有断点，不会 miss
- 没吃满的部分：中间那段稳定 tool/summary 内容没拿到单独断点
- 为什么不做：跟踪 tool 截断的稳定位置需要维护 `toolCompactionState.applied → position`
  映射，复杂度跳一个数量级；而现有断点已经锁住了前缀大头，剩余 pending 段通常不超过 20%

---

## 压缩生命周期（Compaction Lifecycle）

上面几节各自讲清了一个切面——`prepareInitialMessages` 如何还原、cache vs
index 的分离、三字段为什么配对持久化。本节把这些切面串成一个**完整生命周期**：tool / stage 两层 index +
round 层计数在"DB → 内存 → DB"之间如何流动，每个 prepareStep 如何**增量更新** state，轮末如何
**union 写回**，下一轮如何从 DB 重新初始化。

![压缩生命周期](/docs/images/agent-compaction-lifecycle_zh.svg)

### 阶段分解

**① Rn 入口 —— 读 prior checkpoint**

`runAgentRound` 从 `TaskMetadata` 读出
`{ lastStepTotalTokens, compactedRounds, compactedToolIds, compactedStageIds }`。`compactedRounds` 是计数语义（{
summarized, dropped }）；两个 id 字段都是**累积**语义——包含 R1..R\_{n-1} 所有压缩过的决策。同时 `runAgentRound` 把
`checkpoint.lastStepTotalTokens` 写到 `ZapvolContext.lastStepTotalTokens` 作为本轮的 token 估算 baseline，`onStepFinish`
每步用 `step.usage.totalTokens` 覆盖更新。

**② `prepareInitialMessages` —— 三层前置还原**

读到的 checkpoint 喂给 `prepareInitialMessages` 一次 pass 完成还原：round 层按 `compactedRounds.{summarized, dropped}`
决定哪些轮次以 summary/dropped 形式重建；tool/stage 层在 per-round 遍历中调用 `restoreRoundCompactions`，按
`compactedToolIds` / `compactedStageIds` 套 `.compact.json` / `.stage.json` 缓存。产出的 `initialModelMessages` 状态 ≡
R\_{n-1} 末 LLM 看到的状态。

**③ `createStepCompactor` —— 闭包 state 重置**

每轮新建 compactor 时，闭包 state**从零初始化**：

```ts
{
  appliedCrCount: 0,
  toolCompactionState.applied: new Set(),
  stageState.applied: new Set(),
  roundReplacements: Object.freeze([...]),   // 从 prepareInitialMessages 传入的 fallback 池
}
```

**关键**：state 只记录**本轮新增**的压缩决策，不包含 Rn-1 之前的历史。历史已经通过 ② 融入了 `initialModelMessages`
的结构，不需要 state 再记一份。

**④ prepareStep 循环 —— 每步幂等重放 + 增量添加**

每次 LLM 调用前：

- **Phase 1（必经）Replay**：从 raw stepMessages 起，按当前 state 重放
  - `applyRoundReplacements(allMessages, roundReplacements, appliedCrCount)` —— 纯函数
  - `applyToolRestoration(toolCompactionState.applied)` —— 读 `.compact.json` 缓存套回
  - `applyStageRestorationAllRounds(stageState.applied)` —— 读 `.stage.json` 缓存替换
- **Phase 2 预算判断**：`lastUsage.totalTokens ≤ budget` → 早返回，state 本步不变
- 超预算才触发以下三条**新压缩**路径，每条都会写入 state：

| Phase            | 新压缩类型                    | state 变化                                           | 副作用                               |
| ---------------- | ----------------------------- | ---------------------------------------------------- | ------------------------------------ |
| 3 (Ct)           | 新 tool 截断                  | `toolCompactionState.applied.add(newToolCallId)`     | 写 `.compact.json`（可能调用 LLM）   |
| 4 (Cs)           | 新 stage 摘要 / linear cutoff | `stageState.applied.add(newAnchorId)`                | 写 `.stage.json`（可能调用压缩 LLM） |
| 5 (Cr)           | 消费更多 fallback             | `appliedCrCount++`                                   | 无磁盘写入（fallback 已预构建）      |
| 6 (D1 dropTools) | 强制 drop tool placeholder    | `toolCompactionState.applied.add(droppedToolCallId)` | 写 `.compact.json`（无 LLM 调用）    |

`state` 跨步**只增不减**——这是下一步 Phase 1 能从 raw stepMessages 幂等重放到同样压缩态的前提。

**⑤ `captureCheckpoint` —— union 写回**

流式结束后，`createCheckpointCapture` 构造新 checkpoint，**与 prior union**（不是覆盖）：

```ts
compactedRounds.summarized = setupCompactedRounds.summarized + stepCompactor.roundCompactedCount;
compactedToolIds = [...new Set([...prevCheckpoint.compactedToolIds, ...toolCompactionState.applied])];
compactedStageIds = [...new Set([...prevCheckpoint.compactedStageIds, ...stageState.applied])];
```

Union 是关键：若只写当轮 state，Rn-1 的 id 会被覆盖丢失。`compactedRounds.summarized` 做 setup +
runtime 累加，天然累积；tool/stage 层通过 Set union 达成同样的累积语义。

**⑥ `finalizeRound` —— DB 原子写入**

`TaskMetadata` 的三字段（lastStepTotalTokens + compactedRounds + 两个 id 列表）在**同一次** `finalizeRound`
调用中 upsert，要么都写成要么都不写，保证下一轮读到的是一致快照。`task-service.ts` 的 `if (lastStepTotalTokens)`
守卫保证：本轮无任何 step 完成（异常路径）时不写 metadata，DB 保留上一轮 checkpoint —— 跨进程重启也安全。

**⑦ Rn+1 入口 —— 循环回 ①**

Rn+1 启动时 `runAgentRound` 读到的就是 Rn 刚写入的 checkpoint，于是 ② 的 `prepareInitialMessages`
会看到 Rn 的新压缩决策已经并入累积 index 集，把对应的 tool/stage 从缓存套回，再次进入 ③ 的 fresh state 循环。

### 核心不变量清单

| 不变量                                   | 保证                                | 代码位置                                     |
| ---------------------------------------- | ----------------------------------- | -------------------------------------------- |
| state 跨步只增不减                       | 幂等重放前提                        | `Set.add` + `appliedCrCount++`               |
| prior ∪ runtime 写 checkpoint            | 跨轮累积不丢失                      | `agent-round.ts:createCheckpointCapture`     |
| 三字段原子写入                           | `lastStepTotalTokens` 与 index 一致 | `task-service.ts:finalizeRound`              |
| `.compact.json` / `.stage.json` 内容幂等 | 同一 id 多次 apply 结果一致         | `applyToolRestoration` / `tryRestoreStageAt` |
| `applyRoundReplacements` 纯函数          | 同 `(raw, count)` 同输出            | `step-compactor.ts:242`                      |

### 常见误解

- **"state 应该在 Rn+1 初始化时从 checkpoint 加载回来"** —— 不需要，也不应该。checkpoint 的作用是让
  `prepareInitialMessages` 把消息重建到 R\_{n-1} 末态；state 是本轮**新增**决策的记账本，历史决策已经融入
  `initialModelMessages` 的结构。加载回来会让 "新增" 与 "历史" 混淆。
- **"checkpoint 覆盖写就够了，反正 Rn 重新处理所有消息"**
  —— 错。Rn 处理的是**本轮新**的压缩，不会重新为 R\_{n-1} 压缩过的 tool 再产生一次 id。Rn-1 的 id 不在 Rn 的 state 里，若覆盖写就丢了。
- **"每步都要落盘三字段快照"** —— 不需要。checkpoint 只在
  `finalizeRound`（流结束）写一次。步内的 state 变化是纯内存操作，仅 `.compact.json` / `.stage.json` 按需落盘。

---

## 配置

关键常量分布在 `config.ts`（算法阈值）和 `budget.ts`（`W_SYSTEM_DEFAULT` /
`W_TOOLS_DEFAULT`，每轮 wEff 实测的默认占位值）：

| 常量                           | 默认值 | 用途                                                                                             |
| ------------------------------ | ------ | ------------------------------------------------------------------------------------------------ |
| `BUDGET_RATIO`                 | 0.2    | trigger 阈值占 `wEff` 的比例（迁移起步值，spec §1.3 设计目标 0.85；注释见 config.ts）            |
| `HYSTERESIS_TARGET_RATIO`      | 0.85   | stop 阈值 = `budget × 此值`，留余量防颠簸（spec §1.3）                                           |
| `W_OUTPUT`                     | 8000   | 输出预留 tokens（计算 wEff 时扣除）                                                              |
| `W_SYSTEM_DEFAULT`             | 10000  | 系统提示词 tokens 默认值（实测值通过 `BudgetOpts.wSystem` 传入）                                 |
| `W_TOOLS_DEFAULT`              | 5000   | 工具定义 tokens 默认值（实测值通过 `BudgetOpts.wTools` 传入）                                    |
| `K_RECENT_ROUNDS_RAW`          | 1      | 最新 K 个**已结束** round 不进 Cr 候选（含 in-progress 共 2 raw round）                          |
| `TOOL_KEEP_BUDGET_RATIO`       | 0.3    | Ct 体积保护：从最新倒序累加占 `budget × 此值` 以内的 tool 免压（替代旧的 `TOOL_KEEP_RECENT=N`）  |
| `TOOL_HARD_CEILING_RATIO`      | 0.5    | Ct 单工具硬顶：单 tool size > `budget × 此值` 时无论新旧强制候选                                 |
| `TOOL_TRUNCATE_CHARS`          | 1000   | Ct 工具 `compact()` 钩子的字符预算                                                               |
| `TOOL_MIN_TOKENS`              | 4500   | Ct / dropTools 候选 size 下限（小工具无压缩 ROI 不进候选）`= 3 × TOOL_TARGET_TOKENS`             |
| `TOOL_TARGET_TOKENS`           | 1500   | 单 tool 压缩后目标 tokens；`countEffectiveSegmentTokens` 用此对已 Ct 工具折算                    |
| `PRECOMPACT_TRIGGER_TOKENS`    | 2500   | `onToolCallFinish` 预压缩触发阈值：tool 结果 ≥ 此值时同步调便宜 LLM 压缩并写缓存                 |
| `SUMMARY_KEEP_BUDGET_RATIO`    | 0.4    | Cs linear cutoff 体积保护：尾部累计 `target × 此值` 内免摘要（替代旧的 `SUMMARY_KEEP_RECENT=N`） |
| `SUMMARY_COOLDOWN_RATIO`       | 0.1    | Cs 冷却比例：上次摘要后 token 增长须达 `target × 此值` 才允许再次摘要                            |
| `ROUND_TARGET_TOKENS`          | 3000   | Cr 单轮摘要后的目标 token 数                                                                     |
| `SEGMENT_TARGET_TOKENS`        | 3000   | Cs 段摘要后的目标 token 数                                                                       |
| `SEGMENT_MIN_TOKENS`           | 5000   | Cs stage 可压缩闸门（effective tokens < 此值 → 保留 inline，无 ROI）                             |
| `SEGMENT_LINEAR_CUTOFF_TOKENS` | 7500   | Cs A 路径累加切段阈值（`= SEGMENT_MIN_TOKENS × 1.5`）                                            |
| `TAIL_CEILING_RATIO`           | 0.5    | tail 用户输入硬顶：tail tokens > `budget × 此值` 时触发"超大 text part 转文件"                   |
| `ROUND_TOOL_OUTPUT_CHARS`      | 2000   | round-precompact：发给压缩 LLM 时非最后一个 tool-result 截断字符数                               |
| `ROUND_TOOL_ARG_CHARS`         | 100    | round-precompact：发给压缩 LLM 时 tool-call input 字符串值截断字符数                             |

## 持久化字段

`TaskMetadata`（DB `task.metadata` jsonb 列）中与压缩相关的三个配对字段：

| 字段                  | 类型                      | 用途                                                                                                     |
| --------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------- |
| `lastStepTotalTokens` | `number`                  | 上一轮末 LLM 实测的总 token 数（`step.usage.totalTokens`）                                               |
| `compactedRounds`     | `{ summarized, dropped }` | Round 层（累积计数）：被 Cr 折叠 / dropped 化的 compactable 轮次数；同时承载 Cr 状态恢复                 |
| `compactedToolIds`    | `string[]`                | Tool 层 index（累积 union）：到 Rn 末为止所有应用过 Ct 截断 + dropTools placeholder 的 `toolCallId` 列表 |
| `compactedStageIds`   | `string[]`                | Stage 层 index（累积 union）：到 Rn 末为止所有应用过 Cs stage 摘要的 `anchorToolCallId` 列表             |

**三字段成对写入**：必须在同一个 `finalizeRound` 调用中一起更新，共同描述同一个压缩快照。两个 id 字段都是**累积**语义：
`createCheckpointCapture` 把 prior checkpoint 的 id 与当轮 runtime state union 后写入。次轮启动时由
`prepareInitialMessages` 一次遍历完成三层前置还原：

```
prepareInitialMessages：
  computeRoundStatuses（按 compactedRounds.{summarized, dropped} 决定 round 层）
  buildResult per-round：
    raw → restoreRoundCompactions（按 compactedToolIds / compactedStageIds 还原 tool / stage 层）
```

整个还原过程**不依赖运行时预算压力**，初始消息状态 ≡ 上轮末 LLM 看到的状态。

> **删除字段**：早期版本曾持久化 `compactedRoundIds: number[]`（被 Cr 折叠的 round idx 列表）作为第四字段，但
> `prepareInitialMessages`
> 从未读取过它（恢复逻辑用 count-based）—— 已移除。Cr 完全自包含序列化（含 summaryMessage 内嵌）留 v2（spec
> §9.7.1 方案 B）。
