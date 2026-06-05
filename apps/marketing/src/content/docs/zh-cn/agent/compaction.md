---
title: 上下文压缩
description:
  压缩和 prompt cache 是同一根坐标轴上的两个独立杠杆 —— 目标是把两者成本之和最小化。压缩动作沿(对象, 阶段,
  动作)三轴展开,LLM 仅出现在 precompute 后台路径上,hot path 全是 O(1) 替换。压缩位置以 meta-role
  消息(compact_boundary)形式内联在消息流里持久化 —— 跨轮次推导是一次反向扫描到最近的 boundary。
lang: zh-cn
order: 9
---

## 设计原则:Eager Compute,Lazy Apply

> **每次进 prompt 的信息必须能影响下一步决策。**

压缩 = 信息损失。"近期信息更宝贵,除非必要不压缩" 是设计骨架:

- **Tool 压缩**:onToolCallFinish 在工具回返时**预压**(便宜模型 LLM 调用 hidden 在 tool execute 间隙) → 写入
  `pendingByCallId`,**raw 仍在 messages、不入 prefix**。Phase 1.5 promote 在 currentTokens > stop 时按 insertion
  order(oldest first)增量提升到 `appliedByCallId`(此时才 offload raw), `currentTokens <= stop` 立即停 —— 保留最近 raw。
- **Turn 压缩**:turn 末 onFinish 生成 `RunSummary`(structured results/fileChanges/facts/keyDecisions), 写 DB
  `task_message.compaction`。**不再落 raw 到沙箱** —— turn 压缩是降噪机制(让 LLM 注意力质量
  > 信息完整度),summary 是 LLM 唯一可见面,raw 数据的家在 DB `task_message` 表(操作员调试路径, 不是 agent 路径)。
- **Tool raw 存储抽象**:`ToolDataStore { write, read }` 接口(默认 sandbox 实现,可换 DB / R2 / 内存)。write 在 promote /
  Phase 3 lazy compact / Phase 5 drop 三处调用。

历史的 `Compaction.offloadPath` 字段和 `offloadToSandbox`(`conversation_history/{taskId}.md`)已删除 ——
6 类 LLM 回顾场景(被动扫读 / 主动事实引用 / 约定延续 / 跨 turn 连续性 / 错误回溯 / 防止重复)都靠 summary 结构化字段覆盖,LLM 不需要 read_file 回溯 50K
raw turn(拉回反而破预算)。

## 为什么需要压缩

一次 20 步的 agent 运行，包含文件读取、grep、代码执行，轻易就能到 100K+
tokens。任其增长会撑爆模型的上下文窗口；激进压缩又会打断 LLM 的 prompt cache，让 token 成本不降反升。

压缩和 prompt cache 是同一根坐标轴上的两个独立杠杆。目标函数是两者成本之和的最小化 —— 不是任一项的极值。

- 压缩缩小 prompt 体积，始终生效，受信息损失约束。
- Cache 以 read 价格复用已发送的前缀，条件生效，受 5 分钟 TTL 和 1.25× 的 input 写入溢价约束。

Anthropic Sonnet 4.6 定价（2026）：input $3.00/M，cache_write $3.75/M，cache_read $0.30/M。盈亏平衡
`3N = 3.75 + 0.3(N-1)` 解得 N ≈ 1.28 —— 一个前缀必须被 read ≥ 2 次才能净收益为正。

所有压缩逻辑都在 `@zapvol/backend/src/agent/compaction/`：16 个 ts 文件，约 3300 行代码。

---

## 整体执行模型

最常见的疑问：R\_{n+1} 起手是不是先"恢复"上一轮的压缩态，再判断要不要新压？**不是**。是"重建 prefix"一步 —— 每轮起手从持久化产物组装当前应有的 prefix 形态，只在估算超 trigger 时才追加新压缩。

![多轮压缩生命周期 — 三种持久化产物的跨轮流转](/docs/images/agent-compaction-multi-round_zh.svg)

### 角色分工 —— 谁产出，谁消费

压缩系统是个典型的 **producer / consumer 协作**：多个角色各自在不同时机产出持久化产物（toolMap / boundary /
compactionMap / metadata），供后续 round 起手时消费。下表把每个角色的"读什么 + 写什么"摊开 —— 数据流方向自然涌现。

| 角色                         | 类型                    | 触发时机             | 读（消费）                                                                                                                        | 写（产出）                                                                                                                                      |
| ---------------------------- | ----------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `onToolCallFinish`           | **producer**            | 每个 tool 完成       | `toolMap`（自查避免重压）                                                                                                         | 内存 `toolMap`（dedupe SUPERSEDED 占位 + 单 tool LLM 预压）+ 沙箱 `{toolCallId}.json` 原始备份                                                  |
| `stepRunner.apply`           | **producer + consumer** | 每个 LLM 调用前      | 内存 `toolMap`（replay 历史 tool 压缩/drop） + `replacements` 池（buildLoopInput 产）+ messages 估算 token                        | 内存 `toolMap`（Phase 3 Compact + Phase 5 Drop） + `activatedExtraRounds` 计数（Phase 4 Round replace）                                         |
| `buildLoopInput`             | **纯 consumer**         | 每轮起手一次         | DB `messages`（含 boundary）+ DB `compactionMap` + `checkpoint`（`lastStepTotalTokens` + `inProgressRound` + `lastRoundToolMap`） | （不写任何持久化）—— 只产 `modelMessages` + `replacements` 池 + `setupDecisions` 给收尾用                                                       |
| `finalizeRound` / `onFinish` | **producer**            | 每轮 stream drain 后 | `captureCheckpoint()` 快照（含 stepRunner 内存状态）                                                                              | DB `task.metadata.{lastStepTotalTokens, inProgressRound, lastRoundToolMap}` + DB `compact_boundary` meta msg + enqueue `compaction.summary` job |
| `summarizeRound`             | **producer**（后台）    | 每轮收尾后 5-30s     | round 内 messages + 沙箱 tool data                                                                                                | DB `assistant_message.compression`（`MessageCompaction`） + 沙箱 `{taskId}.md` 完整 round dump                                                  |

**关键观察**：

- **`buildLoopInput` 是纯消费者** —— 它**不写任何持久化产物**，只读 DB +
  checkpoint，决策每个已结束 round 的 prefix 形态（round summary / tool compact / raw /
  dropped）。这就是"重建 prefix"的本质：组装持久化产物，不写新状态
- **`stepRunner.apply` 是 producer + consumer 双重角色** —— replay 历史决策（消费 toolMap /
  replacements）+ 必要时新增 tool 压缩 / round replace /
  drop（产出到内存 toolMap）。**所有 step-time 决策都写在内存**，由 `finalizeRound` 在收尾时序列化到 DB
- **`onToolCallFinish` 跑在 hot path**，但只写内存 toolMap，**不直接写 DB** —— 这是 round 内压缩"零关键路径 DB IO"的关键
- **`summarizeRound` 是异步 producer**，5-30s 后才在 DB 出现产物。R\_{n+1} 起手时它可能 ready，可能没 ready —— Path
  A 处理这个 race

### 三层时间尺度

按触发频率排序，频率越高的层做越轻的工作：

| 尺度                      | 入口               | 频率                  | 决策范围                                                    |
| ------------------------- | ------------------ | --------------------- | ----------------------------------------------------------- |
| **跨 tool**（call-level） | `onToolCallFinish` | 每 tool 完成，M 次    | dedupe 资源去重 + 单 tool LLM 预压                          |
| **跨 step**（loop-level） | `stepRunner.apply` | 每个 LLM 调用前，N 次 | replay 历史 + 必要时 compact / round replace / drop / throw |
| **跨轮**（round-level）   | `buildLoopInput`   | R\_{n+1} 起手一次     | 每个已结束 round 的 prefix 形态（整轮决策）                 |

**额外两层**（不在 hot path，但产出关键持久化产物）：

| 层               | 入口                                       | 触发                                    |
| ---------------- | ------------------------------------------ | --------------------------------------- |
| **轮收尾持久化** | `finalizeRound`（由 stream `onFinish` 调） | 每轮 stream drain 后，序列化内存态到 DB |
| **后台异步生成** | `summarizeRound`（jobQueue enqueue）       | 每轮收尾后 5-30s LLM 调用               |

下面的 三维网格（下一节）回答"在某一个 step 内具体怎么降级"；本节回答"多轮之间数据怎么流转"。两者是补充关系。

### 四类数据状态（按生命周期）

不同状态用不同生命周期管理 —— 让 round 内 vs 跨轮的责任清晰分离：

| 数据                 | 位置                               | 生命周期               | 写入方                                             | 读取方                                  |
| -------------------- | ---------------------------------- | ---------------------- | -------------------------------------------------- | --------------------------------------- |
| `messages`           | DB `task_message`                  | **追加，raw 永不重写** | `upsertAssistantMessage` / `appendCompactBoundary` | `buildLoopInput.splitRoundsAndTail`     |
| `compactionMap`      | DB `assistant_message.compression` | **追加，异步填充**     | 后台 `summarizeRound`（5-30s）                     | `buildLoopInput.applyCompressionPolicy` |
| `task.metadata`      | DB `task` 行                       | **每轮覆盖**           | `finalizeRound`                                    | `loadCompactionCheckpoint`              |
| `stepRunner.toolMap` | 内存（闭包）                       | **round 内生灭**       | `onToolCallFinish` / `compactTools` / `dropTools`  | `stepRunner.apply` Phase R replay       |

