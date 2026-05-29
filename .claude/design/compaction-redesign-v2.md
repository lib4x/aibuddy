# Compaction Redesign v2 —— 双轴杠杆下的简化方案

> **文档定位**:本文是 2026-05-25 对当前 compaction 模块的整体重设计提案,基于"压缩与 cache 是同坐标轴两个独立杠杆"的核心认知重构。
>
> **取代**:`.claude/design/compaction-implementation-gap.md`(已 ARCHIVED 的 v1 spec → 现状 gap 清单)。
>
> **补充**:`.claude/design/compaction-cache-strategy.md`(物理约束 + 经济学事实表,本文继续沿用)。
>
> **不取代**:`apps/marketing/src/content/docs/zh-cn/agent/compaction.md`(当前实现描述)—— 本文落地后再更新该文档。
>
> **来源**:对话主线见 conversation 2026-05-25。

---

## 1. 核心认知

**压缩与 cache 是同坐标轴上的两个独立杠杆,目标函数是 sum 不是 product**。

```
           目标:每 step LLM 调用成本最小化
                       │
          ┌────────────┴────────────┐
          ↓                         ↓
     【压缩】                   【Cache】
     减少 prompt 体积           复用已发送的 prefix
     力臂:体积削减比            力臂:读价折扣(× 0.1)
     约束:信息损失              约束:5min TTL + write 成本 1.25×
     适用:always                适用:expected reads ≥ 2
```

**Anthropic Sonnet 4.6 价格(2026-05)**:input $3.00/M,cache_write $3.75/M(1.25×),cache_read $0.30/M(0.10×)。

**Cache 盈亏平衡**:`3N = 3.75 + 0.3(N-1)` → `N ≈ 1.28`。Prefix 必须被读 ≥ 2 次才不亏。

**关键推论**:**Cache 不是默认有利,要按 expected reads 决定放不放**。

---

## 2. 三条设计原则

1. **压缩按"信息损失最小化"做** —— 不需要 cache 加持就有强力臂(50% 量级),always 做。
2. **Cache 按"expected reads ≥ 2"才放** —— 跨步 ≫ 2(loop 多步)→ 投入;跨轮 < 1(TTL 过期)→ 不投入;跨 HITL ≈
   1-2(短间隔)→ 边缘保留。
3. **逻辑一致 ≠ 字节一致** —— Loop 内 Phase
   R 要求 LLM 看到的历史**语义**自洽,不要求严格 byte-identical。字节一致是 cache 的附带收益,不是 Phase R 的目标。

---

## 3. C0-C5 Graceful Degradation 阶梯

整套压缩重新拆成 6 个 level。**只有 C1 调 LLM**,其余都是 O(1) 替换。每级触发前数据已通过 round-precompact /
offload 落库,降级 **不是丢数据,是从 prompt 移除引用 + 留下 read_file 回收路径**。

| Level  | 名字                     | 触发位置               | 操作                                               | LLM               | 持久层级                             |
| ------ | ------------------------ | ---------------------- | -------------------------------------------------- | ----------------- | ------------------------------------ |
| **C0** | sanitizeOversizeTail     | prepareInitialMessages | 用户超大 text part → 写沙箱文件 + 占位符           | 否                | 沙箱(read_file 回收)                 |
| **C1** | onToolCallFinish 预压    | tool 完成时            | 单 tool > `PRECOMPACT_TRIGGER` → compactor 压      | 是(便宜模型,背景) | stepCompactor.toolMap + 沙箱 offload |
| **C2** | Cr big bang(主释放)      | stepCompactor.apply    | 激活 R_old 的 RoundSummary(oldest-first)           | 否(已 precompute) | activatedRoundCount 内存计数         |
| **C3** | K_RECENT 降级            | stepCompactor.apply    | C2 用尽 → 把 R\_{n-1} 也转 summary + 注入 reminder | 否                | activatedRoundCount + reminder       |
| **C4** | D1 drop in-round tool    | stepCompactor.apply    | C3 用尽 → drop R_n 最旧 tool 为 placeholder        | 否                | toolMap(placeholder entry)           |
| **C5** | throw ContextLengthError | stepCompactor.apply    | C4 仍不够                                          | —                 | 上层(切大窗口 / 报错用户)            |

