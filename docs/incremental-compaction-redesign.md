# 增量压缩引擎改造 —— 设计（沉淀）

> AI SDK 6→7 把 `prepareStep` 的 `messages`
> override 从「每步丢弃」改成「carry-forward（成为后续步骤的基线）」。这个静默的语义变化让当前压缩引擎「每步把已压缩的
> `ModelMessage` 再转回 `PartMessage`、靠文本把 summary 重识别」变得**既冗余又脆弱**——偶发的
> `summary_coverage_miss`（折叠前缀回涌、上下文膨胀）正长在这次重识别里。真正的解药是把**工作表示的持有权**从「SDK 携带的 ModelMessage」收回「引擎自持的 PartMessage」：preflight 唯一一次重建，step 只吃
> `responseMessages` 增量。本文是该改造的单一事实源，含已落地的护栏与两个小改，以及**为何暂缓大改**。
>
> 关联：`packages/compaction/**`（引擎）、`packages/core/src/agent/agent-loop.ts`（`prepareStep`/`onStepEnd` 接线）、
> `packages/ai/src/model.ts`（`wrapReminderInjection`）。

---

## 0. 一句话结论

现在是「**ModelMessage 权威、PartMessage 每步重建**」；目标是「**PartMessage 权威、ModelMessage 只做出口**」。这正是 v7
carry-forward（前缀守恒）该带来的转变——利用 SDK 稳定的 append-only 前缀，把工作表示留在引擎里，step 只处理增量，summary 作为结构化 part 常驻、**永不靠文本重识别**
→ 偶发 coverage-miss 从根上消失。

跨 turn 的持久契约（durable store 恒 raw + snapshot 按内容/id 地址）**完全不变**——它是护栏，不是改动对象。

---

## 1. 背景：v7 的 `prepareStep.messages` 语义变化

|                                 | AI SDK 6             | AI SDK 7（本项目 `ai@^7.0.8`）                          |
| ------------------------------- | -------------------- | ------------------------------------------------------- |
| `prepareStep` 返回的 `messages` | 仅本步生效，下步丢弃 | **carry-forward**：成为后续所有步骤的基线               |
| 想要 per-step-only              | 默认即是             | 需显式 `[...initialMessages, ...responseMessages]` 重建 |

官方迁移指南原文：_"message overrides returned by prepareStep now carry forward as the base for all subsequent steps."_

三个 message 来源（`prepareStep` 回调参数）：

- `initialMessages` —— 传入 `agent.stream` 的起手消息（= 本项目的 **preflight M0**，见 `agent-loop.ts:418/484`），恒定；
- `responseMessages` —— 本 turn 内**模型+工具的产出**（assistant 回合 + tool 结果），跨步累积，**不含 M0**；
- `messages`（`stepMessages`）—— 「当前循环基线」= 上一步返回的 override ++ 新 responseMessages。

---

## 2. 现状：每步 `ModelMessage → PartMessage → 重识别`

`prepareStep → stepCompactor.apply(stepMessages) → compactStep`（`compact.ts:145`）：

```
stepMessages : ModelMessage[]        ← SDK 携带的、v7 carry-forward 的（压缩前缀 + 裸增量）
  → toPartMessages                   ModelMessage → PartMessage（转【进】，每步全量重派生）
  → replay / gate / reduce / summary  全部压缩逻辑在 PartMessage 上
  → toModelMessages                  PartMessage → ModelMessage（转【出】）
  → return { messages }              → SDK（carry-forward 到下一步）
```

关键事实：**引擎不跨步保留 `PartMessage[]`**。每步的 parts 都从 SDK 携带的 ModelMessage
**现场重建、算完即弃**。跨步持久的只有两样：SDK 侧的 ModelMessage + 引擎侧的 snapshot store（按 address）+
compaction-state（token 锚）。

因为每步重建，才有两个代价：