**关键洞察**：

- 跨轮**不靠任何内存对象**。R_n 末的内存 toolMap 在 round 结束时 GC，**没有可"恢复"的内存对象**
- 跨轮一切信息都通过 DB 持久化产物传递：`messages` + boundary、`compactionMap`、`task.metadata` 三层
- `task.metadata.lastRoundToolMap`（Path A）是第三层的扩展 —— 把上一轮的 toolMap 序列化到 metadata，作为 RoundSummary
  race 的兜底

### 重建 vs 恢复 —— 两种跨"边界"语义

跨边界续接有两种语义，区分核心是 **round summary 是否可能接管 tool compact**：

| 场景                                   | 持久化 vs 内存态                                                                                                                                              | 语义                                                   | 用语   |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------ |
| **HITL pause / resume**（同 round 内） | **完全对齐** —— pause 前 toolMap 全部序列化到 `inProgressRound.toolCompactions`，resume 后 byte-identical 重建，prefix 字节流跟 pause 前一致 → cache 命中     | **完全恢复**（restore）                                | "恢复" |
| **跨轮 R*n → R*{n+1}**                 | **大部分对齐 + 一种可能的替换** —— R*n 末 toolMap 写到 `lastRoundToolMap`；R*{n+1} 起手时 round summary 可能 ready 接管整轮，可能不 ready 继续用 tool compact | **重建 + 可能继承**（rebuild with possible carryover） | "重建" |

**核心差异**：

- **HITL 时**：R_n 还没结束，`summarizeRound(R_n)` 还没被 enqueue → round summary 不可能 ready
  → 持久化什么样，resume 就是什么样 → **完全恢复**
- **跨轮时**：R*n 已结束，`summarizeRound(R_n)`
  后台跑了 5-30s，R*{n+1} 起手时可能 ready 也可能没 → 如果 ready，R_n 走 round summary（整轮替换）；如果没，走 tool
  compact（继承上轮 toolMap） → **重建，带 round summary 接管 tool compact 的可能性**

**持久化字段共享数据格式**：

| 字段                                             | 写入时机                      | 内容                         |
| ------------------------------------------------ | ----------------------------- | ---------------------------- |
| `task.metadata.inProgressRound.toolCompactions`  | HITL pause 时                 | 当前 round 的 toolMap 序列化 |
| `task.metadata.lastRoundToolMap.toolCompactions` | round 自然完成 + toolMap 非空 | 上一轮的 toolMap 序列化      |

两个字段的 `toolCompactions` 数据格式**完全相同**（都是 `Record<toolCallId, ToolUIPart>`），只是字段名 + 语义不同：

- `inProgressRound` 多一个 `activatedExtraRounds`（已激活的 round replacement 数），无 `assistantId`（因为同 round）
- `lastRoundToolMap` 多一个 `assistantId`（指向上一轮 A_n），无 `activatedExtraRounds`（跨轮起手 replacements 池是新的）

`createStepRunner` seed 优先级处理两种 case：`inProgressRound`（HITL，最高） > `lastRoundToolMap`（跨轮 round
summary 未 ready） > `undefined`。

### 跨轮统一心智 —— 重建

每个 R\_{n+1} 起手 `buildLoopInput` 做的不是"恢复上一轮压缩态状态机"，而是 5 步：

```
Step 1 · 加载 DB 三份产物
   messages         ← DB（含所有 boundary 标记）
   compactionMap    ← DB（每个 assistant 的 RoundSummary，可能缺）
   checkpoint = {
     lastStepTotalTokens,    // 上一步实测 token（含 system + tools）
     inProgressRound?,        // HITL pause 才有
     lastRoundToolMap?,       // 上一轮 tool compact toolMap（若 round summary 未 ready）
   }
   ↓
Step 2 · 推算"哪一份数据 active"
   findLastBoundary(messages)  →  哪些 round 已是 summary / dropped
   effectiveLastRoundToolMap =
      round summary(R_n) 已 ready → undefined（丢弃）
      round summary(R_n) 未 ready → lastRoundToolMap
   ↓
Step 3 · 第一次 buildResult（基于初始 status + 套用 toolMap）
   对每个 round，按数据源决定 prefix 形态（见下表）
   ↓
Step 4 · 估算 inputTokens（双轨取大）
   inputTokens = max(
     estimateTokens(modelMessages),                  // 当前 prefix 形态
     lastStepTotalTokens + estimateTokens(tail)      // 兜底 system + tools
   )
   ↓
Step 5 · 还超 trigger？才追加"新压缩"
   if inputTokens > trigger:
     applyCompressionPolicy → 把更多 raw round 转 summary / dropped（从旧到新）
     重新 buildResult
```

"重建"（Step 1-3）是免费的纯内存操作。"新压缩"（Step
5）只在超 trigger 时触发 —— 而且只动 round 级状态（不调 LLM；round-summary/dropped 是查 compactionMap 后的决策）。

### 同 round 三数据源决策

对每个**已结束**的 round，prefix 形态由三类数据可用性决定。**载体互斥**（同一 round 不能 tool compact + round
summary 同时套用）：

| 数据可用性                                                                    | prefix 形态                                        | 何时                                                |
| ----------------------------------------------------------------------------- | -------------------------------------------------- | --------------------------------------------------- |
| boundary 标记 = `"dropped"`                                                   | **整 round 丢弃**                                  | 历史 Phase 2 决策，或老 round 被踢出                |
| boundary 标记 = `"summary"` + `compactionMap` 有                              | **Round summary**（整 A 替换为 RoundSummary text） | 历史 Phase 1 决策                                   |
| boundary 没标 + `compactionMap` 有（R_n 后台 ready）                          | **Round summary**（本轮 Phase 1 决策中）           | 仅 R_n，race A 场景                                 |
| boundary 没标 + `compactionMap` 没（R_n 后台未 ready）+ `lastRoundToolMap` 在 | **Tool compact**（toolMap 套用 A.parts）           | 仅 R_n，**Path A race B/C fallback**                |
| 都没                                                                          | **raw**                                            | R_n 无大 tool，或更老的 round 无 summary 无 toolMap |

**`lastRoundToolMap`
只可能匹配 R_n（最近一轮）**：finalizeRound 每轮用自己的 toolMap 覆盖上一轮的，最多累积 1 轮。R_n 之前的所有 round 都只能 round
summary / dropped / raw 三选一。

### Round 内的统一模式 —— 跨 step 同样是 "replay + 新压"

`stepRunner.apply` 在 round 内每 step 调用，模式跟跨轮起手对称：

```
每 step:
  1. 重放历史决策     （toolMap 写过的全部套用，replacement 已激活的全部套用）
  2. 估算当前 step token
  3. 超 trigger？才追加新压缩：
       Phase 3 Compact  压 uiPending 内大 tool（per-tool LLM）
       Phase 4 Round replace  从 replacements 池激活更多
       Phase 5 Drop  placeholder 替换
       Phase 6 Throw  throw
```

"replay + 新压"是压缩系统的统一模式 —— 跨轮和跨 step 都遵循这个节奏，只是数据源（DB vs 内存）和决策范围（round 形态 vs
uiPending tool）不同。

---

## 心智模型 ——(对象, 阶段, 动作)三维网格

压缩动作沿三根坐标轴展开:**压什么对象**(user / tool / round / context)× **什么阶段执行**(precompute / setup-time /
step-time / last-resort)× **做什么动作**(offload / dedupe / compact / drop / replace /
throw)。每个具体操作落在网格一格里,代码位置与之一一对应。

![压缩操作三维网格](/docs/images/agent-compaction-ladder_zh.svg)

| 对象 \\ 阶段 | precompute(完成时后台)      | setup-time(round 起手判) | step-time(每步反应式)                     | last-resort(穷尽兜底)     |
| ------------ | --------------------------- | ------------------------ | ----------------------------------------- | ------------------------- |
| **user**     | ——                          | offload-tail             | ——                                        | ——                        |
| **tool**     | dedupe + LLM precompact     | ——                       | compact + restore                         | drop(占位)                |
| **round**    | summarize(LLM + 启发式兜底) | apply(replace)           | activate-replacements + degrade-protected | ——                        |
| **context**  | ——                          | ——                       | ——                                        | throw(ContextLengthError) |

### 各格说明