**关键不变量**:每级触发前必须把当前数据通过 offload 落库或落沙箱。Drop
**不是丢数据,是从 prompt 移除引用 + 留下 read_file 回收路径**。

### 3.1 顺序的逻辑

- **C0/C1 是 always-on 预防**(背景,不在关键路径)。其余是关键路径降级。
- **C2 → C3**:先动已完成的旧 round(无损,有 RoundSummary),再动 R\_{n-1}(轻度损,需 reminder 通知 agent)。
- **C3 →
  C4**:先动 round 级(整轮折叠),再动 tool 级(drop 单个 tool)。理由:R\_{n-1} 折叠是无损转换(LLM 已写过 summary);R_n 内部 tool 是活跃推理上下文,drop 是真损失。
- **C5**:让上层(task-orchestrator)决定 fallback —— 切大窗口模型 / 报错用户 / abort task。

### 3.2 K_RECENT 是 soft 优先级,不是承诺

`K_RECENT_ROUNDS_RAW = 1` 保护最近完成 round 不进 Cr,但在 C3 可降级。极端场景:R*{n-1} 本身就 250K →
toolCompactions 跨轮 snapshot **不再投入**(理由见 §5)→ R*{n-1} 在下轮直接走 Cr 折叠路径(K_RECENT 降级触发)。

---

## 4. 三层状态归属

每个压缩决策的存活时间不同,归属不同层:

```
┌─────────────────────────────────────────────────────────────────┐
│ 跨 step(loop 内,ms 级)                                        │
├─────────────────────────────────────────────────────────────────┤
│ stepCompactor 闭包内存:                                         │
│   toolMap: Map<toolCallId, CompactedPart>  (C1, C4 写)         │
│   activatedRoundCount: number              (C2, C3 写,单调递增)│
│ 重建机制:Phase R 每 step 套用 → byte-identical                  │
└─────────────────────────────────────────────────────────────────┘
                            │ HITL pause
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│ 跨 loop(同 round 内 HITL pause/resume,秒-小时级)              │
├─────────────────────────────────────────────────────────────────┤
│ task.metadata.inProgressRound:                                  │
│   toolCompactions: Record<string, CompactedPart>                │
│   activatedExtraRounds: number                                  │
│ 写入时机:finalizeRound 检测到 awaitingHitl                      │
│ 清空时机:round 自然完成 / aborted                                │
│ 重建机制:Loop K+1 seed stepCompactor 闭包                      │
└─────────────────────────────────────────────────────────────────┘
                            │ round 自然完成
                            ↓
┌─────────────────────────────────────────────────────────────────┐
│ 跨 round(新 round 起手,分钟-天级)                              │
├─────────────────────────────────────────────────────────────────┤
│ DB:                                                              │
│   task.metadata.lastStepTotalTokens   (budget 估算 seed)        │
│   task.metadata.summarizedRoundCount  (prefix 里几个 summary)   │
│   assistant.MessageCompaction.roundSummary  (单一压缩产物)      │
│ 写入时机:round 自然完成,enqueue round-precompact 后台 job      │
│ 重建机制:prepareInitialMessages derive prefix                   │
└─────────────────────────────────────────────────────────────────┘
```

**关键**:跨轮**只**存 `roundSummary`,不存 `toolCompactions`。理由见 §5。

---

## 5. 关键设计决策:跨轮不投入 cache 稳定

**这是与 v1 设计的最大分歧**。

之前讨论的 `MessageCompaction.toolCompactions`
跨轮 snapshot(让 R\_{n-1} 在下轮 prefix 以"raw + 内部 tool 已压"形态字节稳定出现)—— **砍掉,不做**。

理由(双重的):

### 5.1 Cache 经济学:跨轮 cache write 大概率是负 ROI

- Anthropic ephemeral cache TTL = 5 min
- Round 间隔(用户审上轮结果 + 思考 + 输入下一轮):分钟级到小时级
- 绝大多数 round 切换时,上轮写过的 cache 已过期
- 那次 cache write 的 25% premium → 没有任何 read 来摊销 → 纯亏

