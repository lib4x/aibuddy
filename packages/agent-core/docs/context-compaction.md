# Agent 上下文压缩系统

## 目录

- [系统概览](#系统概览)
- [整体架构](#整体架构)
- [Phase A: 初始化压缩](#phase-a-初始化压缩)
- [Phase B: 运行时三级压缩](#phase-b-运行时三级压缩)
  - [Level 0: 轮次滑动降级](#level-0-轮次滑动降级)
  - [Level 1: 工具梯度截断](#level-1-工具梯度截断)
  - [Level 2: LLM 对话摘要](#level-2-llm-对话摘要)
- [摘要预计算](#摘要预计算)
- [附录](#附录)

---

## 系统概览

Zapvol
agent 在长对话中需要管理有限的上下文窗口。当消息累积超过预算（`budget = contextWindow × 0.4`）时，系统通过**三级递进压缩**策略逐步压缩较老的消息。

核心设计原则：

| 原则         | 说明                                                         |
| ------------ | ------------------------------------------------------------ |
| 预计算优先   | RoundSummary 在每轮结束时异步生成，运行时零 LLM 开销即可替换 |
| 机械压缩其次 | 工具数据通过 `compact()` 钩子做结构化精简，无需 LLM          |
| LLM 压缩兜底 | 仅在前两级不够时才调用压缩模型生成结构化摘要                 |
| 信息可恢复   | 所有被压缩的原始数据落盘，模型可通过 `read_file` 按需回溯    |

![系统概览](./svg/system-overview.svg)

---

## 整体架构

![整体架构流程](./svg/architecture-flow.svg)

压缩分两个阶段，通过三个关键数据在阶段间传递：

```
Phase A: prepareInitialMessages()
  │
  │ 输出:
  │   ① initialModelMessages — 压缩后的消息数组
  │   ② initialMessageCount  — 前缀摘要消息数（Phase B 跳过不处理）
  │   ③ roundFallbacks       — raw round 的预构建降级方案
  │
  ▼
Phase B: stepCompactor (每步 LLM 调用前)
  │
  │ 关键: Level 1/2 只操作 messages.slice(initialMessageCount)
  │       前缀的 GlobalSummary + RoundSummary 始终保留不动
  │
  ▼
  三级递进: L0 轮次降级 → L1 工具截断 → L2 LLM 摘要
```

**消息按轮次（Round）组织**：`[User, Assistant]` 配对为一轮，末尾未配对的用户消息为 tail。

```
[U₁, A₁, U₂, A₂, U₃]
 ├ Round 1 ┤  ├ Round 2 ┤  ├tail┤
```

---

## Phase A: 初始化压缩

**入口**: `orchestrator.ts` → `prepareInitialMessages()`

![初始化压缩流程](./svg/init-compaction.svg)

新一轮开始前，对历史消息做静态压缩。分两步决策每轮的状态（`raw` / `summary` / `covered`）：

| 步骤                   | 条件                            | 动作                                         |
| ---------------------- | ------------------------------- | -------------------------------------------- |
| Phase 1: GlobalSummary | 存在 globalSummary + checkpoint | checkpoint 及之前 → `covered`（不输出）      |
| Phase 2: RoundSummary  | remaining > 0                   | 从旧到新逐轮 → `summary`，直到 remaining ≤ 0 |

输出结构:

```
┌──────────────┬───────────────────┬──────────────────┬──────┐
│ GlobalSummary│  RoundSummary×N   │   Raw Rounds×M   │ Tail │
│  (可选)      │  (已压缩的轮次)    │  (完整保留)       │      │
└──────────────┴───────────────────┴──────────────────┴──────┘
 ← initialMessageCount →           ← roundFallbacks →
```

每个 raw round 同时构建一个 **RoundFallback**（位置 `start` + `length`、预计算的
`summaryMessage`、`tokenReduction`），从旧到新排列，供 Phase B Level 0 消费。

---

## Phase B: 运行时三级压缩

**入口**: `step-compactor.ts` → `compact()`

每次 LLM 调用前触发，三级按需递进——任何一级达标（`tokens ≤ budget`）即停：

![三级压缩流程](./svg/three-level-cascade.svg)

---

### Level 0: 轮次滑动降级

**文件**: `step-compactor.ts` → `compactRounds()`

最核心的压缩机制。利用 Phase A 预构建的 `roundFallbacks`，**零 LLM 调用**逐个替换最旧的 raw round。

![轮次滑动降级详细过程](./svg/sliding-downgrade.svg)

#### 算法

```typescript
function compactRounds(messages, fallbacks, currentTokens, budget) {
  // 从最旧开始，保护 Rn-1（最后一个 fallback）
  while (fallbacks.length > 1 && tokens > budget) {
    tokens -= fallbacks[0].tokenReduction;
    result = applyFallback(result, fallbacks); // shift + splice + 偏移修正
  }
  // 所有非 Rn-1 都降完了还超 → 最后防线，降级 Rn-1
  if (fallbacks.length === 1 && tokens > budget) {
    tokens -= fallbacks[0].tokenReduction;
    result = applyFallback(result, fallbacks);
  }
}
```

**Rn-1 保护**: `while (length > 1)` 保证最近一轮最后才动——它对当前工作最有价值。

#### applyFallback 的核心：splice + 偏移修正

每次替换将 N 条消息 splice 为 1 条摘要，后续 fallback 的 `start` 必须修正：

![applyFallback 位置调整](./svg/sliding-steps.svg)

```typescript
function applyFallback(messages, fallbacks) {
  const fb = fallbacks.shift()!;
  const result = [...messages.slice(0, fb.start), fb.summaryMessage, ...messages.slice(fb.start + fb.length)];
  const delta = fb.length - 1; // N 条 → 1 条，缩短 delta 条
  for (const remaining of fallbacks) {
    if (remaining.start > fb.start) remaining.start -= delta;
  }
  return result;
}
```

#### 为什么叫"滑动"

fallbacks 是一个**从旧到新的队列**，每步 shift 消费队首（最旧的 raw
round），就像一个滑动窗口——**已压缩区域不断向右滑动扩展，raw 区域不断收缩**，直到 token 预算达标或全部消费完毕。未消费完的 fallback 保留给后续步骤继续使用。

---

### Level 1: 工具梯度截断

**文件**: `tool-truncation.ts` → `truncateTools()`

**作用范围**: 仅操作 `messages.slice(initialMessageCount)` — 前缀摘要消息不动。

![工具截断流程](./svg/tool-truncation.svg)

对 assistant 消息中的 tool parts 做**结构化压缩**（非字符裁切）：

1. **收集** — 遍历 assistant 消息，收集未处理的 tool parts（跳过 `state.tools` 已记录的）
2. **分区** — 最近 `TOOL_KEEP_RECENT`(6) 个保留完整，其余为候选
3. **逐个压缩** — 从最旧开始，每个候选：
   - 查缓存 → 命中直接应用
   - 落盘完整数据 → 调用工具的 `compact()` 钩子 → 写入缓存
   - 够了就停
4. **批量替换** — 一次性 apply 到消息数组

**关键设计**: 没有 `compact()` 钩子的工具**不截断**
— 压缩策略由工具自身定义（`CompactHint.level: "truncate"`）。压缩后输出附带 `_compacted` 恢复提示，模型可 `read_file`
获取完整数据。

---

### Level 2: LLM 对话摘要

**文件**: `step-summarizer.ts` → `summarize()`

最后手段。调用压缩 LLM 将旧消息替换为一条结构化续写摘要。

![LLM 摘要流程](./svg/llm-summary.svg)

1. **冷却检查** — `(currentTokens - lastSummaryTokens) < budget × 0.1` 时跳过，防止频繁调用
2. **计算 cutoff** — 从尾部倒数，保留最近 `SUMMARY_KEEP_RECENT`(10) 个 tool parts
3. **硬约束**: cutoff 不超过最后一条 user 消息 和最后一个 `write_todos`（计划锚点）
4. **摘要生成** — 用截断前的完整数据（`original`）而非截断后的给 LLM，提高质量
5. **替换** — `[summaryMsg, ...truncated.slice(cutoff)]`

摘要后重置冷却: `lastSummaryTokens = budget × 0.5`（粗估，下步精确值由 LLM usage 给出）。

摘要输出结构: `{ taskOverview, currentState[], keyDecisions[], fileChanges[], nextSteps[], preserve? }`

---

## 摘要预计算

### RoundSummary（每轮）

**文件**: `round-summarizer.ts` → `generateRoundSummary()`

每轮 `onFinish` 后异步调用压缩 LLM，生成 `{ results[], fileChanges[], facts[], keyDecisions[] }`。

- 非最后一个 tool-result → `compact(hint.level: "summary")` 更激进截断后发给 LLM
- 最后一个 tool-result → 完整保留（通常是最终结论）
- LLM `usage.inputTokens / outputTokens` → 精确记录为 `originalTokens / summaryTokens`，供 Phase A 决策

### GlobalSummary（跨轮）

**文件**: `round-summarizer.ts` → `generateGlobalSummary()`

多个旧轮次的 RoundSummary 累积后合并为一个 GlobalSummary。增量合并（已有 summary 作为前缀），存储在
`task.metadata.globalSummary`，通过 `checkpointMessageId` 标记覆盖到哪个轮次。

---

## 附录

### 配置参数 (`config.ts`)

| 参数                      | 值   | 用途                               |
| ------------------------- | ---- | ---------------------------------- |
| `BUDGET_RATIO`            | 0.4  | `budget = contextWindow × 0.4`     |
| `TOOL_TRUNCATE_CHARS`     | 1000 | 工具 input/output 超此字符数才截断 |
| `TOOL_KEEP_RECENT`        | 6    | 保留最近 6 个 tool parts 不截断    |
| `SUMMARY_KEEP_RECENT`     | 10   | LLM 摘要保留最近 10 个 tool parts  |
| `SUMMARY_COOLDOWN_RATIO`  | 0.1  | 摘要冷却：需增长 budget × 10%      |
| `ROUND_TOOL_OUTPUT_CHARS` | 2000 | 发给压缩 LLM 时截断 tool output    |
| `ROUND_TOOL_ARG_CHARS`    | 100  | 发给压缩 LLM 时截断 tool input     |

### Offload 落盘

被压缩的数据落盘到磁盘，模型可通过 `read_file` 恢复：

| 类型     | 路径                                                 | 触发时机           |
| -------- | ---------------------------------------------------- | ------------------ |
| 对话历史 | `{OFFLOAD_DIR}/{taskId}.md`                          | 每轮结束 / L2 摘要 |
| 工具数据 | `{TOOL_DATA_OFFLOAD_DIR}/{taskId}/{id}.json`         | L1 截断前          |
| 压缩缓存 | `{TOOL_DATA_OFFLOAD_DIR}/{taskId}/{id}.compact.json` | L1 截断后（内部）  |

![Offload 与恢复机制](./svg/offload-recovery.svg)

### 源码索引

| 文件                             | 职责                                         |
| -------------------------------- | -------------------------------------------- |
| `compaction/orchestrator.ts`     | Phase A + createStepCompactor                |
| `compaction/step-compactor.ts`   | Phase B 三级递进入口 + Level 0 compactRounds |
| `compaction/tool-truncation.ts`  | Level 1 工具梯度截断                         |
| `compaction/step-summarizer.ts`  | Level 2 LLM 摘要                             |
| `compaction/round-summarizer.ts` | RoundSummary / GlobalSummary 预计算          |
| `compaction/offload.ts`          | 落盘 + 缓存                                  |
| `compaction/config.ts`           | 算法参数常量                                 |
| `compaction/types.ts`            | 类型定义                                     |
| `agent-stream.ts`                | 压缩系统与 agent loop 的集成入口             |
