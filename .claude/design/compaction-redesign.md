# Compaction 系统重新设计清单（WIP）

> **状态**：讨论稿，持续迭代。汇总自对 Claude Code compaction 文档的对比分析 + 我们当前 codebase 现状。
>
> **用途**：锚定待决事项、分阶段执行计划、以及每个决策背后的推理链，方便反复讨论不用重新找上下文。
>
> **不是**：对外发布的架构文档（那份在 `apps/marketing/src/content/docs/en/architecture/compaction.md`，需要改动定稿后再同步更新）。

---

## 目录

1. [现状快照](#1-现状快照)
2. [重大发现：BUDGET_RATIO 代码 vs 文档矛盾](#2-重大发现budget_ratio-代码-vs-文档矛盾)
3. [vs Claude Code 对齐度分析](#3-vs-claude-code-对齐度分析)
4. [核心权衡：Budget 阈值 × 缓存策略的耦合](#4-核心权衡budget-阈值--缓存策略的耦合)
5. [清理旧工具的时机判断](#5-清理旧工具的时机判断)
6. [改动清单（优先级排序）](#6-改动清单优先级排序)
7. [分阶段执行计划](#7-分阶段执行计划)
8. [开放讨论点](#8-开放讨论点)
9. [改动日志](#9-改动日志)

---

## 1. 现状快照

### 1.1 已完成的近期重构（最近这轮对话的成果）

| 改动 | 原状 | 新状 |
|---|---|---|
| Rn-1 round 保护 | `< roundFallbacks.length - 1`，Rn-1 留最后 | 删除，预算驱动 oldest-first 线性消费 |
| `TOOL_KEEP_RECENT=6` 工具保护 | 计数保护最新 6 个工具 | 预算保护 `TOOL_KEEP_BUDGET_RATIO=0.3` + 硬顶 `TOOL_HARD_CEILING_RATIO=0.5` |
| `SUMMARY_KEEP_RECENT=10` | 计数保留最近 10 个 tool parts | 预算驱动 `SUMMARY_KEEP_BUDGET_RATIO=0.4` |
| 超大用户 tail | 无处理，直接送 LLM | `TAIL_CEILING_RATIO=0.5` 触发，offload 到沙箱文件 + 占位符 |
| 工具默认 compact fallback | 无钩子的工具不压 | 预留 `defaultCompactor` 占位（TODO: 后续实现 offload + 占位符） |
| `ZapvolContext.contextTokens` | 无字段；token 数从 `steps[].usage` 读 | 加字段，`onStepFinish` 写，`getContextTokens` getter 读 |
| `createStepCompactor` 签名 | 4 参数（含 lastContextTokens seed）| 3 参数（`seedContextTokens` 删除） |
| `compact()` 签名 | `(messages, steps, options)` | `(messages, options)` —— 不再依赖 AI SDK `StepResult[]` |
| 字段命名 | `initialMessageCount` / `lastContextTokens` / `prepareStep` | `summarizedRoundCount` / `contextTokens` / `apply` |
| 工具辅助文件 | `compact-helpers.ts`（名字模糊）| `tool-compact-helpers.ts` |

### 1.2 现有三层压缩架构

```
Tier 0: Round Degradation（轮次降级）
  - Plan-phase: restoreMessages 根据 checkpoint 初始化 status
  - Runtime: consumeMoreFallbacks 按预算动态降级 oldest-first
  - 成本：O(1)，使用预生成的 RoundSummary，零 LLM 调用
  - 压缩比：10-25×（5k → 200 tokens）

Tier 1: Tool Output Truncation（工具截断）
  - Precompact hook（onToolCallFinish）：工具返回 > PRECOMPACT_TRIGGER_TOKENS=2500 立刻压
  - Runtime: truncateTools 按预算选候选（oldest-first）
  - 每工具通过 ServerToolConfig.compact 自定义压缩策略
  - 成本：O(n) 每工具 LLM 调用（可缓存到 .compact.json）
  - 压缩比：2-3×

Tier 2: LLM Summarization（LLM 摘要）
  - Stage-aware: 按 write_todos 分组压缩已完成阶段（批量 LLM 调用）
  - Linear cutoff: stage 不适用时，按预算尾段保留，前缀整体 LLM 摘要
  - Summary schema: { taskOverview, currentState, keyDecisions, fileChanges, nextSteps, preserve? }
  - 成本：1-N LLM 调用，有 cooldown（SUMMARY_COOLDOWN_RATIO=0.1）
  - 压缩比：80-95%
```

### 1.3 关键常量

```typescript
// packages/backend/src/agent/compaction/config.ts
BUDGET_RATIO = 0.2               // ⚠️ 触发阈值 = contextWindow × 20%（与文档"80%"矛盾，见 §2）
TOOL_TRUNCATE_CHARS = 1000       // 单工具超此字符数才有压缩意义
TOOL_KEEP_BUDGET_RATIO = 0.3     // 尾段工具保护预算（budget × 0.3 的 size 免压）
TOOL_HARD_CEILING_RATIO = 0.5    // 单工具硬顶（budget × 0.5 超过即压无论位置）
SUMMARY_KEEP_BUDGET_RATIO = 0.4  // LLM 摘要尾段保护预算
SUMMARY_COOLDOWN_RATIO = 0.1     // 摘要冷却阈值
TAIL_CEILING_RATIO = 0.5         // tail 超此倍触发 offload 到文件
PRECOMPACT_TRIGGER_TOKENS = 2500 // 工具 finish 时预压缩阈值
```

### 1.4 当前数据流

```
轮次起点 (agent-round.runAgentRound):
  ctx.contextTokens = checkpoint.contextTokens       ← seed
  ↓
  restoreMessages():
    Step 0: sanitizeOversizeTail（大 tail 转文件）
    Step 1: 估算总 tokens
    Step 2: resolveRoundStatus（plan-phase 决策）
    Step 3: buildResult + restoreRoundCompactions   ← 前置还原上一轮状态
  ↓
  createStepCompactor() → stepCompactor
  ↓
  agent.stream({
    prepareStep({ messages }):
      stepCompactor.apply(messages)                 ← 每步压缩
      applyCacheControl(compacted, { extraBreakpointAt: compactedPrefixEnd })
    onStepFinish(step):
      ctx.contextTokens = step.usage.totalTokens    ← 每步更新
    experimental_onToolCallFinish:
      createPrecompactHook（工具 > 2.5k 立即压）
  })
  ↓
  onFinish → captureCompactionCheckpoint() → 持久化到 DB
```

---

## 2. 重大发现：BUDGET_RATIO 代码 vs 文档矛盾

**代码：**

```typescript
// config.ts:15
export const BUDGET_RATIO = 0.2;
```

**文档：**

```markdown
// apps/marketing/src/content/docs/en/architecture/compaction.md:31
The budget threshold is **80% of the model's context window** (`BUDGET_RATIO`).
```

**Claude Code 同位数字：** `effectiveWindow - 13000` ≈ **93%**（200k 模型在 167k 触发）。

### 问题

- 代码 20% ≠ 文档 80% ≠ CC 93%
- 按 20% 跑：200k 窗口在 **40k** 就开始压缩，浪费 80% 额度
- 压缩越早：LLM 调用越频、cache 断点越频繁重置、**每步成本反而更高**

### 待办

- [ ] **查 git log** 定位 `BUDGET_RATIO = 0.2` 的提交 + 原始意图
- [ ] **跑实测** 开启 debug 日志，看 production 里真实 `compaction.step_triggered` 发生的 `currentTokens` 和 `budget` 的数值
- [ ] 判定：代码打字错了（应为 0.8），还是文档过期（意图就是激进早压）

如判定为 bug → 进入 [§7 Phase 2](#72-phase-2探索性上调budget_ratio-→-05)。
如判定为有意 → 讨论是否维持 + 文档更新。

---

## 3. vs Claude Code 对齐度分析

### 3.1 总览

| 维度 | Claude Code | 我们 | 差距评价 |
|---|---|---|---|
| 层级数 | 5 层 | 3 层 + precompact hook | 规模合理，不需要对齐层数 |
| 第一道防线 | Microcompact 每轮必跑，零 LLM | Precompact（tool finish 时触发）| **部分等价**（我们是 per-tool eager，不是 per-step broadcast）|
| 触发阈值 | `effectiveWindow - 13k` ≈ 93% | `× 0.2` = 20% | **差一个数量级**（见 §2）|
| LLM 摘要 sections | 9（含 errors/user-msgs）| 6 | 可补 |
| Tool call 防御 | NO_TOOLS_PREAMBLE 三明治 | aiGenerateStructured schema 路径免疫 | **我们结构上已解决** |
| 边界标记 | `compact_boundary` 独立消息 | `<system-reminder>` 包裹文本 | 观测性弱，但不影响逻辑 |
| 413 反应式处理 | 专门 handler + 重试 | 无 | **缺** |
| 熔断器 | `MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES=3` | 无 | **缺** |
| 手动 /compact | 有 | N/A | 不需要 |
| PreCompact hook | 外置用户可扩展 | 内置（onToolCallFinish）| 价值观不同，不改 |

### 3.2 我们做得比 CC 好

| 特性 | 说明 |
|---|---|
| Round-based 压缩单元 | 对话轮次是语义单元，比 CC 的 message-window 更合理 |
| Stage-aware（write_todos 分组）| 按任务结构压缩，CC 没有 |
| 字节同一性 replay | `.compact.json` / `.stage.json` 缓存 + replayAll 保证跨 step byte-identical |
| Round fallback pre-build | 每轮末异步预生成 RoundSummary，plan-time 零 LLM 成本 |
| 工具自定义 compact() hook | 每工具定义自己的压缩策略，CC 的 microcompact 统一占位符 |
| 用户超大 tail → 文件 offload | CC 没这一层（但也很少遇到此场景） |

### 3.3 CC 有而我们不需要

- **Session Memory 层**：依赖长期记忆提取，我们没这个系统
- **Context Collapse**（90/95% 第二压缩系统）：我们的 "summary → dropped" 已兜底
- **3 个 summary prompt 变体**（BASE / PARTIAL / PARTIAL_UP_TO）：我们 stage-aware + cutoff 已是位置感知

---

## 4. 核心权衡：Budget 阈值 × 缓存策略的耦合

**这是这次讨论最重要的发现**：budget 阈值的选择**本质上是成本模型的选择**，不能孤立讨论。

### 4.1 两种模式的成本画像

**20% 模式（现状）：**
```
每步上下文 ≈ 40k tokens
缓存命中率：中（压缩频繁 → cache invalidation 频繁）
每步成本 ≈ 40k × 0.55×（50% hit × 0.1× + 50% miss × 1×）= 22k 相对单位
```

**80% 模式（对齐 CC）：**
```
每步上下文 ≈ 160k tokens
缓存命中率（理想）：90%+（稳定 prefix）
  → 160k × 0.19× = 30k 相对单位
缓存命中率（退化）：50%
  → 160k × 0.55× = 88k 相对单位
```

### 4.2 决定成败的是缓存

- 若缓存命中率 > 80% → 80% 模式比 20% 便宜 20-30%
- 若缓存命中率 < 50% → 80% 模式比 20% 贵 3-5×

**直接切 0.2 → 0.8 等于"先上高速再修刹车"。** 必须先做缓存优化基础设施。

### 4.3 Anthropic cache 定价（复习）

| 操作 | 费率（相对 base input）|
|---|---|
| 正常输入 | 1× |
| 写 5-min cache | 1.25× |
| 写 1-hour cache | 2× |
| 读 cache hit | 0.1× |

回本公式：
- 5-min TTL：1 次读回本（k ≥ 0.28）
- 1-hour TTL：2 次读回本（k ≥ 1.11）

### 4.4 缓存优化四大杠杆

1. **1-hour TTL**：agent 任务常 > 5 min，5-min TTL 经常冷。1-hour 写成本 2×，但寿命 12×，**期望收益碾压**
2. **更激进的 precompact**（见 §5）：降 PRECOMPACT_TRIGGER_TOKENS，让工具在 finish 时压（cache 安全时机）
3. **滞后带（hysteresis）**：budget 越界 1 token 就触发太敏感，加 5% buffer（仅 105% 才真正 consumeMoreFallbacks）
4. **Cache breakpoint 额度审计**：Anthropic 允许 4 个断点，确认现在都放在哪儿、是否最优

---

## 5. 清理旧工具的时机判断

**讨论焦点**：CC 有"microcompact 每轮必跑清老工具"，我们要不要对齐？

### 5.1 CC 的两条路径

- **Path A（time-based）**：距上次 assistant 消息超阈值（cache 已冷），此时清理不损 cache（cache 反正要重建）
- **Path B（cache editing, feature-flagged）**：用 Anthropic cache editing API 从**服务端**删 block，本地字节不改，cache 仍命中

### 5.2 为什么"每步清老工具"对我们是错的

Mutation 型压缩（raw → compressed 在老位置）**必然 invalidate 从该位置起的全部 cache**。我们没有 CC 的 Path B（Anthropic 没有公开的 cache editing API），只剩 Path A 思路。

### 5.3 我们已有的"cache 安全时机"

| 时机 | 机制 | 为什么 cache 安全 |
|---|---|---|
| Tool finish | `createPrecompactHook` 把 > 2.5k 的工具立刻压 | 工具刚 finished，还没进 cache；压完一步到位，后续所有 step 看到的都是这个字节序列 |
| Round boundary | `restoreMessages` 重建 initialModelMessages | 新轮开始时 cache prefix 自然重建，顺便补压不损 |

**运行中（mid-round）绝不主动清理**——除非 cache 注定要冷（`time-since-last-LLM-call > 4 min`），但 1-hour TTL 后这种 case 罕见。

### 5.4 判断标准（一句话）

> **Cache 还热时不清，cache 要死或重建时才清。** 具体时机：
> - Tool finish（eager precompact）
> - Round boundary（restoreMessages 内部补刀）
> - TTL 过期（time-based，仅在 5-min TTL 时有用）

---

## 6. 改动清单（优先级排序）

### P0（先办，影响整体行为）

| # | 改动 | 文件 | 说明 |
|---|---|---|---|
| 1 | **核实并修正 BUDGET_RATIO** | `config.ts` | git log + 实测日志 → 决定 0.2 是 bug 还是设计；见 §2 |

### P1（缓存基础设施，必须在 Phase 2 前完成）

| # | 改动 | 文件 | 说明 |
|---|---|---|---|
| 2 | 1-hour TTL for round-summary breakpoint | `applyCacheControl` / model.ts | 改写入时 `{ type: "ephemeral", ttl: "1h" }`；对 production agent 任务是净收益 |
| 3 | 降 `PRECOMPACT_TRIGGER_TOKENS` 2500 → 500-1000 | `config.ts` | 更多小工具在 finish 时压（cache 安全时机），减少 mid-round 压缩 spike |
| 4 | 413 reactive 处理 | `agent-round.ts` catch | status 413 → 强制 consumeMoreFallbacks + 重试一次 |
| 5 | Cache breakpoint 额度审计 | `applyCacheControl` | 确认 4 个断点分配；可能重新分配 |
| ~~6~~ | ~~删除 `length/2` fallback~~ | **撤销**（见 §6.4） | Backward lookback 20 blocks 的机制下，length/2 是必要中继，删了会让 last-msg 够不到 compactedPrefixEnd |
| ~~7~~ | ~~漂移断点 ROI 审计~~ | **撤销**（见 §6.4） | 漂移断点实际能被后续 20 步共同命中，加上读续 TTL，ROI 远高于之前以为的 |
| **N1** | **最小 cacheable size 保护** | `model.ts applyCacheControl` + `logger` | **silent failure** 源头：若前缀 < model_minimum（2k-4k tokens），断点是没用的。需 size 检查 + telemetry 监控 `cache_creation_input_tokens === 0` |
| **N2** | **20-block lookback 窗口监控** | `cache.breakpoints_placed` telemetry | 监控 `lastIndex - compactedPrefixEnd` 分布，> 20 时断链；决定中继策略 |
| **N3** | **Hierarchy invalidation 审计** | tool-discovery / activeTools | MCP 工具动态变更会让整个 cache 链失效，需要评估 |

### P2（中期，缓存基础设施稳定后）

| # | 改动 | 文件 | 说明 |
|---|---|---|---|
| 6 | Budget hysteresis | `step-compactor.ts` | 超 budget ≤ 5% 不触发 consumeMoreFallbacks，保 cache 稳定 |
| 7 | 连续失败熔断器 | `StepCompactorOptions` + `compact()` | `consecutiveFailures ≥ 3` 后不再尝试，直接返 raw |
| 8 | 扩 summary schema | `step-summarizer.ts` | 加 `errorsAndFixes` + `userMessages` 两个 section |
| 9 | Round-boundary tool cleanup | `orchestrator.ts buildResult` | 新轮开始时补一次 tool truncation，cache 自然重建时做 |

### P3（长期 / 观测类）

| # | 改动 | 文件 | 说明 |
|---|---|---|---|
| 10 | 显式 `compact_boundary` 消息类型 | `ZapvolMessage` 联合类型 | 观测/审计用，非功能需求 |
| 11 | Cache hit rate 告警阈值 | telemetry | 命中率跌破 X% 触发告警 |
| 12 | 默认工具 compact fallback（实现，非占位）| `tool-compact-helpers.ts` | 当前占位；实现后所有工具至少有默认 offload 行为 |

### 6.4 Anthropic Cache 实际机制（2026-04-23 补充 + 继续深入）

#### 关键澄清："block" 是什么

文档没直接定义，但从示例推出：**"block" = 单个 content block（content element），不是 message，不是 token 单位**。

```
一条 user message 里两个 text block（= 2 blocks）：

{
  "role": "user",
  "content": [
    { "type": "text", "text": "A" },                        <-- block 1
    { "type": "text", "text": "B", "cache_control": {...} } <-- block 2
  ]
}
```

**一次 agent step 里 block 数量估算**：

| Step 产物 | Block 数 |
|---|---|
| Assistant message: text + tool_use × 2 | 3 |
| Tool result message × 2 | 2 |
| **每步合计** | **~5 blocks** |

**20-block lookback 窗口 ≈ 4 步**。

#### Block 数 vs 最小 cacheable tokens（两个概念不混）

| 概念 | 单位 | 含义 |
|---|---|---|
| "Block" | 结构单位（content element）| lookback 窗口计数（20 blocks）|
| "最小 cacheable tokens" | Token 数量 | 整段 prefix 总 token 数，达不到整段 prefix 不 cache |

这两个是独立约束，**都要满足**才有 cache。

#### Backward lookback 的硬约束

1. **≤ 20 blocks**
   > "The lookback window is 20 blocks."

2. **必须有之前的写入才能找到**
   > "The lookback can only find entries that earlier requests already wrote."

3. **中继断点策略**（文档推荐）
   > "If a growing conversation pushes your breakpoint 20 or more blocks past the last write, the lookback window misses it. Add a second breakpoint closer to that position from the start so a write accumulates there before you need it."

#### 巨型 block 是否被切分（2026-04-23 补充验证）

查阅文档：**不切**。一个 50k tokens 的 text block 或 100k 的 tool_result 仍然是 **1 个 block**，占 20-block 窗口的 1 个 slot。

> "**Turn 3: 35 blocks**, breakpoint on block 35. The system checks 20 positions (**blocks 35 through 16**)..."

"blocks 35 through 16" 是**结构位置计数**，不是 token 数。`cache_control` 只能放在 content block 边界，**不支持 intra-block 切分**。

**含义**：

| 压缩方式 | 省 tokens？| 省 blocks？|
|---|---|---|
| 工具截断（压缩 tool_result 内容）| 是 | **否** —— 还是 1 个 block |
| Stage summary（插入摘要消息）| 是 | **否**（+1 block） |
| Round summary（U+A → 1 条 summary）| 双倍 | **是** —— 从 ~5 blocks 压到 1 |

**关键**：**round summary 是唯一真正压缩 block 数的机制**。Token 压缩救 cache 命中的 token 账，**但救不了 block 链条**——long-running task 必须靠 round summary 把 block 计数压下来才能让 `lookback` 窗口接得上。

#### AI SDK → Anthropic API 的 cacheControl 映射（2026-04-23 验证）

读 `@ai-sdk/anthropic@1.2.12` 源码（`dist/index.mjs:210-220`）：

```javascript
// SDK 遍历 message.content 数组
for (let j = 0; j < content.length; j++) {
  const part = content[j];
  const isLastPart = j === content.length - 1;
  const cacheControl =
    getCacheControl(part.providerMetadata) ??              // 先查 part 自己的
    (isLastPart ? getCacheControl(message.providerMetadata) : void 0);
  //              ↑ 仅"最后一个 part"继承 message-level
}
```

**关键事实**：我们代码里 `providerOptions.anthropic.cacheControl` 设在 message 级别时，SDK 把它**只应用到该 message 的最后一个 content part**。

**语义对应**：

| 代码层 | Anthropic API 层 |
|---|---|
| `addCache(msgIndex)` | `cache_control` 标在 message[msgIndex] 的**最后一个 content block** 上 |
| Cache prefix end = message[msgIndex] 末尾 | Cache prefix end = 该 message 最后一个 block 结束处 |
| Message 距离（code） | Block 距离（Anthropic），通常 **2-5× 倍放大** |

**含义**：我们代码里看 `lastIndex - compactedPrefixEnd = 15` 条 message 似乎不远，映射到 Anthropic 的 block 坐标可能 **40-75 blocks**，远超 20-block 窗口。

#### 对我们设计的硬算（含 message → block 放大系数）

按新估算（每条 message 平均 3-4 content block）：

| 任务长度 | 代码层 msg 数 | Anthropic block 数 | Cache 链条状态 |
|---|---|---|---|
| 5 步 | ~10 | ~30 blocks | 需 2 个中继断点 |
| 15 步 | ~30 | ~90 blocks | 需 3 个中继断点 + round summary 压缩 |
| 30 步 | ~60 | ~180 blocks | 必须大量 round summary 压缩 |
| 50+ 步 | 100+ | 300+ blocks | 压缩深度是关键 |

断点配额：4 个（automatic 占 1，剩 3 个显式）× 20 blocks = **60 blocks 硬上限**。**即使中等长度任务也会超**。

**设计结论**：
1. 工具截断负责**压 tokens**（省 cache miss 时的成本）
2. Round summary 负责**压 blocks**（让 20-block 窗口能接上）
3. 两者**正交互补**，都不能少
4. **"message 距离"和"block 距离"不等比**—— 监控和策略计算必须用 block 距离
5. 长任务的 cache 可用性 **≈ round summary 压缩深度 × 断点中继策略**

#### 新增待办

- [ ] `applyCacheControl` 的 telemetry 里加**真实 block 距离**字段（不是 message index 差）。实现：对每条 message 的 content 数组累加 length，得到累积 block 位置。
- [ ] `length/2` fallback 改成 **block 层 length/2**，不是 message 层（当前在 block 空间里位置不稳定）
- [ ] Round-summary message 本身是 **1 个 block**（一条 text-only user message），所以 `compactedPrefixEnd` 对应的 block 位置 ≈ `summarizedRoundCount`——**这个映射碰巧 1:1**，不需要放大
- [ ] 大部分 block 放大发生在 **raw round 区**，即 `compactedPrefixEnd` 之后的 pending 区

---

#### 核心机制（verbatim from 官方文档）

> **参考**：https://platform.claude.com/docs/en/build-with-claude/prompt-caching

#### 核心机制（verbatim from 官方文档）

1. **Backward lookback 20 blocks**
   > "On each request the system computes the prefix hash at your breakpoint and checks for a matching cache entry. If none exists, it **walks backward one block at a time**, checking whether the prefix hash at each earlier position matches something already in the cache. The lookback window is **20 blocks**."

2. **Reads refresh TTL for free**
   > "The cache is refreshed for no additional cost each time the cached content is used."

3. **Minimum cacheable size**（silent failure！）

   | Model | Minimum Tokens |
   |---|---|
   | Opus 4.7 / 4.6 / Claude Mythos | 4096 |
   | Sonnet 4.6 | 2048 |
   | Sonnet 4.5 / Opus 4.1 / Sonnet 4 / 3.7 | 1024 |
   | Haiku 4.5 | 4096 |
   | Haiku 3.5 | 2048 |

   > "Shorter prompts cannot be cached, even if marked with `cache_control`. Any requests to cache fewer than this number of tokens will be processed without caching, and **no error is returned**."

4. **Hierarchy invalidation**
   > "The cache follows the hierarchy: `tools` → `system` → `messages`. Changes at each level invalidate that level and all subsequent levels."

5. **4 breakpoint 上限**（含自动 caching 占位）
   > "If 4 explicit block-level breakpoints already exist, the API returns a 400 error. With automatic caching enabled, you can have at most 3 explicit breakpoints."

#### 对我们原分析的修正

| 我之前的判断 | 真实情况 | 修正 |
|---|---|---|
| length/2 fallback "位置每步漂必 miss" | Backward lookback 找到前步 length/2 cache → HIT | **length/2 是必要的中继**，不是浪费 |
| last-msg 断点 "写 1 次读 1 次" | lookback 窗口内未来多步都能 hit，且读续 TTL | **ROI 被低估**，last-msg 实际每写能被后续 20 步共同 hit |
| 5-min TTL 对长 step 严重 | 只要中间有 LLM 调用命中过就续期，实际 5-min 够用 | **1-hour TTL 收益被我高估**，需重新评估 |

#### 现在真正要关心的（新增优化项）

**N1. 最小 cacheable size 保护**（**优先级紧急**）

如果 `compactedPrefixEnd` 前缀 < model 最小门槛（2048-4096 tokens 视 model 而定），**标 cache_control 是 silent failure**——无任何提示但也无任何效果。

**待办**：
- [ ] 在 `applyCacheControl` 加前缀 size 检查：若 `compactedPrefixEnd` 之前的 token 估算 < model_minimum，则不标 breakpoint（占住额度无意义）
- [ ] 在 `cache.breakpoints_placed` telemetry 加 `prefixTokensApprox` 字段，dashboard 上监控"前缀 < 最小门槛"的比例
- [ ] 读 response 的 `cache_creation_input_tokens` / `cache_read_input_tokens`，在 0/0 时告警（silent failure 的真实信号）

**N2. 20-block 窗口约束 + 中继策略**

当 `last-msg` 到 `compactedPrefixEnd` 距离 > 20，lookback 断链。现有 `length/2` 回落是一个简易中继，但可能不是最优位置。

**待办**：
- [ ] 监控每步 `lastIndex - compactedPrefixEnd` 距离分布
- [ ] 若 > 20 的比例高：考虑在 `20 * k` 位置（k=1, 2, ...）显式放中继断点，而非 length/2
- [ ] 评估：多个中继断点 vs 漂移单中继，哪个命中率更稳定

**N3. Hierarchy invalidation 审计**

- [ ] Tool discovery 动态开关工具（MCP）会改 tools 定义 → 整个 cache 链失效
- [ ] 检查 `activeTools` 在 prepareStep 里是否会频繁改动
- [ ] 若会，需要权衡：工具池稳定性 vs cache 寿命

---

### 6.5 漂移断点问题深入分析（**已部分被 6.4 推翻，仅保留历史推理**）

当前 `applyCacheControl` 每步放 **3 个断点**（加 system 共 4）：

```
- last message         ← 位置 = stepMessages.length - 1，每步 +N
- last user (if last ≠ user)  ← 位置 = 最新 user 消息下标，每步可能变
- compactedPrefixEnd（或 length/2 fallback）  ← 前者稳定，后者每步漂
```

#### 漂移断点的经济学

以 `last message` 为例：

| Step N | Step N+1 | Step N+2 |
|---|---|---|
| 标 cache at idx=20 | 命中 idx=20 的内容 + 新标 cache at idx=23 | 命中 idx=23 的内容 + 新标 cache at idx=26 |
| 写成本 1.25× | 读成本 0.1× + 写成本 1.25× | 读成本 0.1× + 写成本 1.25× |

**每个位置只被"写一次、读一次"**：
- 写成本：`1.25×` 本步 tokens
- 读成本：`0.1×` 下步 tokens（只下一步命中，再下一步位置就变了）
- 对比不标：`1×` 读

单步节省 = (1 - 0.1 - 0.25) = **0.65×** 那段 tokens。数学上仍然赚，但**每个写入只回收 1 次读**（破 k=1 临界的 1 次读回本，收益刚好过线不多）。

#### 对比稳定断点

`compactedPrefixEnd` 和 system 是**稳定位置**：

- 写一次，读 N 次（N = 本轮步数 + 跨轮命中次数）
- 每次写入摊薄到 N 次读，经济性**高一个数量级**

#### 优化方向（需进一步讨论）

**方案 A：接受现状 + 上 1-hour TTL 救济**

5-min TTL 下，长 step（大文件读、subagent 递归）可能让 last-msg cache 来不及下步就过期。1-hour TTL 让 last-msg 断点**有效寿命** 12×，哪怕"只读一次"也变得更宽松（很少 miss 因为 TTL 过期）。

代价：1-hour 写成本 2× vs 5-min 1.25×。对 last-msg 这种"写一次只读一次"的位置，1-hour 的 **break-even 需要 2 读**——last-msg 的读次数理论最多是 1，**实际上不回本**。

**方案 B：移除 `last message` 断点**

既然 last-msg 每步都移、只能 1 读，不如不标。省下一个断点额度，留给未来其他稳定位置（tools 定义尾部、stage 切点等）。

代价：下步失去"已经看到过的 last-msg 前缀"的 cache 命中。但**Anthropic cache 是累积的**——即使没标 last-msg，只要内容匹配某个历史 cache，也会命中；缺的只是**显式声明的那次写入**。

这条要验证：**不标 last-msg 时，下一步的 cache 命中是否仍能覆盖到 prior 步的内容？** 取决于 Anthropic cache 匹配算法是只认显式断点还是会自动 longest-prefix-match。

**方案 C：last-msg 断点改成只在"本步贡献大量新 tokens"时标**

启发式：本步新增 tokens > 阈值（比如 5k）才标 last-msg，否则省断点。理由：新增少 = 下步重读成本低，不值得花 1.25× 写。

**方案 D：根据步内预估寿命动态选 TTL**

- 若 `compactedPrefixEnd` 断点：`ttl: "1h"`（跨步 + 跨轮使用）
- 若 `last-msg` 断点：`ttl: "5m"`（本来就只用一次）
- 若 system 断点：`ttl: "1h"`（整 session 不变）

当前代码全部用同一档，方案 D 把不同断点的寿命期望差异化。

#### 推荐先做

- **P1 #6（删 length/2 fallback）**：无争议浪费，直接删
- **P1 #7** 先做**观测**：在 `cache.breakpoints_placed` telemetry 里加上"本步新增 tokens"、"距上次 LLM 调用时长"、"last-msg 断点位置变化量"三个字段，**积累 1-2 周数据**后决定方案 A/B/C/D 哪个（或组合）

不要凭推理硬改 —— last-msg 断点在 "长 step 少 + 高节奏多 turn" 场景下可能仍然值得；在 "大 subagent 递归 + 长等待" 场景下可能真不值得。需要**数据驱动**。

---

### 已否决（曾考虑，确定不做）

| 想法 | 否决原因 |
|---|---|
| 每步 microcompact 清老工具（CC Path A 仿制）| mutation 型压缩会破 cache，比 CC 路径差；我们的 eager precompact 已覆盖 cache-safe 时机 |
| 引入 Session Memory 层 | 需要一整套长期记忆提取基础设施，价值不抵成本 |
| Context Collapse 第二压缩系统 | 我们的 summary → dropped 兜底已等价 |
| 3 个 summary prompt 变体 | Stage-aware + cutoff 已做位置感知 |

---

## 7. 分阶段执行计划

**核心原则：不要一步切 BUDGET_RATIO 0.2 → 0.8。分三段，每段观察缓存命中率和成本。**

### 7.1 Phase 1：基础设施（不动 BUDGET_RATIO）

**目标**：在 20% 模式下先把缓存优化做完，证明基础设施可用。

**改动**：P1 清单（#2-#5）

**验收**：
- [ ] Cache hit rate 从当前 X% 提升 15% 以上
- [ ] 平均每轮 LLM 压缩调用数下降
- [ ] 观测面板 / 告警上线

**预估时长**：2-3 天开发 + 1-2 周观察

### 7.2 Phase 2：探索性上调 BUDGET_RATIO → 0.5

**目标**：中间阶梯，验证 context 扩大 2.5× 后缓存是否维持。

**改动**：`BUDGET_RATIO = 0.5`

**验收**：
- [ ] Cache hit rate 维持 Phase 1 水平
- [ ] 成本账单下降 20%+
- [ ] P99 任务延迟不劣化

**观察**：1-2 周

**若失败（命中率跌 / 成本升）**：回滚到 0.2，回 Phase 1 查原因

### 7.3 Phase 3：对齐 CC 水位 → BUDGET_RATIO 0.8 + P2 清单

**目标**：最终形态，context 利用率对齐 CC。

**改动**：
- `BUDGET_RATIO = 0.8`
- P2 清单完整落地（hysteresis / 熔断器 / schema 扩展 / round-boundary cleanup）

**验收**：
- [ ] Cache hit rate ≥ 80%
- [ ] 成本账单相对 20% 基线下降 40%+
- [ ] 413 reactive 触发率 < 0.1%（证明 estimation 够准 + handler 兜得住）

---

## 8. 开放讨论点

每项待决 → 先讨论，再进清单。

### 8.1 BUDGET_RATIO 的目标值是 0.8 吗？

- CC 用 93%，我们用 80% 是保守 13%。为什么不直接对齐 93%？
- 是否 0.85 / 0.9 是更合适的终点？
- 对 1M 窗口的 Opus 4.7 是否需要不同比例？
- **待办**：查 CC 为什么选 13k buffer（绝对值而非比例），可能对我们有启发

### 8.2 Precompact 降阈值的下限

- 500 / 750 / 1000 哪个数合适？
- 是否所有工具都值得 finish 时压？某些工具（shell 短输出、write_file）可能根本不需要
- **待办**：统计 production 各工具 output size 分布

### 8.3 Round-boundary cleanup 是否真正值得加

- 现有 restoreMessages 已经通过 `restoreRoundCompactions` 重放历史压缩态
- 所谓"补一次"指的是：**之前没压过的工具**现在压一下
- 但是"之前没压过"意味着"没超 precompact 阈值"，压它的 ROI 是否值？
- **待办**：具体场景分析。precompact hook 异常失败的容错？还是针对"阈值调整前的存量工具"？

### 8.4 熔断器触发后的行为

- 连续失败 3 次，然后呢？
  - 方案 A：降级到 raw，等一会儿再试
  - 方案 B：直接中止当前 agent run，报错给调用方
  - 方案 C：切到更简单的压缩策略（只用机制 0，跳过 1、2）
- **倾向**：方案 A（优雅降级是 compaction 的本义）

### 8.5 Summary schema 扩展的冷启动问题

- 扩 schema 后，**旧数据**（已持久化的 MessageCompaction）没有 errorsAndFixes / userMessages 字段
- 读取时要兼容 undefined
- 写入时新格式会覆盖老格式
- **待办**：schema 版本管理策略？z.union of v1/v2？

### 8.6 1-hour TTL 的成本风险

- 写 cache 从 1.25× 涨到 2×，多 60% 写成本
- 若任务很短（< 3 步），1-hour TTL 反而不回本
- **待办**：是否需要动态选 TTL？（长任务用 1h，短任务用 5m）
- 检测"任务长度"的信号：historical token count？正在跑的 subagent？

### 8.7 漂移断点 vs 稳定断点的最优配比

（详见 §6.5 的深入分析）

核心问题：`last message` 和 `last user` 两个断点**位置每步漂移**，每个位置只"写一次读一次"，ROI 低于稳定断点（system / compactedPrefixEnd）一个数量级。

**待决议题**：

- 是否保留 `last message` 断点？数学上边际正（节省 ~65%/token），但每写入只回本 1 次读；是否值得占 1/4 额度
- `last user` 在"last 非 user 时才标" —— 实际场景覆盖率多大？能否改成条件更严格的启发式
- 差异化 TTL：稳定断点用 1-hour，漂移断点用 5-min，避免 2× 写成本浪费在短命断点上
- 先做**观测**（加 `cache.breakpoints_placed` 的"本步新增 tokens"/"last-msg 位置漂移量"字段），再决定策略

**切记**：不要凭推理改，需要数据。长 step 少的场景 last-msg 断点仍值得；大 subagent 长等待场景可能真不值得。

### 8.8 压缩系统的可测试性

- 现有单测覆盖点 OK，但**缺端到端**的"不同 budget 比例下成本对比"基准测试
- **待办**：能否搭一个"放 3 种典型 task 进去跑，输出 tokens/cost 对比表"的 benchmark harness？

---

## 9. 改动日志

| 日期 | 作者 | 变更 |
|---|---|---|
| 2026-04-23 | Claude + Jonathan | 初稿。合并最近对话中关于 R/T 保护删除、ctx 重构、命名清理、vs CC 对比的所有决策。|
| 2026-04-23 | Claude + Jonathan | §6 新增 P1 #6（删 length/2 fallback）+ #7（漂移断点 ROI 审计）；新增 §6.5 深入分析；§8 新增 8.7 开放讨论点。|
| 2026-04-23 | Claude + Jonathan | **查阅 Anthropic 官方 prompt cache 文档后重大修正**：§6.4 新增"真实机制"（backward lookback 20 blocks + 读续 TTL + 最小 size 2k-4k），§6.5 标记为"历史推理"，P1 #6/#7 撤销，新增 N1（最小 size 保护）/ N2（20-block 窗口监控）/ N3（hierarchy invalidation 审计）。|
| 2026-04-23 | Claude + Jonathan | §6.4 细化 block 定义：block = content element（不切分大 block）；每步平均 3-4 blocks（非重型 5）；**round summary 是唯一压缩 block 数的机制**，工具截断只压 tokens 不压 blocks。长任务 cache 链可用性 ≈ round summary 深度 × 中继断点。|
| 2026-04-23 | Claude + Jonathan | §6.4 验证 AI SDK → Anthropic API 的 cacheControl 映射：message-level cacheControl 只落在该 message 的最后一个 content part 上。代码层 message 距离 vs Anthropic block 距离有 2-5× 放大。length/2 fallback、compactedPrefixEnd 等下标语义需按 block 重新审视。|

---

## 附录：关键文件索引

| 文件 | 职责 |
|---|---|
| `packages/backend/src/agent/compaction/config.ts` | 所有阈值常量 |
| `packages/backend/src/agent/compaction/orchestrator.ts` | `restoreMessages` + `createStepCompactor` + `sanitizeOversizeTail` |
| `packages/backend/src/agent/compaction/step-compactor.ts` | `compact()` 算法 + 三层机制编排 |
| `packages/backend/src/agent/compaction/tool-truncation.ts` | Tier 1（选候选 + 按预算体积保护）|
| `packages/backend/src/agent/compaction/step-summarizer.ts` | Tier 2（stage-aware + cutoff LLM 摘要）|
| `packages/backend/src/agent/compaction/round-summarizer.ts` | 预生成 `RoundSummary` 用于 Tier 0 |
| `packages/backend/src/agent/compaction/compaction-restorer.ts` | 跨步 + 跨轮幂等重放 |
| `packages/backend/src/agent/compaction/offload.ts` | 沙箱文件 offload（工具 + 超大 user tail + LLM 历史）|
| `packages/backend/src/agent/compaction/types.ts` | `StepCompactorOptions`, `CompactionDeps`, `CompactionCheckpoint` 等 |
| `packages/backend/src/agent/agent-round.ts` | `runAgentRound` - compaction 与 AI SDK 对接的胶水层 |
| `packages/backend/src/agent/context.ts` | `ZapvolContext.contextTokens` 字段定义 |
| `packages/backend/src/agent/tools/tool-compact-helpers.ts` | 给工具 `compact()` 钩子用的 LLM 原语 + prompt 骨架 |
| `apps/marketing/src/content/docs/en/architecture/compaction.md` | 对外架构文档（定稿后需同步更新，注意 BUDGET_RATIO 的 80% 描述）|
| `apps/marketing/src/content/docs/en/claude-code/compaction.md` | Claude Code 参考资料（本次对比来源）|