### 5.2 体积经济学:R\_{n-1} 折叠后比 toolCompactions 还原后更小

- 不存 toolCompactions:R\_{n-1} 下轮直接 Cr 折叠 → ~5K RoundSummary
- 存 toolCompactions:R\_{n-1} 下轮以"raw + tool 已压"出现 → 50K+
- **不存的情况实际 prefix 更小** —— Cr 折叠是更激进的压缩

代价:**agent 失去 R\_{n-1} 内部细节**。但 C3
reminder 机制承担这层(注入 "R\_{n-1} 已折叠,read_file 取回细节" 的 task_reminder)→ agent 主动回收。

### 5.3 复杂度收益

砍掉 `toolCompactions` 跨轮 snapshot,直接节省:

- `MessageCompaction` schema 不加 `toolCompactions` 字段
- `prepareInitialMessages.restorePrevCompactions` 函数删除
- `applyToolRestoration` 跨轮版本删除
- 沙箱 `.compact.json` 协议删除(只剩 toolMap 内存 + offload 旁路)

---

## 6. Cache 策略 —— 按 expected reads 决定 breakpoint

### 6.1 三个 breakpoint 的 ROI 矩阵

| 位置                             | 期望 reads    | 长 loop(20 step) | 短 loop(2 step) | 1-step round |
| -------------------------------- | ------------- | ---------------- | --------------- | ------------ |
| `mid-prefix`(compactedPrefixEnd) | loop 内每步   | **N≈19,大赢**    | N≈1,小亏        | **N=0,纯亏** |
| `last user`                      | ReAct 多步    | **N≈19,大赢**    | N≈1,小亏        | **N=0,纯亏** |
| `last message`                   | 下一步读 1 次 | N≈1,**边缘小亏** | N≈1,小亏        | **N=0,纯亏** |

**结论**:`mid-prefix` 是唯一稳赚的,其他都要按条件放。

### 6.2 修正后的 `applyCacheControl`

```ts
function applyCacheControl(messages, model, opts) {
  // 1. mid-prefix —— loop 内大量复用,几乎总是正 ROI
  //    条件:stepIndex >= 1(已进入 loop 第二步)
  if (stepIndex >= 1 && compactedPrefixEnd >= 0) {
    addCache(compactedPrefixEnd);
  }

  // 2. last user —— ReAct 多步 read,但短任务白写
  //    条件:本轮有工具调用(暗示多 step loop)
  if (hasToolUse) {
    addCache(lastUserIdx);
  }

  // 3. last message —— 只下一步读一次,边缘
  //    建议:默认不放;由上层 explicit 要求才放
  // ✗ 当前默认放,可能负 ROI

  // ✓ 双 breakpoint:C2/C3 触发那一步,把旧 mid-prefix 位置也放
  //    旧 cache 仍存活,至少 hit 到 oldExtraBreakpointAt
  if (compactedPrefixEndChanged && oldCompactedPrefixEnd >= 0) {
    addCache(oldCompactedPrefixEnd); // 退化为局部 hit
  }
}
```

### 6.3 跨轮 cache 完全不投入

- 不为 R\_{n-1} 跨轮稳定写 cache(write 钱大概率白花)
- `prepareInitialMessages` 出口的 cache breakpoint 只标新轮 prefix 末位 —— 等下一步的 cache
  build 自然展开,不为"上轮余热"做事

---

## 7. HITL 处理

### 7.1 round 与 loop 的解耦

一个 round 可以跨多个 `agent.stream()` loop(每个 HITL pause 一个边界)。

```
Loop 1(初次)→ HITL pause
   ↓
用户答复(applyToolOutput in-place 改 A_n)
   ↓
Loop 2(resume)→ 可能再 HITL pause / 完成
   ↓
... (loop K) ... → round 自然完成
```

`finalizeRound` 根据是否 HITL pause 分流:

```
                Loop K 末
                   │
        ┌──────────┴──────────┐
        ↓                     ↓
   自然完成              HITL pause
        │                     │
        ↓                     ↓
  写 task.metadata     写 task.metadata
   (clear inProgressRound)  (含 inProgressRound)
        │                     │
        ↓                     ↓
  enqueue                 不 enqueue
  round-precompact       (round 没完)
```