| 格                                                                                | 触发位置                        | 操作                                                                                                                       | LLM        | 状态层                                                  |
| --------------------------------------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------- |
| **user / setup-time / offload-tail**(`user-input/offload-tail.ts`)                | `buildLoopInput` 入口前置       | 拦截一次性粘贴的超长 text part → 沙箱文件,占位替换                                                                         | 否         | 沙箱                                                    |
| **tool / precompute / dedupe**(`tool/precompact.ts:dedupeByResourceKey`)          | `onToolCallFinish` 入口         | 工具声明 `resourceKey`;同 key 的旧条目 `output` 替换为 `SUPERSEDED_PLACEHOLDER`。**零信息损失**                            | 否         | 内存 toolMap                                            |
| **tool / precompute / LLM precompact**(`tool/precompact.ts:createPrecompactHook`) | `onToolCallFinish`(dedupe 之后) | 单 tool > `TOOL_PRECOMPACT_THRESHOLD` → 调工具自带 compactor 钩子(便宜模型)                                                | 是(后台)   | 内存 toolMap + 沙箱原始备份                             |
| **tool / step-time / compact**(`tool/compact.ts:compactTools`)                    | `stepRunner.apply` Phase 3      | MCP / 未预压的 tool 在 step 内补压(预压钩子的兜底)                                                                         | 是         | 内存 toolMap                                            |
| **tool / step-time / restore**(`tool/restore.ts:restoreFromMap`)                  | `stepRunner.apply` Phase 1 重放 | 把 AI SDK 每步重置回 raw 的 stepMessages 套回上一步压缩态(跨步字节相等)                                                    | 否         | 内存 toolMap                                            |
| **tool / last-resort / drop**(`tool/drop.ts:dropTools`)                           | `stepRunner.apply` Phase 5      | 把最旧工具替换为固定占位 ToolPart(沙箱仍可读)                                                                              | 否         | 内存 toolMap                                            |
| **round / precompute / summarize**(`round/summarize.ts:summarizeRound`)           | round 收尾后台 job              | LLM 生成结构化摘要 `{ results, fileChanges, facts, keyDecisions }`;**LLM 双 fallback 都失败时走启发式 deterministic 兜底** | 是(后台)   | DB `MessageCompaction`                                  |
| **round / setup-time / apply**(`round/apply.ts:replaceRounds`)                    | `buildLoopInput` 内             | 用预生成的 RoundSummary 替换被选中 round 的整 assistant message(保留 raw user)                                             | 否         | `setupDecisions` + boundary                             |
| **round / step-time / activate**(`round/activate.ts:activateMoreReplacements`)    | `stepRunner.apply` Phase 4      | 主释放:激活非保护 round(`[0, protectedStart)`)                                                                             | 否(预生成) | `activatedReplacements` + 轮末累积进 `compact_boundary` |
| **round / step-time / degrade-protected**(同上)                                   | `stepRunner.apply` Phase 4.5    | K_RECENT 降级两档:**软警告**(> stop && ≤ trigger:仅注入 reminder,同 round 一次)/**硬降级**(> trigger:替换 K_RECENT round)  | 否         | 同上 + 一次性 reminder                                  |
| **context / last-resort / throw**(`runner.ts`)                                    | `stepRunner.apply` Phase 6      | 所有降级耗尽,向主循环抛 `ContextLengthError`(切更大窗口或终止)                                                             | ——         | 主循环处理                                              |

### 设计原则

- **调 LLM 的格集中在 precompute**(tool LLM precompact + round summarize),都是后台路径,不阻塞 hot
  path。step-time 的 tool/compact 是补救路径(MCP / 未注册预压工具的兜底),也调 LLM 但少见。
- **dedupe 优先于 precompact**:同 key 的旧 entry 直接占位替换零信息损失,远好于花一次 LLM 调用去摘要一个已被新调用取代的 read。
- **round replace 永不销毁数据**:被替换的 assistant message 在沙箱有完整 dump(`{taskId}.md`),summary 携带 `offloadPath`
  引导 agent `read_file` 取回。drop 同理,占位文本带 read_file 路径。
- **K_RECENT soft 优先级**:`PROTECTED_RECENT_ROUNDS=1`
  保护最近 1 个已结束 round,但预算压力下软警告 → 硬降级两档递进,避免一上来就破坏最近上下文。
- **summarize 永不返回 null**:LLM 双 fallback 都失败时走启发式 deterministic 兜底,确保 `MessageCompaction.summaryTokens`
  一定有值,round summary 路径不因压缩 LLM 单点故障集体失效。

### 运行时 Phase 顺序(stepRunner.apply 内)

三维网格描述**操作分类**,runtime 内 stepRunner 把它们按固定顺序串成 Phase 0..6:

```
Phase 0    早路径    无 replay state + 未超预算 → 直接透传 raw
Phase 1    Replay    restoreFromMap + replaceRounds(历史决策重放)
Phase 2    Budget    current_step_input vs trigger
Phase 3    Compact   tool/compact.ts:compactTools
Phase 4    Replace      round/activate.ts:activateMoreReplacements(主释放区)
Phase 4.5  Degrade   K_RECENT 软警告 / 硬降级两档
Phase 5    Drop      tool/drop.ts:dropTools
Phase 6    Throw     ContextLengthError
```

这只覆盖 step 时的反应式降级。**长对话溢出还另有 setup 时的 round drop**,在轮次粒度而非单工具粒度操作 —— 详见下一节。

---

## 长对话兜底 —— Setup 时的 Round Drop

三维网格是 step 时的降级路径，作用域是 **R_n 内部**。跨轮次累积（一次对话攒了 50+ 轮，全部已摘要但还是占太多 tokens）由
`buildLoopInput` 通过两阶段压缩处理：

```
applyCompressionPolicy(if inputTokens > trigger):
   ├── Phase 1: raw → summary 最旧优先（带 hysteresis 降到 stop）
   └── Phase 2: 仍 > trigger → summary → dropped 最旧优先
                (floor 是 trigger，不是 stop)
```

每个 summary 轮次约 3K tokens。在 200K 窗口、`trigger=137K`
的情况下，能放下约 45 个 summary 轮次；当对话约到第 50 轮时，Phase
1 即使把每一轮都摘要也无法把 inputTokens 压到 trigger 以下 → Phase 2 启动，把最旧的 summary 转成 dropped。

`dropped` 轮次在 `buildResult` 中产出 0 个 UIMessage；前缀里被彻底移除。**数据并未丢失** —— `RoundSummary.offloadPath`
指向沙箱里的完整轮次 dump（`{OFFLOAD_DIR_ROUND}/{taskId}.md`），agent 可以通过 `read_file` 取回。

Dropped 和 summary 的分区记录在内联于消息流的 `compact_boundary`
meta-role 消息里（见[压缩位置 —— boundary 标记](#压缩位置--boundary-标记)）。下一轮起手时，`buildLoopInput` 通过
`findLastBoundary(messages)` 做一次反向扫描，拿到当前完整分区，然后直接通过 `assistantId → status` 查表派生初始状态。

为什么 step 时没有对应的 round-drop？stepRunner 的主要工作是处理 R_n 内部的累积（新的工具输出），这由 drop 覆盖。"老 summary 堆太多"是跨轮次累积，自然由下一轮起手时的 setup 阶段 setup-time
round drop 处理 —— step 时不重复 round 级的 drop 逻辑。

---

## Tool dedupe —— 资源去重(后调覆盖前调)

在 tool 维度里,dedupe 是**零损失**那一级 —— 工具自己声明 `resourceKey`，实现"同一资源上的后续调用完全覆盖之前的调用"。

![Tier dedupe 资源去重前后对比](/docs/images/agent-compaction-cd-dedup_zh.svg)

### 场景

Agent ReAct 循环里极常见的模式：

```
step 3:  read_file("auth.ts") → 5 KB raw
step 7:  edit_file 修改了 auth.ts
step 10: read_file("auth.ts") → 5 KB raw（新版本）
```

第 3 步的读取结果完全过时，但仍占 5
KB，而且可能误导 LLM 使用旧版本。**dedupe 在第 10 步完成时立即把第 3 步的条目替换为占位**（约 50 字节，**节省约 99%**），零信息损失 —— 反正旧版本已被新版本完全取代。

相比 LLM 预压（5 KB → 1.5 KB ≈ 70% 节省），**dedupe 节省量是约 10×，无需调 LLM**，且是 O(1) 替换。

### 工具声明 resourceKey

`ServerToolConfig.resourceKey` 钩子按 `toolName` 分派，声明每个工具的资源标识：

```ts
// filesystem.tool.ts
resourceKey: (toolName, input) => {
  if (toolName === "read_file") {
    const { path, offset = 0, limit = 500 } = input;
    return `file:${path}:${offset}-${limit}`;  // offset/limit 影响输出，必须进 key
  }
  if (toolName === "ls") {
    const { path, recursive = false } = input;
    return `ls:${path}:${recursive ? "R" : ""}`;
  }
  if (toolName === "glob") {
    const { pattern, maxResults = 1000 } = input;
    return `glob:${pattern}:${maxResults}`;
  }
  return null;  // write_file / edit_file / grep：不参与
},
```

**关键设计规则**：把所有影响输出的字段（行范围、recursive 标志、maxResults 等）都纳入。不同的 key 视为不同的资源，各自独立去重。

### 哪些工具参与 / 不参与

| 类别   | 工具                      | dedupe 参与 | 原因                                                                           |
| ------ | ------------------------- | ----------- | ------------------------------------------------------------------------------ |
| 幂等读 | read_file / ls / glob     | 是          | 同输入的后调完全覆盖前调                                                       |
| 查询   | grep / web_search         | 否          | 结果可能随文件变化或网页内容更新而改变；常受 maxMatches 截断                   |
| 写操作 | write_file / edit_file    | 否          | 有副作用，不能被"取代"                                                         |
| 命令   | shell                     | 否          | 副作用 + 每次状态都不同                                                        |
| 交互   | askUserQuestion / confirm | 否          | 每次调用都是新的交互                                                           |
| 委派   | task (subagent)           | 否          | 每个 task 都不一样                                                             |
| MCP    | （取决于 server）         | 否（默认）  | Server 未实现 `resourceKey` → 跳过；DynamicToolUIPart 类型在覆盖扫描中自然跳过 |

### 触发流程

```
tool execute 返回 → onToolCallFinish 入口：

  ① dedupe —— 资源去重（在新工具进入 toolMap 之前）
     newKey = config.resourceKey(toolName, input)
     if newKey === null → 跳过 dedupe
     else 扫描 toolMap.entries()：
        for each (oldId, oldPart):
           已是被覆盖占位 → 跳过（幂等）
           非 `tool-*` 类型 → 跳过（dynamic-tool 及其他动态形态）
           oldKey = resourceKeyOf(oldTool, oldPart.input)
           if oldKey === newKey:
              toolMap.set(oldId, { ...oldPart, output: SUPERSEDED_PLACEHOLDER })

  ② precompact —— 当前工具的 LLM 压缩（原有路径）
     if tokens >= TOOL_PRECOMPACT_THRESHOLD → compactor LLM → toolMap.set(thisId, ...)
```

dedupe 处理**历史条目**（把别的 toolCallId 占位化）；precompact 处理**当前工具**（这个 toolCallId 本身是否需要压缩）。两者作为独立决策串行运行。

### 占位形态

```ts
SUPERSEDED_PLACEHOLDER = {
  superseded: true,
  text: "[Superseded by a later call with the same target. See the most recent call below.]",
};
```

替换 ToolUIPart 的 `output` 字段，**保留 input** —— LLM 仍能看到自己曾查询过这个资源（`{ path: "auth.ts" }`
仍可见），避免无谓的重复读取。

### 与其他机制的互动

| 机制                 | 关系                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Phase R 回放         | **不变** —— `restoreFromMap` 应用 toolMap；若某条目是占位，前缀就显示占位。效果自然传递。                             |
| HITL 暂停 / 恢复     | 占位条目和原始条目走完全相同的序列化路径，通过 `task.metadata.inProgressRound.toolCompactions` 持久化并在恢复时还原。 |
| round replace 主释放 | 无冲突 —— 轮末整轮替换成 RoundSummary，dedupe 的瞬态状态消散；压缩 LLM 看到 `superseded` 标志后跳过那个工具。         |
| 压缩 boundary        | **无关** —— dedupe 改的是内存 toolMap，不写入 boundary 元数据。Boundary 只记录轮次级压缩。                            |

### 性能

- toolMap 扫描：O(N)，N = 单轮总工具调用数，实际 < 50，< 1 ms
- `resourceKey` 钩子是纯计算，无 LLM，无 IO
- 不需要反向索引

### 配置

`@zapvol/backend/src/agent/compaction/config.ts` 把 `SUPERSEDED_PLACEHOLDER`
定义为唯一与 dedupe 相关的常量。dedupe 没有阈值 —— 它是基于 `resourceKey` 的语义决策，与 token 量无关。

---

## Round / Loop / Step 术语

压缩横跨两个抽象层。先把术语钉死：

| 层     | 术语                           | 含义                                              | 生命周期      | 归属                   |
| ------ | ------------------------------ | ------------------------------------------------- | ------------- | ---------------------- |
| 对话   | round                          | 持久化在 DB 里的一对 `(user, assistant)` 消息     | 持久          | 本系统                 |
| 执行   | （一次 `agent.stream()` 调用） | 一次 ReAct 调用，产出一个 round 的 assistant 响应 | 单次调用      | AI SDK `ToolLoopAgent` |
| 子迭代 | step                           | 一次调用内的一次 LLM call + 其工具调用            | 一次 LLM 往返 | AI SDK 内部            |

一个 round 对应 N 次 `agent.stream()` 调用 —— HITL 暂停 / 恢复会把一个 round 切成多次调用；见
[HITL 处理](#hitl-处理)。一次 `agent.stream()` 调用包含 M 个 AI SDK step。

---

## 预算

预算用显式的"trigger 后撑 N 个 step 不再触发"参数化：

```ts
W_eff   = contextWindow - W_system - W_tools - OUTPUT_RESERVED_TOKENS
BUFFER  = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP
        = 5 × 8000 = 40K
trigger = W_eff - BUFFER
stop    = trigger - BUFFER
```

| 窗口                              | W_eff | trigger | stop | 利用率 |
| --------------------------------- | ----- | ------- | ---- | ------ |
| 200K (Sonnet 4.6 / Opus 4.7)      | 177K  | 137K    | 97K  | 69%    |
| 1M (Sonnet 4.6 [1M] / Gemini 2.5) | 977K  | 937K    | 897K | 94%    |

每次触发后，BUFFER 留出 5 × 8K 的余量 —— 在每步新增不超过一个 max-tool 输出的前提下，接下来的 5 步都保持低于 trigger。改
`STEP_BUFFER_COUNT` 或 `POST_PRECOMPACT_TOOL_CAP` 会自动重新校准 BUFFER。

---

## 端到端时序 —— 一次 round 的核心节点

把所有节点串成一条 trace。展示每个时刻向内存 / 沙箱 / DB 写入了什么。下面的"四个入口"节是代码级的放大；本节是总览。

```mermaid
sequenceDiagram
    actor C as caller · task-orchestrator
    participant R as runAgentLoop
    participant P as buildLoopInput · orchestrator
    participant S as stepRunner
    participant A as agent.stream · AI SDK
    participant F as finalizeRound · task-service
    participant D as DB / sandbox
    participant B as background · summarizeRound

    rect rgba(96, 165, 250, 0.18)
        Note over C,D: ① Round 起手
        C->>D: loadAllMessages + compactionMap + task.metadata
        D-->>C: messages (含 boundary) · checkpoint
        C->>R: runAgentLoop(messages, checkpoint)
        R->>R: seed context.lastStepTotalTokens
        R->>P: buildLoopInput(messages, compactionMap)
        P->>P: splitRoundsAndTail (跳过 meta role)
        P->>P: offloadHugeUserTexts (offload-tail) · 沙箱 offload
        P->>P: findLastBoundary · deriveFromBoundary
        P->>P: applyCompressionPolicy (if &gt; trigger)
        P-->>R: modelMessages · replacements · setupDecisions
        R->>R: findLastBoundary (锁定 prevBoundary)
        R->>S: createStepRunner(deps, inProgressSeed?)
    end

    rect rgba(251, 191, 36, 0.18)
        Note over R,A: ② Step loop · 1..N steps (AI SDK 内部循环)
        R->>A: agent.stream(modelMessages)
        loop each step
            A->>S: prepareStep (每步之前)
            S->>S: Phase R 回放 · toolMap + appliedCount
            S->>S: Phase 2 预算检查
            S->>S: compact / round replace · drop / throw (按预算压力)
            A->>A: LLM call · 模型响应
            A->>S: onToolCallFinish · dedupe + precompact compactor → toolMap
            A->>D: offloadToolData (异步 raw → 沙箱)
            A->>R: onStepFinish · 覆写 context.lastStepTotalTokens
        end
        A-->>R: stream drain 完成
    end

    rect rgba(52, 211, 153, 0.18)
        Note over R,D: ③ Round 收尾
        R->>R: captureCheckpoint · buildNewBoundary
        R->>F: finalizeRound(aiMessage, newBoundary, inProgressRound)
        F->>D: upsertAssistantMessage → task_message (assistant)
        F->>D: appendCompactBoundary (if newBoundary 非空)
        F->>D: updateTaskMetadata · lastStepTotalTokens + inProgressRound?
        F->>D: update task.isActive · awaitingUserInputAt
    end

    rect rgba(244, 114, 182, 0.18)
        Note over F,B: ④ 后台异步（仅在 round 自然完成时）
        F->>B: enqueue compaction.summary job
        B->>B: compactToolParts (预压内部工具数据)
        B->>D: offloadRound → 沙箱 · OFFLOAD_DIR_ROUND/taskId.md
        B->>D: updateMessageCompaction → assistant.compression
    end
```

### 持久化总览 —— 何时写入什么

按时间顺序：

| #    | 时机                                                    | 写入位置                                                    | 内容                                                                  | 生命周期                                       |
| ---- | ------------------------------------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------- |
| 1    | Round 起手 offload-tail (user-input)                    | 沙箱 `{OFFLOAD_DIR_TOOL}/{taskId}/user-input-{partKey}.txt` | 用户超大文本                                                          | Task 生命周期                                  |
| 1.5  | Step dedupe 资源去重 (onToolCallFinish 入口)            | `stepRunner.toolMap`（内存，**修改已有条目**）              | 同 resourceKey 的旧条目 `output` 替换为 SUPERSEDED 占位（input 保留） | 当前 runAgentLoop 循环                         |
| 2    | Step precompact 同步 (onToolCallFinish)                 | `stepRunner.toolMap`（内存）                                | 压缩后的 ToolUIPart                                                   | 当前 runAgentLoop 循环                         |
| 3    | Step precompact 异步 (onToolCallFinish)                 | 沙箱 `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`        | 工具原始 input/output                                                 | Task 生命周期                                  |
| 4    | Step replace (stepRunner.apply)                         | `roundCompaction.appliedCount`（内存）                      | 计数器自增                                                            | 当前 runAgentLoop 循环                         |
| 5    | Step drop (stepRunner.apply)                            | `stepRunner.toolMap`（内存）                                | 占位 ToolPart                                                         | 当前 runAgentLoop 循环                         |
| 6    | Step onStepFinish                                       | `context.lastStepTotalTokens`（内存，覆写）                 | 该 step 实测的 `usage.totalTokens`                                    | 当前 round                                     |
| 7    | Round 收尾 upsertAssistantMessage                       | DB `task_message` (role=assistant)                          | `parts` + `metadata` + `totalUsage`                                   | 持久                                           |
| 8    | Round 收尾 appendCompactBoundary (新增时)               | DB `task_message` (role=meta)                               | `CompactBoundaryMetadata`（累积 rounds[] + triggeredBy + preTokens）  | 持久                                           |
| 9    | Round 收尾 updateTaskMetadata                           | DB `task.metadata.lastStepTotalTokens`                      | 本轮最终实测 totalTokens                                              | 持久（每轮覆写）                               |
| 10   | Round 收尾 updateTaskMetadata (HITL 暂停)               | DB `task.metadata.inProgressRound`                          | `toolCompactions` + `activatedExtraRounds`                            | 直到 round 完成 / 清除                         |
| 10.5 | Round 收尾 updateTaskMetadata (自然完成 + toolMap 非空) | DB `task.metadata.lastRoundToolMap`                         | `assistantId` + `toolCompactions`（Path A 跨轮 tool compact 继承）    | 直到下一轮 round summary ready 时清空 / 被覆盖 |
| 11   | 后台 offloadRound                                       | 沙箱 `{OFFLOAD_DIR_ROUND}/{taskId}.md`                      | 完整轮次内容                                                          | Task 生命周期                                  |
| 12   | 后台 summarizeRound 完成                                | DB `assistant_message.compression`（jsonb 列）              | `MessageCompaction`（roundSummary + offloadPath + tokens）            | 持久                                           |

### 下一轮的消费

下一轮起手时如何消费这些持久化产物：

| 字段                                                          | 消费方                                                             | 用途                                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `task_message` role=meta (boundary)                           | `buildLoopInput` → `findLastBoundary`                              | 派生前缀形态（assistantId → status 查表）                                     |
| `task_message.compression`（每行 assistant）→ `compactionMap` | `buildLoopInput` → `buildResult`                                   | 用 RoundSummary 文本替换原 assistant                                          |
| `task.metadata.lastStepTotalTokens`                           | `runAgentLoop` → seed `context.lastStepTotalTokens`                | 下一轮 `inputTokens` 估算双轨之一（含 system + tools 开销）                   |
| `task.metadata.inProgressRound`                               | `createStepRunner`（`inProgressSeed` 参数，最高优先级）            | HITL 恢复重建 toolMap + appliedCount（同 round 续命）                         |
| `task.metadata.lastRoundToolMap`                              | `buildLoopInput` 套用到 prefix + `createStepRunner` seed（Path A） | 跨轮 tool compact 继承：上一轮 round summary 未 ready 时承接（race fallback） |
| 沙箱 `{toolCallId}.json` / `{taskId}.md`                      | Agent 自己的 `read_file` 工具调用                                  | 取回已 drop 或已 summary 的原始数据                                           |

注意：沙箱文件**不参与回放**（回放数据源是内存里的 toolMap +
DB 里的 compactionMap）。沙箱只是"agent 可读"的旁路。所有回放数据源都活在内存或 DB 里。

---

## 四个入口

| 入口               | 触发             | 文件                 |
| ------------------ | ---------------- | -------------------- |
| `buildLoopInput`   | Round 起手，单次 | `loop-input.ts`      |
| `stepRunner.apply` | 每个 prepareStep | `runner.ts`          |
| `onToolCallFinish` | 每次工具完成     | `tool-precompact.ts` |
| `summarizeRound`   | Round 收尾，后台 | `round-summarize.ts` |

### `buildLoopInput` —— Round 起手

```
splitRoundsAndTail(messages)
   跳过 role="meta" boundary 消息
   → { rounds: [R_1..R_n-1], tail: [U_n] }
↓
offloadHugeUserTexts(tail, trigger × TAIL_OFFLOAD_RATIO)              // offload-tail
↓
findLastBoundary(messages)                                      // 一次反向扫描
   → CompactBoundaryMetadata | null
↓
effectiveLastRoundToolMap = checkpoint.lastRoundToolMap (if round summary 未 ready)
                          | undefined (if compactionMap[assistantId].roundSummary 已 ready)
↓
buildResult(rounds, deriveFromBoundary, ..., effectiveLastRoundToolMap)  // 套用 toolMap 到匹配 round 的 prefix
↓
inputTokens = max(
   estimateTokens(modelMessages),                                       // 反映 prefix 形态（含 toolMap 套用）
   lastStepTotalTokens + estimateTokens(tail)                           // 兜底 system + tools 开销
)
↓
if inputTokens > trigger:
   applyCompressionPolicy
   ├── Phase 1: raw → summary 最旧优先（降到 stop）
   └── Phase 2: 仍 > trigger → summary → dropped 最旧优先
                长对话兜底；见"长对话兜底"
   ↓
   buildResult 重新 build（finalStatus + effectiveLastRoundToolMap）
↓
buildResult
   ├── summary 轮: [U_raw, A_summary]    (2 UIMessage)
   ├── dropped 轮: ∅                     (0 UIMessage)
   └── raw 轮:     [U_raw, A_raw]        (2 UIMessage)
                      + push RoundReplacement 到 round replacement 预算池
                      + K_RECENT 保护的轮次也 push（protectedStart 标边界）
↓
toModelMessages(uiMessages)
```

如果 `lastRoundToolMap` 命中（Path A —— 上一轮 RoundSummary 还没 ready 时的 race
fallback），R\_{n-1} 以 tool 压缩态进入新一轮前缀；否则以 raw 形态进入。如果仍超过 trigger，stepRunner 的 round
replace 会在 step 时把它替换。详见 [Path A —— 跨轮 tool compact 继承](#path-a--跨轮-tool-compact-继承)。

### `stepRunner.apply` —— 每步

```
Phase 0 快路径
   if !hasReplayState && tokens0 < trigger → 原样透传

Phase 1 Replay（字节级重建上一步末状态）
   ui = toUIMessages(allMessages)
   ui = replaceRounds(ui, replacements, activatedExtraRounds)
   uiPending = restoreFromMap(uiPending, toolMap)              // 内存 Map

Phase 2 预算
   currentTokens = lastStepTotalTokens + tokens(tail-after-assistant)
   if < trigger → 返回回放结果

Phase 3  Compact   tool/compact.ts:compactTools
   trigger 驱动保护比例,stop 是 hysteresis 停止阈值
   最旧优先 → planToolCompaction → LLM compactor → 写 toolMap

Phase 4  Replace      round/activate.ts:activateMoreReplacements(主释放区)
   while applied < protectedStart && tokens > stop:
     tokens -= replacement.tokenReduction
     applied++

Phase 4.5  Degrade  K_RECENT 软警告 / 硬降级两档
   if tokens > stop && applied < replacements.length:
     if tokens <= trigger:    # 软警告:仍有 drop tier 兜底空间
       addReminder("[Budget tight] ...")  // 同 round 一次,state.softWarningSent in-memory 防重发
     else:                     # 硬降级:tokens > trigger,真替换 K_RECENT round
       activateMoreReplacements(maxIndex = replacements.length)
       // 不发 reminder —— RunSummary 已在 prefix(含 offloadPath),通知模型是冗余元叙述

Phase 5  Drop      tool/drop.ts:dropTools
   if tokens > trigger:
     把最旧工具 drop 成占位,写 toolMap

Phase 6  Throw     if tokens > trigger: throw ContextLengthError
```

每次 replace / drop 触发都会写一条 `cache.loop_compaction_event` 日志。`stepsSinceLastTrigger`
是 BUFFER 大小校准的核心指标 —— 目标 ≥ 5。

**Phase 4.5 软警告 vs 硬降级**——替换 K_RECENT round 不可逆且会使 mid-prefix cache
breakpoint 位移(成本约 1.25× 节省量)。`currentTokens` 离 `trigger`
还远时,不值得动 K_RECENT;先让 agent 自然收尾,或让 Phase 5 drop tier 兜底(drop 损失多 round
tool 细节,replace 损失整 round —— 在还能避免的时候选信息保全度高的)。只在 `> trigger` 真要进 drop 时才动 K_RECENT。

软警告幂等仅在**单步 stepRunner 内存**层面生效(`state.softWarningSent`),**不**跨 HITL
pause/resume 持久化。resume 后如果预算仍紧张会重新 push 一次 —— 这是设计选择:HITL
pause 期间 user 可能编辑消息或加新指令,resume 时给模型一次 fresh 的预算信号是正确的决策输入,代价仅 ~60
tokens。同 turn 内单步幂等由 stepRunnerState mutation 保证。

### `onToolCallFinish` —— 每工具预压(tool / precompute)

```
Tool execute 返回 → 估算 { input, output } tokens
↓
tokens < TOOL_PRECOMPACT_THRESHOLD (2500) → 跳过
↓
toolMap.has(toolCallId) → 跳过（幂等；HITL 恢复的 seed 条目不重复压）
↓
compactors[toolName] 缺失 → 跳过（MCP 或未注册工具）
↓
offloadToolData（写 raw 到沙箱）                                    // 异步，旁路
↓
race(compactor LLM, abortSignal)
↓
buildCompactedToolPart → toolMap.set(toolCallId, compactedPart)     // 同步，热路径
```

同步的 `toolMap.set` 是 Phase R 的数据源；异步的 `offloadToolData` 只为 `read_file`
回收。两条写入路径分开，避免 fire-and-forget 沙箱写入和下一步回放之间的竞态。

### `summarizeRound` —— Round 收尾，后台

```
finalizeRound
   if awaitingHitl: 写 task.metadata.inProgressRound，跳过 enqueue
   else: 清除 inProgressRound，enqueue summarizeRound
↓
summarizeRound(后台,永不返回 null)
   compactToolParts(assistant)              // 预压内部工具数据
   offloadRound(完整轮次 → 沙箱)
   extractSummary(messages)
     ├── tryStructuredWithFallback         // 压缩 LLM 主模型 + fallback 提取 RoundSummary
     └── 都失败 → buildHeuristicSummary    // 启发式 deterministic 兜底(无 LLM)
   写 assistant.metadata.MessageCompaction = {
     roundSummary: { results, fileChanges, facts, keyDecisions },
     originalTokens, summaryTokens, offloadPath
   }
```

下一轮的 `buildLoopInput` 从 DB 读 MessageCompaction,决定是否把那一轮转成 summary。

**启发式兜底**(`buildHeuristicSummary`):压缩 LLM 主模型 + fallback 都失败时触发,从 ModelMessage 结构机械提取:

- `tool-call.toolName` 列入 `results[]`(`Executed N tool calls across M distinct tools: ...`)
- `tool-call.input.path` 列入 `fileChanges[]`(标记 "touched (heuristic; details lost)")
- 短 text part 列入 `keyDecisions[]`
- `tool-result.error-text` 列入 `facts[]`

输出 ~200-400 token,远低于 raw,质量远不如 LLM,但保证 `MessageCompaction.summaryTokens`
一定有值。**这是 round 替换路径的韧性保证 —— 压缩 LLM 全挂时 K_RECENT 被击穿后仍能替换,避免 throw**。

---

## 状态归属 —— 三层

每个压缩决策都活在与其生命周期匹配的那一层。

### 跨 step（loop 内部，毫秒级）

数据源是 stepRunner 的闭包内存。

```ts
toolCompaction.byCallId: Map<toolCallId, ToolPart>
roundCompaction.appliedCount: number
```

每步 prepareStep 拿到的是 AI SDK 的原始累积视图；Phase R 重新应用上面的状态，重建上一步末的状态，产出字节级一致的前缀。

### 跨 HITL 暂停（同一轮内，秒到小时级）

数据源是 `task.metadata.inProgressRound`：

```ts
inProgressRound: {
  toolCompactions: Record<string, CompactedPart>,    // toolMap 序列化
  activatedExtraRounds: number,
}
```

`finalizeRound` 在 `awaitingHitl` 为 true 时写入；轮次完成时清除。HITL 恢复调用从此字段 seed 新的 stepRunner 闭包。

### 跨轮次（分钟到天级）

下图把 R_n 的 6 个产物沿"产生 → 持久化 → 下轮取回"轴并排放置 —— 快速比对什么会跨轮、什么不会：

![R_n 压缩 → R_{n+1} 取回的交接](/docs/images/agent-compaction-cross-round-handoff_zh.svg)

数据源是 DB：

- **`task_message` 行，role="meta" 且 `compact_boundary` subtype**
  —— 压缩位置的唯一权威源；累积分区（`rounds[] = { assistantId, status, tokens }`）。`findLastBoundary`
  一次反向扫描取回完整状态。
- `assistant_message.metadata.compaction.roundSummary` —— round summary 的权威记录（summary 文本存储；boundary 通过
  `assistantId` 引用它）。
- `task.metadata.lastStepTotalTokens` —— token 预算估算锚点（含 system + tools 开销）。
- `task.metadata.lastRoundToolMap` —— **Path A 跨轮 tool
  compact 继承**：最近一轮且其 RoundSummary 仍未 ready 时存在，承载该轮内 tool 压缩后的 ToolPart map。

`buildLoopInput` 对 boundary 做一次反向扫描，然后直接通过 `assistantId → status`
查表派生轮次前缀形态。当某一轮收尾新增压缩，`finalizeRound`
追加一条累积写的新 boundary（见[压缩位置 —— boundary 标记](#压缩位置--boundary-标记)）。

沙箱里只放工具原始数据（`{toolCallId}.json`）和完整轮次 dump（`{taskId}.md`），供 agent 通过 `read_file`
取回。它不参与回放。所有回放数据源都活在内存或 DB 里。

### Path A —— 跨轮 tool compact 继承

Round 收尾时 `summarizeRound` 是后台异步 job（LLM 5-30s）。如果用户在 R*n 完成后立即发 R*{n+1}（race
condition），起手时 R_n 的 RoundSummary 可能还没生成 —— round 替换路径不可用。

不继承的代价是**信息丢失**：

- R_n 的 raw tool calls 以 raw 形态进 prefix
- 若 token 超 trigger 且 K_RECENT 保护被击穿 → 只剩 drop tier
- **用户刚发的指令 / agent 刚找到的事实丢失**

`lastRoundToolMap` 把上一轮的 tool compact toolMap 持久化到 `task.metadata`，R\_{n+1} 起手两层同时套用：

1. **`buildLoopInput` prefix 构造**：套用 toolMap 到 R_n 的 assistant.parts → R_n 进 prefix 时是 tool 压缩态（每 tool
   output 被压缩 placeholder 替换）
2. **`createStepRunner` seed**：把 toolMap 喂给 stepRunner，step replay 时仍套用压缩形态

R\_{n+1} 起手的 one-shot 决策（仅在 buildLoopInput 内决定，本轮内不切换）：

```
if compactionMap[R_n].roundSummary ready:
    走 round summary（整轮替换为 summary），丢弃 toolMap
    → lastRoundToolMap entry 的 toolCallId 在新 prefix 内不存在，自动失效
elif lastRoundToolMap 在:
    走 tool compact（toolMap 套用到 R_n.assistant.parts）
    → 信息质量降级而非丢失
else:
    raw 进 prefix（R_n 没大 tool，或上一轮没 tool 压缩）
```

**最多累积 1 轮**：R*{n+1} 末 `finalizeRound` 用本轮 toolMap 覆盖 R_n 的；R*{n+1} 起手发现 R_n 的 round summary
ready 时清空（不留过期 entry）。

详见 `.claude/design/compaction-cross-round-walkthrough.md` §6-§9。

### 跨轮 token 估算 —— 双轨取大

跨轮场景下 token 估算公式：

```
inputTokens = max(
  estimateTokens(modelMessages),                          // 反映当前 prefix 形态（已套 toolMap）
  lastStepTotalTokens + estimateTokens(tailMsg)           // 上一步 LLM 实测 + 新 tail 估算
)
```

两个值都不完美，取大值兜底：

- `estimateTokens(modelMessages)` —— Path A 修复了跨轮 prefix 形态的准确度（套用 toolMap 后 messages
  = 压缩态 = 真实 LLM 输入形态），但**不含 system prompt + tools schema**（~5-20K）
- `lastStepTotalTokens` —— 上一步 LLM `step.usage.totalTokens` 实测，**含 system +
  tools**，但反映 R_n 末压缩态（不是当前 prefix）

旧公式 `lastStepTotalTokens + estimateTokens(tail)`
单用会跨轮低估（messages 是 raw，但数字反映压缩态，差 30K+）—— 这是 race
B/C 场景下 K_RECENT 保护被 drop 击穿的根本原因（详见 walkthrough §1.5）。

---

## 压缩位置 —— boundary 标记

压缩位置作为 `role="meta"` 消息持久化在 `task_message` 表里，按 `sequenceNumber`
与 user/assistant 消息共同排序。这是跨轮次压缩状态的唯一权威源，对应 claude-code 的 `compact_boundary` system
message 设计。

### 为什么用 meta role，不是 system

`meta` 是 zapvol 的内部簿记通道，与 LLM 概念里的"system prompt"完全解耦 —— 后者通过 `ToolLoopAgent.instructions`
流入，永远不作为消息出现。用 `meta` 而不是 `system` 避免命名混淆。

### 数据形态

```ts
// @zapvol/common —— CompactBoundaryMetadata
{
  createdAt: number,
  subtype: "compact_boundary",       // 判别符（其他内部标记可能加新 subtype）
  rounds: Array<{                    // 累积分区，最旧到最新
    assistantId: string,             // 通过 MessageCompaction 引用 summary 文本
    status: "summary" | "dropped",
    originalTokens: number,
    summaryTokens: number,
  }>,
  triggeredBy: "setup" | "round_replace" | "k_recent" | "drop",
  preTokens: number,                 // 触发时的 input tokens（仅观测用）
}
```

`rounds[]` 是**累积**的，不是 delta —— 每个 boundary 包含之前记录的所有轮次加上本轮新增。`buildLoopInput`
只读最近的那一条；无需历史合并。

### 何时写入

`finalizeRound` 在轮末计算 `newBoundary`，仅当本轮压缩状态相比上一个 boundary 有新轮次时才写。判定：

```
prevCount    = prevBoundary?.rounds.length ?? 0
currentCount = setupDecisions.summarized.length
             + setupDecisions.dropped.length
             + stepRunner.activatedReplacements.length

currentCount > prevCount → repo.appendCompactBoundary(...)
```

Step 时的 round replace / drop 决策不立即写 boundary —— 它们是轮内瞬态状态。持久化在 round 自然完成或 HITL 暂停时归并。

### 哪些节点塑造 newBoundary

`newBoundary.rounds[]` 由三个数据源组装，最旧到最新：

![newBoundary 如何由三个数据源构成](/docs/images/agent-compaction-boundary-sources_zh.svg)

```
   prevBoundary.rounds[]            ← 数据源 1：上一次写入的 boundary
              │
              ▼  在 deriveFromBoundary 中作为查表
   buildLoopInput:
     deriveFromBoundary → 初始 roundStatus（boundary 记录的轮次拿 summary/dropped）
              │
              ▼  数据源 2：setup 阶段追加（if inputTokens > trigger）
     applyCompressionPolicy:
       Phase 1: raw → summary 追加（K_RECENT 保护跳过）
       Phase 2: summary → dropped 追加（长对话兜底）
              │
              ▼  tallyStatus 产出
     setupDecisions.{summarized: string[], dropped: string[]}

   （round 进入 step loop —— 多个 step，round summary 可能激活多次）
              │
              ▼  数据源 3：step 时，在 stepRunner 内部追加
   stepRunner.apply 反复运行，其中：
     Phase 4 Round replace: 激活非保护轮次的 replacement → appliedCount++
     Phase 4.5 K_RECENT: 同上（K_RECENT 保护的 replacement）
              │
              ▼  step loop 结束
     stepRunner.activatedReplacements ← [r1, r2, ...]
              │
              ▼  round 收尾
   captureCheckpoint → buildNewBoundary:
     拼接 dropped(setup) + summarized(setup) + activated(step time)
     if currentCount > prevCount → newBoundary
              │
              ▼
   finalizeRound:
     repo.appendCompactBoundary(newBoundary) → DB ← task_message (role=meta)
```

| 数据源                                | 何时产生                                        | 在 newBoundary.rounds[] 中的位置                |
| ------------------------------------- | ----------------------------------------------- | ----------------------------------------------- |
| 1. `prevBoundary.rounds[]`            | 上一轮收尾                                      | 完整前缀（通过 deriveFromBoundary 还原）        |
| 2. `setupDecisions`（Phase 1/2 追加） | 本轮 `buildLoopInput` 入口                      | 接在 1 之后（同样的 dropped → summarized 顺序） |
| 3. `stepRunner.activatedReplacements` | 本轮 step loop（round replace / k_recent 触发） | 接在 2 之后                                     |

**关键不变量**：三个数据源的轮次索引严格递增 —— 永不回卷。Setup 阶段的轮次索引 > 上个 boundary 的轮次（后者已先处理过）；step 时的轮次索引 >
setup 阶段（因为 setup 已经"把能压的都压了"，step 时只处理 K_RECENT 保护的或进一步预算压力下的）。

下一轮起手时，这里写入的 `newBoundary` 成为那一轮的 `prevBoundary` —— 循环回到数据源 1。

### Boundary ↔ MessageCompaction

```
compact_boundary message (meta)         指向哪些 assistant 消息被压缩
   │
   │  rounds[i].assistantId
   ▼
assistant_message.metadata.compaction    summary 文本存储
   = MessageCompaction
   { roundSummary, originalTokens, summaryTokens, offloadPath }
```

Boundary 是**路径**；MessageCompaction 是**内容**。两者通过 `assistantId` 关联，没有重复。

### LLM 与 UI 路径分流

| 路径            | 入口                            | Boundary 可见性                                                                          |
| --------------- | ------------------------------- | ---------------------------------------------------------------------------------------- |
| 后端 agent loop | `repo.loadAllMessages(taskId)`  | 完整载荷含 boundary；`splitRoundsAndTail` 在组装 modelMessages 时跳过 meta role          |
| API / UI        | `repo.getMessages(taskId, ...)` | 默认 SQL `WHERE role != 'meta'`；前端 hooks 看到干净的 user/assistant 时间线，零代码改动 |

类型层对应：`ZapvolMessage` 是完整 union（user/assistant/meta）；`ZapvolUIMessage` 是 AI
SDK 兼容子集（仅 user/assistant）。每个跨越 AI SDK 函数边界的位置（`createUIMessageStream<T>`、`toModelMessages([...])`
等）都用 `asUIMessages(messages)` 一次性收窄 + 转换，避免散落的类型断言。

### Operator 视图

直接 SQL 取回一个 task 的完整压缩历史：

```sql
SELECT
  sequence_number,
  metadata->>'triggeredBy'                    AS trigger,
  jsonb_array_length(metadata->'rounds')      AS rounds_compacted,
  metadata->>'preTokens'                      AS pre_tokens,
  created_at
FROM task_message
WHERE task_id = '...' AND role = 'meta'
ORDER BY sequence_number;
```

调试"为什么这条消息没出现在 LLM 上下文里"时，boundary 是直接证据。

---

## Cache 策略

`applyCacheControl` 根据期望 read 次数放置 breakpoint。每个 breakpoint 必须满足 N ≥ 2 才能净收益为正。

| 位置                                                 | 期望 read 次数              | 放置条件                                                                                   | 长 loop (20 step) | 短 loop (2 step) | 1-step round |
| ---------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------ | ----------------- | ---------------- | ------------ |
| `mid-prefix` (`stablePrefixEnd`)                     | Loop 内每个 step            | `stepIndex >= 1 && extraBreakpointAt >= 0`                                                 | N≈19              | N≈1              | N=0          |
| `last_user`                                          | 多 step ReAct 读取          | `hasToolUse`（扫消息）                                                                     | N≈19              | N≈1              | N=0          |
| 双 breakpoint（round replace / k_recent 触发那一步） | 旧 cache 仍存活，hit-on-old | `stepIndex >= 1` && 双 breakpoint 都有效 && `priorExtraBreakpointAt !== extraBreakpointAt` | 近零成本          | ——               | ——           |
| `last_message`                                       | N≈1 边界负收益              | 默认跳过                                                                                   | ——                | ——               | ——           |

双 breakpoint 处理 cache breakpoint 漂移。在 round replace / k_recent 触发那一步，`extraBreakpointAt`
移到新位置时，新旧位置都打标记。旧 cache 仍存活，所以这一步仍命中旧 breakpoint；新的为下一步预热。打标记不触发重复写，所以成本近零。精确判定（`applyCacheControl`）：`stepIndex >= 1`
且 `extraBreakpointAt` / `priorExtraBreakpointAt` 都有效（≥ 0 的数字）且两者不同 —— 第一步（step
0）或任一侧无效则跳过双 breakpoint。

---

## HITL 处理

HITL 工具（`ask_user_question`、`confirm` 等）没有 `execute`；工具停在 `state="input-available"`。`agent.stream`
自然结束；task 进入 `awaitingUserInputAt`。用户响应后，`chat-service.applyToolOutput` 就地修改 A_n.tool，然后一次新的
`runAgentLoop` 调用启动。

单一 round 可以横跨多次 `agent.stream()` loop —— 每次 HITL 暂停都是一道边界。

```
                 Loop K 结束: finalizeRound
                          │
              ┌───────────┴───────────┐
              ↓                       ↓
         awaitingHitl=true        awaitingHitl=false
              │                       │
              ↓                       ↓
   写 inProgressRound 到 DB         清除 inProgressRound
   跳过 enqueue round summary       enqueue summarizeRound
              │                       │
   等用户 → 新的 runAgentLoop        下一轮
              ↓
   Loop K+1 起手:
   inProgressRound seed stepRunner 闭包
   (toolMap + activatedExtraRounds 重建)
```

`splitRoundsAndTail` 把带 `input-available` 工具的 A_n 当作完整 assistant；R_n 出现在 `rounds[]`
末尾，`PROTECTED_RECENT_ROUNDS=1` 自动保护 R_n。HITL 暂停时 R_n 没有 RoundSummary —— `summarizeRound`
只在 round 自然完成时跑，暂停会跳过 —— 所以即使去掉 K_RECENT，round 替换也无法处理它。这里的 K_RECENT 是冗余防御，为语义清晰保留。

### 决策矩阵

| 场景                       | rounds[]                             | K_RECENT 保护 | replacement 候选                                    | 兜底                           |
| -------------------------- | ------------------------------------ | ------------- | --------------------------------------------------- | ------------------------------ |
| R_1 首轮（无 prior round） | `[]`                                 | 无            | 空                                                  | precompact + drop + throw      |
| R_1 HITL 恢复（无 prior）  | `[{U_1, A_1_partial}]`               | R_1           | 空（R_1 无 summary）                                | inProgressRound + drop + throw |
| R_n 正常起手（n ≥ 2）      | `[R_1..R_{n-1}]`，tail=[U_n]         | R\_{n-1}      | R*1..R*{n-2}（round replace）+ R\_{n-1}（k_recent） | round 激活或 drop              |
| R_n HITL 恢复（n ≥ 2）     | `[R_1..R_{n-1}, {U_n, A_n_partial}]` | R_n           | R*1..R*{n-2}（round replace）+ R\_{n-1}（k_recent） | inProgressRound + round 激活   |

---

## 配置参数

`@zapvol/backend/src/agent/compaction/config.ts`：

| 常量                           | 默认                   | 含义                                                        |
| ------------------------------ | ---------------------- | ----------------------------------------------------------- |
| `STEP_BUFFER_COUNT`            | 5                      | 设计目标：每次触发后 N 个 step 不再触发                     |
| `POST_PRECOMPACT_TOOL_CAP`     | 8_000                  | onToolCallFinish 预压后单工具大小上限                       |
| `OUTPUT_RESERVED_TOKENS`       | 8_000                  | 每轮起手保留的输出预算                                      |
| `PROTECTED_RECENT_ROUNDS`      | 1                      | Setup 阶段 round 替换候选跳过最近 N 个已完成轮次            |
| `MESSAGES_PER_ROUND`           | 2                      | 一轮占 2 行 UIMessage（U+A）                                |
| `TOOL_COMPACT_TARGET`          | 1_500                  | Tool compact 压缩工具目标 token 数                          |
| `TOOL_COMPACT_MIN`             | 4_500                  | Tool compact 候选最小大小（3× target ROI 门槛）             |
| `TOOL_TRUNCATE_BUDGET`         | 250                    | Tool compact hint.budget；体积守卫阈值 rawTokens ≥ × 1.2    |
| `TOOL_PROTECT_RATIO`           | 0.3                    | Tool compact 体积保护：尾部工具在 `trigger × 此值` 之内免压 |
| `TOOL_HARD_CEILING_RATIO`      | 0.5                    | Tool compact 硬顶：单工具 > `trigger × 此值` 强制进候选集   |
| `TOOL_PRECOMPACT_THRESHOLD`    | 2_500                  | 单 tool precompact 触发阈值                                 |
| `ROUND_SUMMARY_TARGET`         | 3_000                  | Round-summary 目标 token 数                                 |
| `ROUND_TOOL_COMPACT_THRESHOLD` | 500                    | Round summary 内部工具大小守卫                              |
| `TAIL_OFFLOAD_RATIO`           | 0.5                    | user-input offload 用户尾部文本 > `trigger × 此值` → 落盘   |
| `OFFLOAD_DIR_ROUND`            | `conversation_history` | 沙箱完整轮次 dump 路径                                      |
| `OFFLOAD_DIR_TOOL`             | `compacted_outputs`    | 沙箱工具 raw 和超长用户输入路径                             |

---

## 持久化字段

`task_message`（role="meta" 的行；`metadata` jsonb 承载 `CompactBoundaryMetadata`）：

```ts
// @zapvol/common/types/ai.ts
{
  createdAt: number,
  subtype: "compact_boundary",
  rounds: Array<{
    assistantId: string,
    status: "summary" | "dropped",
    originalTokens: number,
    summaryTokens: number,
  }>,
  triggeredBy: "setup" | "round_replace" | "k_recent" | "drop",
  preTokens: number,
}
```

`task.metadata`（`@zapvol/common/types/task.ts`）：

```ts
{
  lastStepTotalTokens?: number,          // token 预算估算锚点（含 system + tools 开销）
  inProgressRound?: {                    // 仅在 HITL 暂停期间存在（同 round 续命）
    toolCompactions: Record<string, unknown>,
    activatedExtraRounds: number,
  },
  lastRoundToolMap?: {                   // Path A 跨轮 tool compact 继承（上一轮 round summary 未 ready）
    assistantId: string,                 // 匹配 prefix 内某 round 的 assistantId
    toolCompactions: Record<string, unknown>,  // 上一轮 toolMap 序列化
  },
}
```

三个字段语义互斥：

- `inProgressRound`：同 round 内 HITL pause/resume 续命（本 round 未完成）
- `lastRoundToolMap`：上一轮已完成，但 RoundSummary 后台未生成 → R\_{n+1} race fallback
- 都不存在：cold start / 上一轮已干净结束（round summary 已 ready）

`assistant_message.metadata.compaction`（`MessageCompaction`，`@zapvol/common`）：

```ts
{
  roundSummary: {
    results: string[],
    fileChanges: { path: string, description: string }[],
    facts: string[],
    keyDecisions: string[],
  },
  originalTokens?: number,               // 压缩 LLM 的 usage.inputTokens（失败时缺省）
  summaryTokens?: number,                // 压缩 LLM 的 usage.outputTokens
  offloadPath?: string,                  // 完整轮次的沙箱路径，供 read_file 使用
}
```

字段干净分离：**boundary 消息**记录压缩位置；**MessageCompaction** 记录 summary 文本；**task.metadata**
只承载 token 估算缓存和 HITL 恢复状态。

---

## 文件结构

按"对象 × 阶段 × 动作"重组,目录路径本身表达"压什么 × 何时压":

```
@zapvol/backend/src/agent/compaction/
├── index.ts                # barrel API
├── types.ts                # CompactionDeps + RoundReplacement + StepRunnerState 等
├── config.ts               # 常量(BUFFER 阈值)
├── budget.ts               # BudgetPolicy + computeBudget(systemTokens/toolsTokens 走 deps fallback)
├── loop-input.ts           # buildLoopInput + isRoundProtected + applyCompressionPolicy
├── runner.ts               # createStepRunner(每 step Phase 0..6 主循环)
├── input-tokens.ts         # countCurrentStepInputTokens
├── boundary.ts             # findLastBoundary + deriveFromBoundary + RoundStatus 类型
├── offload.ts              # 沙箱 offload IO(offloadToSandbox / offloadToolData / offloadUserInput)
│
├── tool/                   # 压什么:工具数据
│   ├── precompact.ts       # createPrecompactHook + dedupeByResourceKey(onToolCallFinish 钩子)
│   ├── compact.ts          # compactTools(step-time LLM 压)
│   ├── drop.ts             # dropTools + makeDropToolCacheEntry(占位兜底)
│   ├── restore.ts          # restoreFromMap(跨步重放 leaf)
│   ├── plan.ts             # planToolCompaction(step-time + summarize 共享前置)
│   ├── build-part.ts       # buildCompactedToolPart + ToolPart/CompactWithPath 类型
│   └── candidates.ts       # 内部 helpers(collectToolPartRefs / selectCandidatesByBudget 等)
│
├── round/                  # 压什么:整轮
│   ├── summarize.ts        # summarizeRound 后台生产 + buildHeuristicSummary 启发式兜底
│   ├── apply.ts            # replaceRounds(idempotent leaf)
│   ├── activate.ts         # activateMoreReplacements(step-time 反应式)
│   └── build-summary.ts    # buildRoundSummary(round summary UIMessage leaf)
│
├── user-input/             # 压什么:用户输入
│   └── offload-tail.ts     # offloadHugeUserTexts(超长 user text part 转沙箱文件)
│
└── utils/
    ├── format.ts           # wrapTaskReminder + frameworkSummaryPreamble
    ├── llm.ts              # tryStructuredWithFallback
    ├── messages.ts         # toModelMessages + mergeConsecutiveSameRole + estimateTokens
    ├── model-to-ui.ts      # ModelMessage → UIMessage 反向转换
    └── text.ts             # stringifyValue / truncateHead
```

总计 ~24 个 ts 文件;按对象/阶段分目录后,未来新增格(如 user precompute、context
setup 兜底)放进对应子目录即可,不需全局重组。

### 入口签名

```ts
buildLoopInput(messages, compactionMap, deps, checkpoint?) → LoopInput
   LoopInput = {
     modelMessages: ModelMessage[];        // 喂 agent.stream({ messages })
     replacedCount: number;                  // 已替换 round 数(给 stepRunner 算 prefix)
     replacements: readonly RoundReplacement[];          // 全部 raw round 的 round replacement precompute 池
     protectedStart: number;               // K_RECENT 保护区起点
     setupDecisions: {
       replaced: string[];                   // 本轮 setup 阶段被替换的 assistantId
       dropped: string[];                  // 本轮 setup 阶段被 drop 的 assistantId
     };
   }

findLastBoundary(messages) → CompactBoundaryMetadata | null
   反向扫描,返回最近一条 meta=compact_boundary 消息的 metadata

createStepRunner(deps, replacedCount, replacements, protectedStart?, inProgressSeed?)
  → {
      apply(messages) → Promise<CompactResult>;
      readonly toolMap: Map<toolCallId, CompactedToolPart>;
      readonly replacedRoundCount: number;
      readonly extraReplacements: number;                  // 本 step 内新激活的 replacement 数(wire 仍叫 activatedExtraRounds)
      readonly activatedReplacements: readonly RoundReplacement[];
      readonly precompactedIds: string[];
      readonly serializedPrecompactMap: Record<toolCallId, ToolPart>;
    }

  InProgressSeed = {                                // HITL pause/resume 持久化形态
    toolCompactions: Record<string, unknown>;       // wire key 不变(等价于 serializedPrecompactMap)
    activatedExtraRounds: number;                   // wire key 不变(等价于 extraReplacements)
  }

createPrecompactHook(deps, toolMap) → (event: OnToolCallFinishEvent) => Promise<void>
   返回 AI SDK experimental_onToolCallFinish 回调,内含 dedupeByResourceKey + 单 tool LLM 预压两步

summarizeRound(deps, round) → Promise<MessageCompaction>
   永不返回 null —— LLM 双 fallback 都失败时走 buildHeuristicSummary 启发式兜底
```

Repository 层加 `appendCompactBoundary(taskId, metadata, currentMessageCount)`,由 `finalizeRound` 在 round 收尾时仅当
`newBoundary` 非空时调用。`getMessages`(UI 路径)默认 `WHERE role != 'meta'`;`loadAllMessages`(后端路径)返回完整集合。