1. **冗余**：v7 下那段前缀本已压缩，却每步再拆成 part 重跑 replay；
2. **脆弱**：summary 折叠后是一段**物化文本**，要认出「它是我之前那个 summary」只能靠 `isSummaryAlreadyApplied`
   的**文本比对**（`reducers.ts:99`）。`applySummary`（`reducers.ts:86`）三分支里，分支 ③ 就是 coverage-miss：
   `content-hash 非单射 / 源变动（HITL 改历史）/ HITL 裁剪` 任一发生 → 折叠前缀回涌 + warn。

---

## 3. 根因：工作表示的持有权错位

- **v6**：override 每步丢弃 → SDK 每步喂回**裸历史** → 压缩**必须**每步从裸重建 + 幂等 replay。当年这是必需品。
- **v7**：压缩输出 carry-forward → step 拿到的是**压缩前缀 + 裸增量** → 「每步从零重建 + 靠文本再识别」变成冗余+脆。

当前代码**知道** step 跑在已折叠的 M0 上（`compact.ts`
文件头注释写了），用「幂等再识别」打补丁——但再识别本身就是不稳的那一环。

这与已完成的 **reminder 改造是同一类问题的两面**：carry-forward 让「`prepareStep`
的返回被每步重新消费」。reminder 能**搬出去**（`transformParams`
middleware，即弃装饰）；压缩**搬不出去**（它必须塑形 messages），对应解法是「**持有权威状态 + 只吃 delta**」。

---

## 4. 两个身份系统 + 不可动的铁律

**铁律**：durable store（`task_message`）**恒为 RAW**；压缩产物**从不**落 `task_message`（`engine.ts`
"铁律1"）。跨 turn 靠 **preflight 从 raw 重建 → 按 address 查 snapshot 重放**。

于是 **in-turn（v7 carry-forward）** 与 **cross-turn（持久化）** 是两套**完全不同**的身份系统：

|            | 工作身份（in-turn）                   | 持久身份（cross-turn）                                        |
| ---------- | ------------------------------------- | ------------------------------------------------------------- |
| 载体       | SDK carry-forward 的压缩 ModelMessage | `task_message`(raw) + snapshot store                          |
| 稳定性来源 | **v7 前缀守恒（位置）**               | 从 raw 可重导出的地址（toolCallId / content-hash / coverage） |
| 生命周期   | turn 末丢弃                           | 长期持久                                                      |

**推论**：任何 in-turn 优化（位置增量）**只能当工作身份**；落 snapshot 时**必须投影回内容/id 地址**——位置对 next-turn 的 raw 重建毫无意义。**in-turn 怎么优化都行，persist 边界的地址契约不许动。**

关于「ModelMessage 能否唯一处理」：单条按内容**永远不能**（文本无内生 id，这是 PartMessage 当初的理由，v7 不改变）；但 v7 给了**前缀级**的稳定身份，足以让增量方案**绕过**单条非单射——不再按内容重寻址前缀，非单射就不触发。

---

## 5. 不变量（可测）+ 已落地护栏（Phase 0 ✅）

把第 4 节的铁律变成一条断言：

```
对每一条 step 期间写入的 snapshot:
  addressFrom( in-step 的 ModelMessage )  ===  addressFrom( next-turn preflight 从 raw 重建出的同一条 )
```

**已落地**：`packages/compaction/src/__tests__/cross-turn-address-invariant.test.ts`（5 case，全绿），从四个角度锁住：

1. 地址往返守恒（tool+content，`Model→parts→Model→parts` 后逐字相等）；
2. tool 锚跨 turn 命中（零 miss）；
3. content 锚跨 turn 命中（**脆点**：raw 重新 `hashText` 出同一 key，零 miss）；
4. carry-forward 重入幂等（锁 `isSummaryAlreadyApplied`）+ 空白抖动内容仍幂等。

这张网**先于**大改落地，是 Phase 2 的安全网：一旦 step 地址与 preflight 地址漂、或 summary 重入不再幂等，它会红。

---

## 6. 目标态：增量压缩