### 7.2 inProgressRound 投入分析

**保留 inProgressRound** 的理由(与跨轮不投入对比):

- HITL pause 间隔:秒级到分钟级,大概率 ≤ 5 min TTL
- HITL resume 第一步 cache hit on 上一 loop 末 → N ≥ 1
- 后续 step 在新 loop 内继续 hit → N ≫ 2
- **正 ROI**

所以 `inProgressRound.toolCompactions` 持久化(写 task.metadata DB)是值得的。

数据量:几十个 tool × ~3KB ≈ 几十 KB,DB 容易容纳。

### 7.3 K_RECENT 在 HITL 下的语义

- `splitRoundsAndTail` 把含 `input-available` tool 的 A_n 也当 complete assistant → R_n 出现在 rounds 数组末尾
- K_RECENT=1 自动保护 R_n(in-progress)
- R_n 在 HITL pause 时没有 RoundSummary(round-precompact 在 finalize 时跳过)→ 即使去 K_RECENT 也无法 Cr 它 →
  K_RECENT 在 HITL 下是冗余防御,但保留语义更清楚

### 7.4 round-precompact 时机修正

当前实现在所有 finalizeRound 都 enqueue。修正:**只在 round 自然完成时 enqueue**(`!awaitingHitl`)。HITL
pause 不生成 summary。

---

## 8. 预算阈值重设计

抛弃 `BUDGET_RATIO`(百分比是错的 axis,与 max_tool_output 解耦):

```ts
const W_OUTPUT = 8_000;
const W_SYSTEM_DEFAULT = 10_000;
const W_TOOLS_DEFAULT = 5_000;

// onToolCallFinish 预压后的工具上限
const MAX_POST_PRECOMPACT_TOOL_TOKENS = 8_000;

// 设计目标:每次触发后撑 N 步不再触发(N >= 5)
const MIN_STEPS_BETWEEN_TRIGGERS = 5;
const BUFFER = MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS;
// = 40K

// W_eff = contextWindow - W_system - W_tools - W_output
// trigger = W_eff - BUFFER    (200K window → 137K)
// stop    = trigger - BUFFER  (200K window → 97K)
```

**对比当前 `BUDGET_RATIO = 0.2`**:

- 200K window 当前 trigger ≈ 35K(W_eff × 0.2)
- 新方案 trigger ≈ 137K(W_eff - 40K)
- **真正利用窗口的 75% 而非 20%**

### 8.1 显式语义优于百分比

`BUDGET_RATIO` 改 ratio 不联动 max_tool;改新方案的 `MIN_STEPS_BETWEEN_TRIGGERS` 或 `MAX_POST_PRECOMPACT_TOOL_TOKENS`
自动联动 buffer。

---

## 9. 砍掉的部分(对比当前实现)

```
packages/backend/src/agent/compaction/
  tiers/segment.ts                      ← 删除(Cs 整层)
  tiers/round.ts                        ← 砍 countEffectiveRoundTokens 等多余 helper
  tiers/tool.ts                         ← 砍 applyToolRestoration 跨轮版本
  step-compactor.ts                     ← 重写,~减半
  orchestrator.ts                       ← 砍 restoreFromCheckpoint / applyCompressionPolicy 两阶段
  offload.ts                            ← 删 .compact.json + .stage.json 路径(只剩沙箱 offload)
  config.ts                             ← 阈值用 BUFFER 语义,删 BUDGET_RATIO

  round-precompact.ts                   ← 保留,但只生成 RoundSummary,不存 toolCompactions
  tool-precompact.ts                    ← 保留,改为写 toolMap(内存)而非 .compact.json
  step-input.ts                         ← 保留
  utils/*                               ← 保留
```

**Checkpoint schema 简化**:

```ts
// 当前
interface CompactionCheckpoint {
  lastStepTotalTokens?: number;
  compactedRounds: { summarized: number; dropped: number };
  compactedToolIds: string[]; // ← 删
  compactedStageIds: string[]; // ← 删
}

// 新方案
interface CompactionCheckpoint {
  lastStepTotalTokens?: number;
  summarizedRoundCount: number;
  inProgressRound?: {
    // ← 新增,仅 HITL pause 期间存在
    toolCompactions: Record<string, CompactedPart>;
    activatedExtraRounds: number;
  };
}
```

代码量预估:~3500 → ~1500 行。

---

## 10. 保留 + 修改的部分

| 模块                                | 处理                | 备注                                          |
| ----------------------------------- | ------------------- | --------------------------------------------- |
| `round-precompact`                  | **保留,简化**       | 只生成 RoundSummary,不再 snapshot toolMap     |
| `onToolCallFinish`(tool-precompact) | **保留,改写入路径** | 写 stepCompactor.toolMap 而非 `.compact.json` |
| `sanitizeOversizeTail`(C0)          | **保留**            | 用户超大 input 是 tail-not-round 场景必需     |
| `Phase R` 内存重建                  | **保留,简化**       | toolMap + activatedRoundCount,不再读沙箱      |
| Cr `applyRoundReplacements`         | **保留**            | 数据源不变,激活算法不变                       |
| `applyCacheControl`                 | **重写**            | 按 §6 条件性放 breakpoint                     |
| K_RECENT_ROUNDS_RAW                 | **保留**            | 但 §3.2 改为 soft priority                    |
| `extractStageGroups`                | **删除**            | Cs 整层砍                                     |
| `tryStructuredWithFallback`(Cs 用)  | **删除**            | Cs 不用了                                     |

---

## 11. 不变量

新方案下需要测试守住的关键不变量:

### I1: Loop 内 byte-identical(跨 step)

`apply(rawMessages_at_step_N)` 内 Phase R 出口的 prefix bytes ≡ step N-1 prepareStep 末态的 prefix bytes。

**测试**:连续 5 个 step,prefix 部分 byte-by-byte 比较。

### I2: Phase C 单调追加

`activatedRoundCount` 只增不减;`toolMap` 只 set 不 delete(D1 也是 set 一个 placeholder)。

**测试**:任意 apply 序列后,这两个值的单调性。

### I3: HITL resume byte-identical 重建

Loop K 末态 prefix bytes ≡ Loop K+1 第一 step Phase R 出口 prefix bytes(若 cache 未过期则 cache hit)。

**测试**:模拟 HITL pause + resume,前后 prompt bytes diff。

### I4: 跨轮 prefix 由 DB derive

`prepareInitialMessages(messages, checkpoint)` 输出仅依赖 (messages + MessageCompaction[] +
checkpoint),不依赖沙箱文件存活。

**测试**:清空沙箱目录后跑跨轮 prepareInitialMessages,与有沙箱时输出 byte 一致。

### I5: graceful degradation 不抛任何意外错

C0-C4 任何一级失败都降到下一级,只在 C5 抛 ContextLengthError。

**测试**:fault injection on each level,验证降级路径。

### I6: 不变 token 缩减计算

Cr 激活时 `tokens -= replacement.tokenReduction` 用**当前 effective tokens**(基于已套用 toolMap 后形态)计算,而非 raw
originalTokens。

**测试**:已有 Ct 状态时激活 Cr,验证 tokens 估算与实测偏差 < 10%。

---

## 12. 迁移路径(三阶段,可独立验证)

### Phase 1:砍 Cs + 升 budget(无破坏改动)

- 删除 `tiers/segment.ts` 及所有 stage 相关
- `step-compactor.ts` Phase 4 (Cs) 整段砍
- `config.ts` 改用 `BUFFER` 语义,`BUDGET_RATIO` 默认升到 0.75
- `applyCacheControl` 改条件性放 breakpoint(§6.2)

**可观测**:

- 总 LLM 成本下降(Cs 自己的摘要 LLM 消失)
- cache hit ratio 在长任务上的变化(理论应升,因为 trigger 频率下降)
- C5 throw 频率(理论应低,因为 buffer 变大)

**回滚**:git revert,无 schema 变化。

### Phase 2:简化跨轮 schema