```
preflight（每轮一次）：raw UI → ModelMessage → PartMessage → replay（裸历史，折叠老 turn）→ P0
                      └─ 引擎【留住】P0 作权威状态，返回 toModelMessages(P0)=M0 给 SDK

step N（每步）：
  delta = responseMessages.slice(cursor)                  ← 只取新增
  deltaParts = flatten(delta, startStepIdx = nextStepIdx) ← 接续全局 stepIdx（见风险 R2）
  authoritative = [...authoritative, ...deltaParts]
  applyStoredReductions(deltaParts, store)                ← 只对新增套 per-tool 预压（summary 已在 parts 里）
  gate? → reduceToBudget(authoritative)                   ← 超预算才折；新 summary 折进 authoritative 并【留住】
  return toModelMessages(authoritative)                   ← 唯一一次转出
```

**核心差异**：summary 作为结构化 part 常驻 `authoritative`，**永不靠 `isSummaryAlreadyApplied` 文本认回来**
→ 偶发 coverage-miss 根除。ModelMessage 退化为**纯出口**；引擎**只读 `responseMessages` 取 delta、不读 `stepMessages`
取前缀** → SDK 携带的前缀变「死水」（与 reminder 同理），无双真相分歧。

---

## 7. 触点表

| 文件              | 改动                                                                                                                                                                                               |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `engine.ts`       | `StepCompactor`/引擎新增状态：`authoritativeParts` / `cursor`（已吃 responseMessages 数）/ `nextStepIdx`。`buildTurnInput` 保留 P0。                                                               |
| `compact.ts`      | `runPreflight` 除返回 ModelMessages 外**回吐 parts** 供引擎留存；新增 delta-ingest 路径（append + replay-delta + reduce）；`compact`/`reduceToBudget` 主体基本不动（仍作用于全量 authoritative）。 |
| `part-message.ts` | `flattenToPartMessages` 加 `startStepIdx` 入参，供 delta 接续**全局 stepIdx**。                                                                                                                    |
| `agent-loop.ts`   | `createPrepareStep` 解构 `responseMessages`；`stepCompactor.apply` 从 `(messages, stepIndex, onStart)` 改为 delta-aware。`markPrefixCacheBoundary` 仍作用于返回值。                                |
| `reducers.ts`     | 拆 `replay`：`applyStoredReductions`（tool/part，幂等，step 用）vs `applySummary`（折叠，**仅 preflight 用**）；删 step 路径对 `isSummaryAlreadyApplied` 的依赖。                                  |

**persist 边界零改动**：`reduceToBudget` 仍按
`addressKey`（content/tool/coverage）写 snapshot；preflight 下轮仍从 raw 重建查表。

**token 账零改动**：`compaction-state` 锚在**真实 usage**（`observeUsage`，onStepEnd），与 parts 表示无关。

---

## 8. 风险清单

| #   | 风险                                                                                        | 缓解                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1  | **前缀被 SDK 插改**（HITL 追问 / tool approval / abort 补写），cursor 的 append-only 假设破 | 检测失配（responseMessages 长度回退、或出现非预期 user 消息）→ 该步**回退到旧的全量重建**（保留旧路径作 fallback），重置 authoritative+cursor。correctness 永不牺牲 |
| R2  | delta 的 `stepIdx` 未接续 → raw-window 保护错乱                                             | 引擎持 `nextStepIdx`，flatten delta 时 offset；用第 5 节不变量测试锁                                                                                                |
| R3  | 留存 P0 的地址 ≠ 新 preflight 会算出的地址                                                  | 二者是同一函数，理应相等；由跨 turn 不变量测试守                                                                                                                    |
| R4  | 引擎 authoritative 与 SDK carried ModelMessage 两份真相                                     | 引擎**只读 responseMessages 取 delta、不读 stepMessages 取前缀** → SDK 前缀成死水，无分歧                                                                           |
| R5  | per-tool 预压钩子（onToolExecutionEnd）写的 reduction 要套到 delta                          | `applyStoredReductions(deltaParts, store)` 顺序放在 append 后、reduce 前                                                                                            |

---

## 9. 分阶段 + 为何暂缓 Phase 2