- `MessageCompaction` 不加 `toolCompactions` 字段(本来就没加,Phase 2 是确认这条决策)
- 删 `CompactionCheckpoint.compactedToolIds` / `compactedStageIds`
- 加 `CompactionCheckpoint.inProgressRound`(可选字段,向前兼容)
- `prepareInitialMessages.restoreFromCheckpoint` 简化为只读 `summarizedRoundCount`
- `onToolCallFinish` 改写 toolMap 内存而非 `.compact.json`

**可观测**:

- HITL resume 第一步的 cache hit 率(理论应保住)
- 跨轮第一步的 cache miss(理论会增加,接受)
- 沙箱 IO 调用次数(应大降)

**回滚**:checkpoint schema 是 superset,旧字段忽略即可。

### Phase 3:状态机收敛 + 监控

- 加 C3 reminder 注入逻辑
- 加双 breakpoint 优化(§6.2 第 4 条)
- 加观测埋点:
  ```ts
  log.info("cache.loop_compaction_event", {
    taskId,
    loopId,
    stepIndex,
    level: "C2" | "C3" | "C4",
    cacheBreakpointShift: { from, to },
    expectedCacheMissTokens,
    stepsSinceLastTrigger,
  });
  ```

**可观测**:

- `stepsSinceLastTrigger` 分布 —— 验证 buffer 设计是否合理
- C3/C4 触发频率 —— 验证 Cr 候选池是否够大

---

## 13. 开放问题

### 13.1 跨轮 cache 完全放弃是否过于激进?

短间隔 round(用户连续提问,< 5 min)是否值得保 prefix cache?

- 现状:这种场景下,**不做任何额外投入也能 hit**
  —— 因为 prepareInitialMessages 输出与上轮末 prefix 相同(只是 tail 多了新 U)
- toolCompactions 跨轮 snapshot 是为了**让 R\_{n-1} 形态稳定**(即使下轮起手 budget 仍需 Cr 折叠它,折叠决策本身改变 prefix)
- 实际:多数短间隔场景下 R\_{n-1} 不被折叠 → 无 toolCompactions 也字节稳定
- 长间隔场景下 cache 已死,投入白费

结论:**砍 toolCompactions 几乎无损失**。

### 13.2 Buffer 默认值是否需要按 model 不同设置?

不同模型 context window 不同:

- Sonnet 4.6:200K
- Opus 4.7:200K
- Gemini 2.5 Pro:1M
- Haiku 4.5:200K

Buffer 是绝对值(40K)还是相对值(window × 0.2)?

**建议**:绝对值(buffer 主要受 max_tool_output 决定,不随窗口缩放)。1M 窗口的 buffer 仍是 40K 合理,因为 max_tool_output 没变。

### 13.3 C3 reminder 文本格式

需要 explicit 定义。建议:

```
<task_reminder>
[Recent context compacted] Round R_{n-1} 详细执行过程已折叠为摘要。
若需具体工具调用细节,read_file("{offloadPath}")。
</task_reminder>
```

应用 + reminder + offloadPath 协议见 `apps/marketing/src/content/docs/zh-cn/agent/compaction.md` 现有的
`<task_reminder>` 约定。

### 13.4 监控埋点的最终命名

需要与 `operations/dashboards.md` 现有 cache 监控 schema 对齐。

---

## 14. 一句话总结

**Cache write 不是免费,跨轮 cache 大概率过期 → 跨轮不投入字节稳定;跨 step cache N 大 → 内存 Phase
R 严格 byte-identical;HITL pause 短间隔 → inProgressRound 持久化。压缩按"信息损失最小化"做(主成本),cache 按"expected
reads ≥ 2"才放(条件性)。C0-C5 graceful degradation 守住边界,任何一级失败有 explicit fallback,不悄无声息丢数据**。

砍掉:Cs 整层、跨轮 toolCompactions、沙箱 `.compact.json`/`.stage.json` 协议、`compactedToolIds`/`compactedStageIds`
checkpoint。保留:round-precompact、onToolCallFinish、sanitizeOversizeTail、Phase R 内存重建、K_RECENT(soft
priority)。新加:`inProgressRound` HITL 持久化、C3 reminder 机制、双 breakpoint cache 优化。