- **Phase 0 · 护栏** ✅ 已落地（第 5 节测试）。**在重构前锁住当前行为。**
- **Phase 1（原「留状态、step 仍全量重建」）已放弃**：那是**死状态**——加不被消费的字段违反 CLAUDE.md "no speculative
  machinery"。改为落地了一个**非投机的小修**（第 10 节 B）。
- **Phase 2 · 切增量 + Phase 3 · 拆脆点**：**暂缓，作为独立立项。**

**为何暂缓**：Phase 2 改的是 **load-bearing 的压缩核心循环**，其正确性依赖**真实 stream +
HITL 路径**的集成验证——在纯单测环境里给不出可信保证。R1（HITL/approval 插改前缀）尤其只有集成测试能覆盖。贸然落地不负责任。启动条件：具备**集成测试**（真实多步 stream +
HITL 追问 + tool approval）再上；本次护栏是它的安全网。

---

## 10. 已落地的改动（均已绿 + tsc 干净）

**C. `compactStep` gate 前置（v7 效率优化 —— 比 Phase 2 轻、无状态）**

- `compact.ts`：把 `shouldCompact`（anchor-based，无需 parts）**提到 `toPartMessages`/`replay`
  之前**。**未到阈值 → 原样返回 `messages`（零转换、零 replay）**；只有**到阈值**才转换 +
  replay（套用已存削减，对已压前缀幂等、对 delta 预压实做）
  - `reduceToBudget`。`compact()` 内部不动（仍自含 gate，standalone 测试照旧）。
- **动机**：v6 每步喂回裸历史才需每步 replay；v7 carry-forward 下前缀已是压缩态，每步重转换+replay 是冗余。gate 前置后
  **常态步零转换**。
- **永不超阈值（产品硬约束）by construction**：pass-through 只在 `predicted < trigger`
  时发生；`trigger = 0.65·wEff`，其上到硬窗口还有 ~35%·wEff + `OUTPUT_RESERVED(8000)`
  空档，远大于单步估算误差 → 无需额外 margin（0.65 比例本身即 margin）。
- **一个诚实的取舍**：未到阈值发的是 **raw**（不套 delta 预压），故对**工具重、大输出**的 workload，per-call
  token 可能比"每步 replay 发 reduced"略高——**省的是每步转换 CPU，换的是偶尔多发 token**。是否净赚需在长 task 上实测；不影响正确性。
- 测试：`compact.test.ts` 加两条(`compactStep — gate-first`)——未到阈值
  `out.messages === input`（同引用、raw 未被换）、到阈值走完整 compact 路径。
- **与 Phase 2 关系**：这一刀捕获了"常态步免转换"的主要收益，且**无需持有状态、无 HITL 对账**。Phase
  2（持权威 parts、gate-fire 时也只碰 delta）只在"长 task 上 gate-fire 时整份重转换仍疼"时才有额外价值——可继续暂缓。

**A. Reminder 移出 `prepareStep` → `transformParams` middleware**

**A. Reminder 移出 `prepareStep` → `transformParams` middleware**

- `packages/ai/src/model.ts`：新增 `wrapReminderInjection(model, { read, onInjected })` + `ReminderInjection`
  类型。每次 provider 调用前把 reminder 作为**尾部 user 消息**注入；非空注入后 `onInjected()`（core 侧清 `once:`）。
- `agent-loop.ts`：`createPrepareStep` 不再 push/clear reminder（只留 `carry.reminderFired` 遥测）；`ToolLoopAgent`
  的 model 用 `wrapReminderInjection` 包裹。
- **动机**：v7 下 `prepareStep` push 的 reminder 会 carry-forward **累积**；`transformParams` per-call 无状态，即弃 by
  construction —— 抗遗忘不减（仍贴末尾）、污染归零、缓存更稳。顺带让 compactStep 的输入不再混入 reminder。
- **`once:` 清除时序**（易错，已定）：必须在 `transformParams` **注入后紧接着**清——`plan.tool` 在**步内**才 set
  `once:plan`，放 `prepareStep`（早于注入）或 `onStepEnd`（早于下步注入）都会让它**从未被注入**。

**B. `isSummaryAlreadyApplied` 对齐规范化**

- `reducers.ts`：文本比对两侧过
  `canonicalizeText`——消除唯一漏网的「往返空白未规范化」比较点（该处恰跑在UI↔Model 往返之后，正是 `canonicalizeText`
  设计要吸收的场景）。
- **诚实标注**：这是**潜在**加固——未能用简单 fixture 复现它当前 load-bearing（空白用例修复前也通过）。它消除文档已知的潜在脆弱，非「修了可复现的 bug」。观测中的活 bug 更可能来自
  `content-hash 非单射/源变动/HITL 裁剪`，那才是 Phase 2 的结构性解药覆盖的范围。

---

## 11. 缓存断点(cache breakpoints)—— turn-agnostic 重构（已落地）

Anthropic 最多 4 个 cache 断点。原则:断点只落在**固定稳定点**(移动前沿 ④ 交给 20-block
loopback);中途锚是 loopback 断链(压缩重写 / 单步 >20 block)时的 backstop。重构后的 4 点全部 turn-agnostic:

| 点                     | 是什么                                              | 稳定到何时               |
| ---------------------- | --------------------------------------------------- | ------------------------ |
| ① system               | tools + prompt(`createCachedInstructions`)          | 永久                     |
| ② fold boundary        | Task Context 摘要块(`aibuddy.summaryBoundary` 标记) | 下一次 **fold**          |
| ③ tool-reduce boundary | 最新被削 tool 的消息(`aibuddy.toolBoundary` 标记)   | 下一次**工具压缩**延伸它 |
| ④ tail                 | 最后一块                                            | 移动前沿(loopback)       |

嵌套兜底 ②⊂③⊂④。缓存物理:一次 **fold**
改 ②→其后全失效(只 ① 存活);一次**工具压缩**只延伸 ③、不改其前字节→缓存命中到上一个 ③(而非回落 ②)。故 ③ 省的是"重缓存
[②..上一个 boundary] 的老 raw text/reasoning"。

**两处关键修复/新增**:

- **② 死锚修复(回归)**:`markSummaryBoundary` 的接线在 single-engine 合并(git
  5dae7db9)被删,生产里 ② 从不被放。`compact.ts` 新增 `markSummaryBoundary`,在 `runPreflight`(M0)+ `compactStep`
  到阈值分支补回标记。
- **③ tool-boundary 新增**:`@aibuddy/ai` 加 `markToolBoundary` + `computeInnerAnchors`
  用它(**替换**过期的 "turn 边界"③);`compact.ts` 加
  `markToolBoundary(messages, store)`——倒序找最新"已削 tool"(store 有 part-
  snapshot、真实 reducer 保留 tool 形态/toolCallId)的消息标记之。只在 fresh(到阈值)messages 打,pass-through 靠 carry-forward 带回。
- **注释去 turn 化 + reminder 更新**:`computeInnerAnchors`/`markPrefixCacheBoundary`
  的"轮"叙事改为"压缩产物, 稳定到下次同类压缩";reminder 的"调用约定"改为"reminder 由 transformParams 在 provider 边界注入,本函数恒见无reminder
  messages"。

**诚实的价值**:③ 收益中等且 workload 依赖(仅 gate-fire 且 [②..boundary] 有大段老 text 时兑现);上线后用
`cache.breakpoints_placed` 遥测看真实命中率。测试:`cache-breakpoints.test.ts`(② 标记 + ③ 标记 + block 级 + 退化)、
`compact.test.ts`(② 标记回归 + ③ 标记)。

## 附：相关文件

- 引擎：`packages/compaction/src/{engine,compact,reducers,part-message,compaction-state}.ts`
- 接线：`packages/core/src/agent/agent-loop.ts`（`createPrepareStep` / `createOnStepEnd` / `ToolLoopAgent`）
- 护栏：`packages/compaction/src/__tests__/cross-turn-address-invariant.test.ts`
- Reminder middleware：`packages/ai/src/model.ts`（`wrapReminderInjection`）