代码量:~3500 → ~1500 行。状态机指数路径退化为线性。

---

## 附录 A:状态流转一图速查

```
─────────────────────────────────────────────────────────────
Loop K(R_n 进行中)
─────────────────────────────────────────────────────────────
  prepareInitialMessages:
    从 DB 读 messages + 每轮 RoundSummary
    setup 决策(R_old 转 summary)→ summarizedRoundCount=S
    initialModelMessages 喂 SDK

  createStepCompactor:
    toolMap = inProgressRound?.toolCompactions ?? ∅
    activatedRoundCount = S + (inProgressRound?.activatedExtraRounds ?? 0)

  for each prepareStep:
    Phase R:套用 toolMap + activatedRoundCount → byte-identical 重建
    Phase B:tokens = lastStepTotalTokens + tail
    Phase C(若 > trigger):
      C2 → activatedRoundCount++
      C3 → 同上(吃 R_{n-1} 位)+ 注入 reminder
      C4 → toolMap.set(droppedToolCallId, placeholder)
      C5 → throw

  onToolCallFinish(背景):
    超大 tool → C1 压 → toolMap.set + 沙箱 offload

  onStepFinish:
    context.lastStepTotalTokens = step.usage.totalTokens

─────────────────────────────────────────────────────────────
Loop K 末:finalizeRound
─────────────────────────────────────────────────────────────
  if (awaitingHitl):
    task.metadata = {
      lastStepTotalTokens,
      summarizedRoundCount: S + activatedRoundCount-S 中 setup 决策的部分,
      inProgressRound: {
        toolCompactions: Object.fromEntries(toolMap),
        activatedExtraRounds: activatedRoundCount - S,
      }
    }
    // 不 enqueue round-precompact
  else:
    task.metadata = {
      lastStepTotalTokens,
      summarizedRoundCount: ...,
      inProgressRound: null,  // 清空
    }
    enqueue("round-precompact", { round: R_n })
      → 后台生成 RoundSummary
      → 写 R_n.assistant.MessageCompaction.roundSummary

─────────────────────────────────────────────────────────────
Loop K+1(新 loop)
─────────────────────────────────────────────────────────────
  if (HITL resume):
    跨 loop 间隔短(< 5 min 大概率)
    Phase R 第一步重建出 Loop K 末态 prefix bytes → cache hit
  else(新 round 起手):
    跨 round 间隔长(> 5 min 大概率)
    cache 已死,接受 miss
    prepareInitialMessages 重新决策 R_n raw or summary
```

## 附录 B:决策矩阵

| 场景                       | rounds[]                             | K_RECENT 保护 | Cr 候选                            | Cache 命中                                  |
| -------------------------- | ------------------------------------ | ------------- | ---------------------------------- | ------------------------------------------- |
| **R_1 首轮起手**           | `[]`                                 | 无            | 空                                 | 无前轮 cache                                |
| **R_1 HITL resume**        | `[{U_1, A_1_partial}]`               | R_1           | 空(R_1 无 summary)                 | inProgressRound 内存 → byte-identical → hit |
| **R_n 首步(n≥2,新 round)** | `[R_1..R_{n-1}]`, tail=[U_n]         | R\_{n-1}      | R*1..R*{n-2}                       | 跨轮大概率 miss                             |
| **R_n HITL resume(n≥2)**   | `[R_1..R_{n-1}, {U_n, A_n_partial}]` | R_n           | R*1..R*{n-2}(R\_{n-1} 也 K_RECENT) | inProgressRound + 本 loop 内 hit            |
| **R_n 长 loop 触发 C2**    | 同上                                 | 同上          | R*1..R*{n-2}                       | 触发那步 mid-prefix miss,之后 hit           |
| **R_n 长 loop 触发 C3**    | 同上                                 | R_n only      | R*1..R*{n-1}                       | 同上 + 注入 reminder                        |
| **R_n 内部超长(C4)**       | 同上                                 | R_n           | 全压完                             | toolMap drop placeholder,后续 step hit      |
| **C5 兜底**                | 任意                                 | 任意          | 任意                               | throw,上层处理                              |
