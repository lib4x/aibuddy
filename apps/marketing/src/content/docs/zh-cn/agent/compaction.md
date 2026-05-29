---
title: 上下文压缩
description:
  压缩和 prompt cache 是同一根坐标轴上的两个独立杠杆 —— 目标是把两者成本之和最小化。C0-C6 阶梯按信息损失排序，只有 C2
  调用 LLM。压缩位置以 meta-role 消息（compact_boundary）形式内联在消息流里持久化 —— 跨轮次推导是一次反向扫描到最近的
  boundary。
lang: zh-cn
order: 9
---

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
| `onToolCallFinish`           | **producer**            | 每个 tool 完成       | `toolMap`（自查避免重压）                                                                                                         | 内存 `toolMap`（C1 SUPERSEDED 占位 + C2 单 tool LLM 预压）+ 沙箱 `{toolCallId}.json` 原始备份                                                   |
| `stepCompactor.apply`        | **producer + consumer** | 每个 LLM 调用前      | 内存 `toolMap`（replay 历史 Ct/D1） + `roundReplacements` 池（prepareRoundMessages 产）+ messages 估算 token                      | 内存 `toolMap`（Phase 3 Ct + Phase 5 D1） + `activatedExtraRounds` 计数（Phase 4 Cr）                                                           |
| `prepareRoundMessages`       | **纯 consumer**         | 每轮起手一次         | DB `messages`（含 boundary）+ DB `compactionMap` + `checkpoint`（`lastStepTotalTokens` + `inProgressRound` + `lastRoundToolMap`） | （不写任何持久化）—— 只产 `modelMessages` + `roundReplacements` 池 + `setupCompactedRounds` 给收尾用                                            |
| `finalizeRound` / `onFinish` | **producer**            | 每轮 stream drain 后 | `captureCheckpoint()` 快照（含 stepCompactor 内存状态）                                                                           | DB `task.metadata.{lastStepTotalTokens, inProgressRound, lastRoundToolMap}` + DB `compact_boundary` meta msg + enqueue `compaction.summary` job |
| `generateRoundSummary`       | **producer**（后台）    | 每轮收尾后 5-30s     | round 内 messages + 沙箱 tool data                                                                                                | DB `assistant_message.compression`（`MessageCompaction`） + 沙箱 `{taskId}.md` 完整 round dump                                                  |

**关键观察**：

- **`prepareRoundMessages` 是纯消费者** —— 它**不写任何持久化产物**，只读 DB +
  checkpoint，决策每个已结束 round 的 prefix 形态（Cr / Ct / raw /
  dropped）。这就是"重建 prefix"的本质：组装持久化产物，不写新状态
- **`stepCompactor.apply` 是 producer + consumer 双重角色** —— replay 历史决策（消费 toolMap /
  roundReplacements）+ 必要时新增 Ct/Cr/D1（产出到内存 toolMap）。**所有 step-time 决策都写在内存**，由 `finalizeRound`
  在收尾时序列化到 DB
- **`onToolCallFinish` 跑在 hot path**，但只写内存 toolMap，**不直接写 DB** —— 这是 round 内压缩"零关键路径 DB IO"的关键
- **`generateRoundSummary` 是异步 producer**，5-30s 后才在 DB 出现产物。R\_{n+1} 起手时它可能 ready，可能没 ready ——
  Path A 处理这个 race

### 三层时间尺度

按触发频率排序，频率越高的层做越轻的工作：

| 尺度                      | 入口                   | 频率                  | 决策范围                                    |
| ------------------------- | ---------------------- | --------------------- | ------------------------------------------- |
| **跨 tool**（call-level） | `onToolCallFinish`     | 每 tool 完成，M 次    | C1 资源去重 + C2 单 tool LLM 预压           |
| **跨 step**（loop-level） | `stepCompactor.apply`  | 每个 LLM 调用前，N 次 | replay 历史 + 必要时 Ct / Cr / D1 / D2      |
| **跨轮**（round-level）   | `prepareRoundMessages` | R\_{n+1} 起手一次     | 每个已结束 round 的 prefix 形态（整轮决策） |

**额外两层**（不在 hot path，但产出关键持久化产物）：

| 层               | 入口                                       | 触发                                    |
| ---------------- | ------------------------------------------ | --------------------------------------- |
| **轮收尾持久化** | `finalizeRound`（由 stream `onFinish` 调） | 每轮 stream drain 后，序列化内存态到 DB |
| **后台异步生成** | `generateRoundSummary`（jobQueue enqueue） | 每轮收尾后 5-30s LLM 调用               |

下面的 C0-C6 阶梯（下一节）回答"在某一个 step 内具体怎么降级"；本节回答"多轮之间数据怎么流转"。两者是补充关系。

### 四类数据状态（按生命周期）

不同状态用不同生命周期管理 —— 让 round 内 vs 跨轮的责任清晰分离：

| 数据                    | 位置                               | 生命周期               | 写入方                                             | 读取方                                        |
| ----------------------- | ---------------------------------- | ---------------------- | -------------------------------------------------- | --------------------------------------------- |
| `messages`              | DB `task_message`                  | **追加，raw 永不重写** | `upsertAssistantMessage` / `appendCompactBoundary` | `prepareRoundMessages.splitRoundsAndTail`     |
| `compactionMap`         | DB `assistant_message.compression` | **追加，异步填充**     | 后台 `generateRoundSummary`（5-30s）               | `prepareRoundMessages.applyCompressionPolicy` |
| `task.metadata`         | DB `task` 行                       | **每轮覆盖**           | `finalizeRound`                                    | `loadCompactionCheckpoint`                    |
| `stepCompactor.toolMap` | 内存（闭包）                       | **round 内生灭**       | `onToolCallFinish` / `compactTools` / `dropTools`  | `stepCompactor.apply` Phase R replay          |

**关键洞察**：

- 跨轮**不靠任何内存对象**。R_n 末的内存 toolMap 在 round 结束时 GC，**没有可"恢复"的内存对象**
- 跨轮一切信息都通过 DB 持久化产物传递：`messages` + boundary、`compactionMap`、`task.metadata` 三层
- `task.metadata.lastRoundToolMap`（Path A）是第三层的扩展 —— 把上一轮的 toolMap 序列化到 metadata，作为 RoundSummary
  race 的兜底

### 重建 vs 恢复 —— 两种跨"边界"语义

跨边界续接有两种语义，区分核心是 **Cr 是否可能接管 Ct**：

| 场景                                   | 持久化 vs 内存态                                                                                                                                          | 语义                                                   | 用语   |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------ |
| **HITL pause / resume**（同 round 内） | **完全对齐** —— pause 前 toolMap 全部序列化到 `inProgressRound.toolCompactions`，resume 后 byte-identical 重建，prefix 字节流跟 pause 前一致 → cache 命中 | **完全恢复**（restore）                                | "恢复" |
| **跨轮 R*n → R*{n+1}**                 | **大部分对齐 + 一种可能的替换** —— R*n 末 toolMap 写到 `lastRoundToolMap`；R*{n+1} 起手时 Cr 可能 ready 接管整轮，可能不 ready 继续用 Ct                  | **重建 + 可能继承**（rebuild with possible carryover） | "重建" |

**核心差异**：

- **HITL 时**：R_n 还没结束，`generateRoundSummary(R_n)` 还没被 enqueue → Cr 不可能 ready
  → 持久化什么样，resume 就是什么样 → **完全恢复**
- **跨轮时**：R*n 已结束，`generateRoundSummary(R_n)`
  后台跑了 5-30s，R*{n+1} 起手时可能 ready 也可能没 → 如果 ready，R_n 走 Cr（整轮折叠）；如果没，走 Ct（继承上轮 toolMap） →
  **重建，带 Cr 接管 Ct 的可能性**

**持久化字段共享数据格式**：

| 字段                                             | 写入时机                      | 内容                         |
| ------------------------------------------------ | ----------------------------- | ---------------------------- |
| `task.metadata.inProgressRound.toolCompactions`  | HITL pause 时                 | 当前 round 的 toolMap 序列化 |
| `task.metadata.lastRoundToolMap.toolCompactions` | round 自然完成 + toolMap 非空 | 上一轮的 toolMap 序列化      |

两个字段的 `toolCompactions` 数据格式**完全相同**（都是 `Record<toolCallId, ToolUIPart>`），只是字段名 + 语义不同：

- `inProgressRound` 多一个 `activatedExtraRounds`（C3/C4 已激活的 round 数），无 `assistantId`（因为同 round）
- `lastRoundToolMap` 多一个 `assistantId`（指向上一轮 A_n），无
  `activatedExtraRounds`（跨轮起手 roundReplacements 池是新的）

`createStepCompactor` seed 优先级处理两种 case：`inProgressRound`（HITL，最高） >
`lastRoundToolMap`（跨轮 Cr 未 ready） > `undefined`。

### 跨轮统一心智 —— 重建

每个 R\_{n+1} 起手 `prepareRoundMessages` 做的不是"恢复上一轮压缩态状态机"，而是 5 步：

```
Step 1 · 加载 DB 三份产物
   messages         ← DB（含所有 boundary 标记）
   compactionMap    ← DB（每个 assistant 的 RoundSummary，可能缺）
   checkpoint = {
     lastStepTotalTokens,    // 上一步实测 token（含 system + tools）
     inProgressRound?,        // HITL pause 才有
     lastRoundToolMap?,       // 上一轮 Ct toolMap（若 Cr 未 ready）
   }
   ↓
Step 2 · 推算"哪一份数据 active"
   findLastCompactBoundary(messages)  →  哪些 round 已是 summary / dropped
   effectiveLastRoundToolMap =
      Cr(R_n) 已 ready → undefined（丢弃）
      Cr(R_n) 未 ready → lastRoundToolMap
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
5）只在超 trigger 时触发 —— 而且只动 round 级状态（不调 LLM；Cr/dropped 是查 compactionMap 后的决策）。

### 同 round 三数据源决策

对每个**已结束**的 round，prefix 形态由三类数据可用性决定。**载体互斥**（同一 round 不能 Ct + Cr 同时套用）：

| 数据可用性                                                                    | prefix 形态                             | 何时                                                |
| ----------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------- |
| boundary 标记 = `"dropped"`                                                   | **整 round 丢弃**                       | 历史 Phase 2 决策，或老 round 被踢出                |
| boundary 标记 = `"summary"` + `compactionMap` 有                              | **Cr**（整 A 替换为 RoundSummary text） | 历史 Phase 1 决策                                   |
| boundary 没标 + `compactionMap` 有（R_n 后台 ready）                          | **Cr**（本轮 Phase 1 决策中）           | 仅 R_n，race A 场景                                 |
| boundary 没标 + `compactionMap` 没（R_n 后台未 ready）+ `lastRoundToolMap` 在 | **Ct**（toolMap 套用 A.parts）          | 仅 R_n，**Path A race B/C fallback**                |
| 都没                                                                          | **raw**                                 | R_n 无大 tool，或更老的 round 无 summary 无 toolMap |

**`lastRoundToolMap`
只可能匹配 R_n（最近一轮）**：finalizeRound 每轮用自己的 toolMap 覆盖上一轮的，最多累积 1 轮。R_n 之前的所有 round 都只能 Cr
/ dropped / raw 三选一。

### Round 内的统一模式 —— 跨 step 同样是 "replay + 新压"

`stepCompactor.apply` 在 round 内每 step 调用，模式跟跨轮起手对称：

```
每 step:
  1. 重放历史决策     （toolMap 写过的全部套用，roundReplacements 已激活的全部套用）
  2. 估算当前 step token
  3. 超 trigger？才追加新压缩：
       Phase 3 Ct  压 uiPending 内大 tool（per-tool LLM）
       Phase 4 Cr  从 roundReplacements 池激活更多
       Phase 5 D1  placeholder 替换
       Phase 6 D2  throw
```

"replay + 新压"是压缩系统的统一模式 —— 跨轮和跨 step 都遵循这个节奏，只是数据源（DB vs 内存）和决策范围（round 形态 vs
uiPending tool）不同。

---

## 心智模型 —— C0-C6 阶梯

按信息损失排序。每一级先做数据 offload 再降级 —— Drop 永不销毁数据，它只是从 prompt 里移除引用，留一条 `read_file`
回收路径。

![C0-C6 压缩阶梯](/docs/images/agent-compaction-ladder_zh.svg)

### 命名约定

阶梯分两类：

- **C 系列（Compress）** —— C0 / C1 / C2 / C3 / C4：**仍可回收**。被压缩的数据要么留在内存（toolMap），要么 agent 通过
  `read_file` 从沙箱读出来，要么轮次摘要保留了语义。Agent 的推理路径看到的是压缩后形态，但细节按需取回。
- **D 系列（Drop）** —— C5（D1）和 C6（D2）：**降级兜底**。C5 把最旧的工具替换成占位（沙箱仍可读）；C6 抛
  `ContextLengthError`（所有降级耗尽，主循环接手处理）。

代码里另有一套基于"压什么"的并行命名：`C1` = compact-deduplicate（资源去重，位于 C0 和 C2 之间），`Ct` = compact
tool（工具层，对应 C2），`Cr` = compact round（轮次层，对应 C3/C4），`D` =
drop（对应 C5/C6）。内部 stepCompactor 把这些拆成 Phase 0..6 执行阶段。

### 完整表

| 级别 | 含义                                                                                                      | 触发位置                                                                                      | 操作                                                                                  | LLM            | 状态层                                                              |
| ---- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------- | ------------------------------------------------------------------- |
| C0   | 用户输入压缩 —— 拦截一次性粘贴的超长文本（LLM 压缩不能动 user 侧）                                        | `prepareRoundMessages` 入口前置（`sanitizeOversizeTail`）                                     | text part → 沙箱文件，占位替换                                                        | 否             | 沙箱                                                                |
| C1   | 资源去重 —— 同一资源（如同路径 read_file）多次调用时，旧调用被新调用完全覆盖。**零信息损失**              | `onToolCallFinish` 入口（C2 之前）                                                            | 工具声明 `resourceKey`；同 key 的旧条目 `output` 替换为 `SUPERSEDED_TOOL_OUTPUT` 占位 | 否             | stepCompactor.toolMap（内存，占位条目）                             |
| C2   | 工具数据压缩（Ct）—— 单个工具的输入/输出过大时，提取摘要                                                  | （a）`onToolCallFinish` 单工具预压（在 C1 之后）；（b）`stepCompactor.apply` Phase 3 步内回填 | 单工具 > `PRECOMPACT_TRIGGER_TOKENS` → 调工具自带的 compactor 钩子                    | 是（后台）     | stepCompactor.toolMap（内存）+ 沙箱原始备份                         |
| C3   | 轮次级主释放（Cr）—— 用预先算好的 RoundSummary 替换整轮（语义保留，细节移除）                             | `stepCompactor.apply` Phase 4                                                                 | 最旧优先，激活非保护轮次的 RoundSummary                                               | 否（预先算好） | `activatedRoundReplacements`（内存）+ 轮末累积进 `compact_boundary` |
| C4   | K_RECENT 降级 —— 把通常受保护的最近一轮也折叠成摘要；注入 reminder 让 agent 知道用 `read_file` 拿具体细节 | `stepCompactor.apply` Phase 4.5                                                               | C3 耗尽后，激活 K_RECENT 保护的轮次 + 注入 `<task_reminder>`                          | 否             | 同 C3 + 一次性 reminder                                             |
| C5   | D1 drop —— 不再压缩；丢最旧工具为占位（沙箱仍可读）                                                       | `stepCompactor.apply` Phase 5                                                                 | 把最旧工具替换为固定占位 ToolPart                                                     | 否             | toolMap 占位条目                                                    |
| C6   | D2 throw —— 所有降级耗尽，向主循环抛 `ContextLengthError`（切更大窗口或终止）                             | `stepCompactor.apply` Phase 6                                                                 | throw                                                                                 | ——             | 由主循环处理                                                        |

只有 C2 调用 LLM；其他（C0 / C1 / C3 / C4 / C5 / C6）都是 O(1) 替换。C1 在 `onToolCallFinish`
内部先于 C2 运行，正是因为它零损失 —— 一次 read 已被更新的 read 取代后，再花一次 LLM 调用去压它没有意义。

阶梯只覆盖 step 时的降级。**长对话溢出还另有 setup 时的 round drop**，在轮次粒度而非单工具粒度操作 —— 详见下一节。

---

## 长对话兜底 —— Setup 时的 Round Drop

C0-C6 阶梯是 step 时的降级路径，作用域是
**R_n 内部**。跨轮次累积（一次对话攒了 50+ 轮，全部已摘要但还是占太多 tokens）由 `prepareRoundMessages`
通过两阶段压缩处理：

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
指向沙箱里的完整轮次 dump（`{OFFLOAD_DIR}/{taskId}.md`），agent 可以通过 `read_file` 取回。

Dropped 和 summary 的分区记录在内联于消息流的 `compact_boundary`
meta-role 消息里（见[压缩位置 —— boundary 标记](#压缩位置--boundary-标记)）。下一轮起手时，`prepareRoundMessages` 通过
`findLastCompactBoundary(messages)` 做一次反向扫描，拿到当前完整分区，然后直接通过 `assistantId → status`
查表派生初始状态。

为什么 step 时没有对应的 round-drop？stepCompactor 的主要工作是处理 R_n 内部的累积（新的工具输出），这由 C5
D1 覆盖。"老 summary 堆太多"是跨轮次累积，自然由下一轮起手时的 setup 阶段 Phase 2 处理 ——
step 时不重复 round 级的 drop 逻辑。

---

## Tier C1 —— 资源去重（后调覆盖前调）

在 C0-C6 阶梯里，C1 是**零损失**那一级 —— 工具自己声明 `resourceKey`，实现"同一资源上的后续调用完全覆盖之前的调用"。

![Tier C1 资源去重前后对比](/docs/images/agent-compaction-cd-dedup_zh.svg)

### 场景

Agent ReAct 循环里极常见的模式：

```
step 3:  read_file("auth.ts") → 5 KB raw
step 7:  edit_file 修改了 auth.ts
step 10: read_file("auth.ts") → 5 KB raw（新版本）
```

第 3 步的读取结果完全过时，但仍占 5
KB，而且可能误导 LLM 使用旧版本。**C1 在第 10 步完成时立即把第 3 步的条目替换为占位**（约 50 字节，**节省约 99%**），零信息损失 —— 反正旧版本已被新版本完全取代。

相比 C2 的 LLM 压缩（5 KB → 1.5 KB ≈ 70% 节省），**C1 节省量是约 10×，无需调 LLM**，且是 O(1) 替换。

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

| 类别   | 工具                      | C1 参与    | 原因                                                                           |
| ------ | ------------------------- | ---------- | ------------------------------------------------------------------------------ |
| 幂等读 | read_file / ls / glob     | 是         | 同输入的后调完全覆盖前调                                                       |
| 查询   | grep / web_search         | 否         | 结果可能随文件变化或网页内容更新而改变；常受 maxMatches 截断                   |
| 写操作 | write_file / edit_file    | 否         | 有副作用，不能被"取代"                                                         |
| 命令   | shell                     | 否         | 副作用 + 每次状态都不同                                                        |
| 交互   | askUserQuestion / confirm | 否         | 每次调用都是新的交互                                                           |
| 委派   | task (subagent)           | 否         | 每个 task 都不一样                                                             |
| MCP    | （取决于 server）         | 否（默认） | Server 未实现 `resourceKey` → 跳过；DynamicToolUIPart 类型在覆盖扫描中自然跳过 |

### 触发流程

```
tool execute 返回 → onToolCallFinish 入口：

  ① Tier C1 —— 资源去重（在新工具进入 toolMap 之前）
     newKey = config.resourceKey(toolName, input)
     if newKey === null → 跳过 C1
     else 扫描 toolMap.entries()：
        for each (oldId, oldPart):
           已是被覆盖占位 → 跳过（幂等）
           非 `tool-*` 类型 → 跳过（dynamic-tool 及其他动态形态）
           oldKey = resourceKeyOf(oldTool, oldPart.input)
           if oldKey === newKey:
              toolMap.set(oldId, { ...oldPart, output: SUPERSEDED_TOOL_OUTPUT })

  ② Tier C2 —— 当前工具的 LLM 压缩（原有路径）
     if tokens >= PRECOMPACT_TRIGGER_TOKENS → compactor LLM → toolMap.set(thisId, ...)
```

C1 处理**历史条目**（把别的 toolCallId 占位化）；C2 处理**当前工具**（这个 toolCallId 本身是否需要压缩）。两者作为独立决策串行运行。

### 占位形态

```ts
SUPERSEDED_TOOL_OUTPUT = {
  superseded: true,
  text: "[Superseded by a later call with the same target. See the most recent call below.]",
};
```

替换 ToolUIPart 的 `output` 字段，**保留 input** —— LLM 仍能看到自己曾查询过这个资源（`{ path: "auth.ts" }`
仍可见），避免无谓的重复读取。

### 与其他机制的互动

| 机制             | 关系                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------- |
| Phase R 回放     | **不变** —— `applyToolRestoration` 应用 toolMap；若某条目是占位，前缀就显示占位。效果自然传递。                       |
| HITL 暂停 / 恢复 | 占位条目和原始条目走完全相同的序列化路径，通过 `task.metadata.inProgressRound.toolCompactions` 持久化并在恢复时还原。 |
| Cr 主释放（C3）  | 无冲突 —— 轮末整轮折叠成 RoundSummary，C1 的瞬态状态消散；压缩 LLM 看到 `superseded` 标志后跳过那个工具。             |
| 压缩 boundary    | **无关** —— C1 改的是内存 toolMap，不写入 boundary 元数据。Boundary 只记录轮次级压缩。                                |

### 性能

- toolMap 扫描：O(N)，N = 单轮总工具调用数，实际 < 50，< 1 ms
- `resourceKey` 钩子是纯计算，无 LLM，无 IO
- 不需要反向索引

### 配置

`@zapvol/backend/src/agent/compaction/config.ts` 把 `SUPERSEDED_TOOL_OUTPUT`
定义为唯一与 C1 相关的常量。C1 没有阈值 —— 它是基于 `resourceKey` 的语义决策，与 token 量无关。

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
W_eff   = contextWindow - W_system - W_tools - W_OUTPUT
BUFFER  = MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS
        = 5 × 8000 = 40K
trigger = W_eff - BUFFER
stop    = trigger - BUFFER
```

| 窗口                              | W_eff | trigger | stop | 利用率 |
| --------------------------------- | ----- | ------- | ---- | ------ |
| 200K (Sonnet 4.6 / Opus 4.7)      | 177K  | 137K    | 97K  | 69%    |
| 1M (Sonnet 4.6 [1M] / Gemini 2.5) | 977K  | 937K    | 897K | 94%    |

每次触发后，BUFFER 留出 5 × 8K 的余量 —— 在每步新增不超过一个 max-tool 输出的前提下，接下来的 5 步都保持低于 trigger。改
`MIN_STEPS_BETWEEN_TRIGGERS` 或 `MAX_POST_PRECOMPACT_TOOL_TOKENS` 会自动重新校准 BUFFER。

---

## 端到端时序 —— 一次 round 的核心节点

把所有节点串成一条 trace。展示每个时刻向内存 / 沙箱 / DB 写入了什么。下面的"四个入口"节是代码级的放大；本节是总览。

```mermaid
sequenceDiagram
    actor C as caller · task-orchestrator
    participant R as runAgentLoop
    participant P as prepareRoundMessages · orchestrator
    participant S as stepCompactor
    participant A as agent.stream · AI SDK
    participant F as finalizeRound · task-service
    participant D as DB / sandbox
    participant B as background · generateRoundSummary

    rect rgba(96, 165, 250, 0.18)
        Note over C,D: ① Round 起手
        C->>D: loadAllMessages + compactionMap + task.metadata
        D-->>C: messages (含 boundary) · checkpoint
        C->>R: runAgentLoop(messages, checkpoint)
        R->>R: seed context.lastStepTotalTokens
        R->>P: prepareRoundMessages(messages, compactionMap)
        P->>P: splitRoundsAndTail (跳过 meta role)
        P->>P: sanitizeOversizeTail (C0) · 沙箱 offload
        P->>P: findLastCompactBoundary · deriveFromBoundary
        P->>P: applyCompressionPolicy (if &gt; trigger)
        P-->>R: modelMessages · roundReplacements · setupCompactedRounds
        R->>R: findLastCompactBoundary (锁定 prevBoundary)
        R->>S: createStepCompactor(deps, inProgressSeed?)
    end

    rect rgba(251, 191, 36, 0.18)
        Note over R,A: ② Step loop · 1..N steps (AI SDK 内部循环)
        R->>A: agent.stream(modelMessages)
        loop each step
            A->>S: prepareStep (每步之前)
            S->>S: Phase R 回放 · toolMap + appliedCount
            S->>S: Phase 2 预算检查
            S->>S: C2/C3/C4 压缩 · C5 drop / C6 throw (按预算压力)
            A->>A: LLM call · 模型响应
            A->>S: onToolCallFinish · C1 去重 + C2 compactor → toolMap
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
        B->>D: offloadRound → 沙箱 · OFFLOAD_DIR/taskId.md
        B->>D: updateMessageCompaction → assistant.compression
    end
```

### 持久化总览 —— 何时写入什么

按时间顺序：

| #    | 时机                                                    | 写入位置                                                         | 内容                                                                  | 生命周期                            |
| ---- | ------------------------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------- |
| 1    | Round 起手 C0 (sanitizeOversizeTail)                    | 沙箱 `{TOOL_DATA_OFFLOAD_DIR}/{taskId}/user-input-{partKey}.txt` | 用户超大文本                                                          | Task 生命周期                       |
| 1.5  | Step C1 资源去重 (onToolCallFinish 入口)                | `stepCompactor.toolMap`（内存，**修改已有条目**）                | 同 resourceKey 的旧条目 `output` 替换为 SUPERSEDED 占位（input 保留） | 当前 runAgentLoop 循环              |
| 2    | Step C2 同步 (onToolCallFinish)                         | `stepCompactor.toolMap`（内存）                                  | 压缩后的 ToolUIPart                                                   | 当前 runAgentLoop 循环              |
| 3    | Step C2 异步 (onToolCallFinish)                         | 沙箱 `{TOOL_DATA_OFFLOAD_DIR}/{taskId}/{toolCallId}.json`        | 工具原始 input/output                                                 | Task 生命周期                       |
| 4    | Step C3/C4 (stepCompactor.apply)                        | `roundCompaction.appliedCount`（内存）                           | 计数器自增                                                            | 当前 runAgentLoop 循环              |
| 5    | Step C5 D1 (stepCompactor.apply)                        | `stepCompactor.toolMap`（内存）                                  | 占位 ToolPart                                                         | 当前 runAgentLoop 循环              |
| 6    | Step onStepFinish                                       | `context.lastStepTotalTokens`（内存，覆写）                      | 该 step 实测的 `usage.totalTokens`                                    | 当前 round                          |
| 7    | Round 收尾 upsertAssistantMessage                       | DB `task_message` (role=assistant)                               | `parts` + `metadata` + `totalUsage`                                   | 持久                                |
| 8    | Round 收尾 appendCompactBoundary (新增时)               | DB `task_message` (role=meta)                                    | `CompactBoundaryMetadata`（累积 rounds[] + triggeredBy + preTokens）  | 持久                                |
| 9    | Round 收尾 updateTaskMetadata                           | DB `task.metadata.lastStepTotalTokens`                           | 本轮最终实测 totalTokens                                              | 持久（每轮覆写）                    |
| 10   | Round 收尾 updateTaskMetadata (HITL 暂停)               | DB `task.metadata.inProgressRound`                               | `toolCompactions` + `activatedExtraRounds`                            | 直到 round 完成 / 清除              |
| 10.5 | Round 收尾 updateTaskMetadata (自然完成 + toolMap 非空) | DB `task.metadata.lastRoundToolMap`                              | `assistantId` + `toolCompactions`（Path A 跨轮 Ct 继承）              | 直到下一轮 Cr ready 时清空 / 被覆盖 |
| 11   | 后台 offloadRound                                       | 沙箱 `{OFFLOAD_DIR}/{taskId}.md`                                 | 完整轮次内容                                                          | Task 生命周期                       |
| 12   | 后台 generateRoundSummary 完成                          | DB `assistant_message.compression`（jsonb 列）                   | `MessageCompaction`（roundSummary + offloadPath + tokens）            | 持久                                |

### 下一轮的消费

下一轮起手时如何消费这些持久化产物：

| 字段                                                          | 消费方                                                                      | 用途                                                        |
| ------------------------------------------------------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `task_message` role=meta (boundary)                           | `prepareRoundMessages` → `findLastCompactBoundary`                          | 派生前缀形态（assistantId → status 查表）                   |
| `task_message.compression`（每行 assistant）→ `compactionMap` | `prepareRoundMessages` → `buildResult`                                      | 用 RoundSummary 文本替换原 assistant                        |
| `task.metadata.lastStepTotalTokens`                           | `runAgentLoop` → seed `context.lastStepTotalTokens`                         | 下一轮 `inputTokens` 估算双轨之一（含 system + tools 开销） |
| `task.metadata.inProgressRound`                               | `createStepCompactor`（`inProgressSeed` 参数，最高优先级）                  | HITL 恢复重建 toolMap + appliedCount（同 round 续命）       |
| `task.metadata.lastRoundToolMap`                              | `prepareRoundMessages` 套用到 prefix + `createStepCompactor` seed（Path A） | 跨轮 Ct 继承：上一轮 Cr 未 ready 时承接（race fallback）    |
| 沙箱 `{toolCallId}.json` / `{taskId}.md`                      | Agent 自己的 `read_file` 工具调用                                           | 取回已 drop 或已 summary 的原始数据                         |

注意：沙箱文件**不参与回放**（回放数据源是内存里的 toolMap +
DB 里的 compactionMap）。沙箱只是"agent 可读"的旁路。所有回放数据源都活在内存或 DB 里。

---

## 四个入口

| 入口                   | 触发             | 文件                  |
| ---------------------- | ---------------- | --------------------- |
| `prepareRoundMessages` | Round 起手，单次 | `orchestrator.ts`     |
| `stepCompactor.apply`  | 每个 prepareStep | `step-compactor.ts`   |
| `onToolCallFinish`     | 每次工具完成     | `tool-precompact.ts`  |
| `generateRoundSummary` | Round 收尾，后台 | `round-precompact.ts` |

### `prepareRoundMessages` —— Round 起手

```
splitRoundsAndTail(messages)
   跳过 role="meta" boundary 消息
   → { rounds: [R_1..R_n-1], tail: [U_n] }
↓
sanitizeOversizeTail(tail, trigger × TAIL_CEILING_RATIO)               // C0
↓
findLastCompactBoundary(messages)                                      // 一次反向扫描
   → CompactBoundaryMetadata | null
↓
effectiveLastRoundToolMap = checkpoint.lastRoundToolMap (if Cr 未 ready)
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
                      + push RoundReplacement 到 Cr 预算池
                      + K_RECENT 保护的轮次也 push（protectedFromIndex 标边界）
↓
toModelMessages(uiMessages)
```

如果 `lastRoundToolMap` 命中（Path A —— 上一轮 RoundSummary 还没 ready 时的 race
fallback），R\_{n-1} 以 Ct 压缩态进入新一轮前缀；否则以 raw 形态进入。如果仍超过 trigger，stepCompactor 的 C3/C4 会在 step 时把它折叠。详见
[Path A —— 跨轮 Ct 继承](#path-a--跨轮-ct-继承)。

### `stepCompactor.apply` —— 每步

```
Phase 0 快路径
   if !hasReplayState && tokens0 < trigger → 原样透传

Phase 1 Replay（字节级重建上一步末状态）
   ui = toUIMessages(allMessages)
   ui = applyRoundReplacements(ui, replacements, activatedExtraRounds)
   uiPending = applyToolRestoration(uiPending, toolMap)              // 内存 Map

Phase 2 预算
   currentTokens = lastStepTotalTokens + tokens(tail-after-assistant)
   if < trigger → 返回回放结果

Phase 3 Ct  compactTools
   trigger 驱动保护比例，stop 是 hysteresis 停止阈值
   最旧优先 → planToolCompaction → LLM compactor → 写 toolMap

Phase 4 Cr C3  主释放
   while appliedCount < protectedFromIndex && tokens > stop:
     tokens -= replacement.tokenReduction
     appliedCount++

Phase 4.5 Cr C4  K_RECENT 降级
   if tokens > stop && appliedCount < length:
     扩展到 length，激活 K_RECENT 保护的轮次
     deps.addReminder("[Context degraded] Recent round(s) R_n folded ...")

Phase 5 D1  dropTools
   if tokens > trigger:
     把最旧工具 drop 成占位，写 toolMap

Phase 6 D2
   if tokens > trigger: throw ContextLengthError(currentTokens, trigger, stop)
```

每次 C3/C4/C5 触发都会写一条 `cache.loop_compaction_event` 日志。`stepsSinceLastTrigger`
是 BUFFER 大小校准的核心指标 —— 目标 ≥ 5。

### `onToolCallFinish` —— 每工具预压（C2）

```
Tool execute 返回 → 估算 { input, output } tokens
↓
tokens < PRECOMPACT_TRIGGER_TOKENS (2500) → 跳过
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

### `generateRoundSummary` —— Round 收尾，后台

```
finalizeRound
   if awaitingHitl: 写 task.metadata.inProgressRound，跳过 enqueue
   else: 清除 inProgressRound，enqueue generateRoundSummary
↓
generateRoundSummary（后台）
   compactToolParts(assistant)              // 预压内部工具数据
   offloadRound（完整轮次 → 沙箱）
   tryStructuredWithFallback                // 压缩 LLM 提取 RoundSummary（JSON schema）
   写 assistant.metadata.MessageCompaction = {
     roundSummary: { results, fileChanges, facts, keyDecisions },
     originalTokens, summaryTokens, offloadPath
   }
```

下一轮的 `prepareRoundMessages` 从 DB 读 MessageCompaction，决定是否把那一轮转成 summary。

---

## 状态归属 —— 三层

每个压缩决策都活在与其生命周期匹配的那一层。

### 跨 step（loop 内部，毫秒级）

数据源是 stepCompactor 的闭包内存。

```ts
toolCompaction.compactedParts: Map<toolCallId, ToolPart>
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

`finalizeRound` 在 `awaitingHitl` 为 true 时写入；轮次完成时清除。HITL 恢复调用从此字段 seed 新的 stepCompactor 闭包。

### 跨轮次（分钟到天级）

下图把 R_n 的 6 个产物沿"产生 → 持久化 → 下轮取回"轴并排放置 —— 快速比对什么会跨轮、什么不会：

![R_n 压缩 → R_{n+1} 取回的交接](/docs/images/agent-compaction-cross-round-handoff_zh.svg)

数据源是 DB：

- **`task_message` 行，role="meta" 且 `compact_boundary` subtype**
  —— 压缩位置的唯一权威源；累积分区（`rounds[] = { assistantId, status, tokens }`）。`findLastCompactBoundary`
  一次反向扫描取回完整状态。
- `assistant_message.metadata.compaction.roundSummary` —— Cr 的权威记录（summary 文本存储；boundary 通过 `assistantId`
  引用它）。
- `task.metadata.lastStepTotalTokens` —— token 预算估算锚点（含 system + tools 开销）。
- `task.metadata.lastRoundToolMap` —— **Path
  A 跨轮 Ct 继承**：最近一轮且其 RoundSummary 仍未 ready 时存在，承载该轮内 Ct 压缩后的 ToolPart map。

`prepareRoundMessages` 对 boundary 做一次反向扫描，然后直接通过 `assistantId → status`
查表派生轮次前缀形态。当某一轮收尾新增压缩，`finalizeRound`
追加一条累积写的新 boundary（见[压缩位置 —— boundary 标记](#压缩位置--boundary-标记)）。

沙箱里只放工具原始数据（`{toolCallId}.json`）和完整轮次 dump（`{taskId}.md`），供 agent 通过 `read_file`
取回。它不参与回放。所有回放数据源都活在内存或 DB 里。

### Path A —— 跨轮 Ct 继承

Round 收尾时 `generateRoundSummary` 是后台异步 job（LLM 5-30s）。如果用户在 R*n 完成后立即发 R*{n+1}（race
condition），起手时 R_n 的 RoundSummary 可能还没生成 —— Cr 路径不可用。

不继承的代价是**信息丢失**：

- R_n 的 raw tool calls 以 raw 形态进 prefix
- 若 token 超 trigger 且 K_RECENT 保护被击穿 → 只剩 D1 整轮 drop
- **用户刚发的指令 / agent 刚找到的事实丢失**

`lastRoundToolMap` 把上一轮的 Ct toolMap 持久化到 `task.metadata`，R\_{n+1} 起手两层同时套用：

1. **`prepareRoundMessages` prefix 构造**：套用 toolMap 到 R_n 的 assistant.parts →
   R_n 进 prefix 时是 Ct 压缩态（每 tool output 被压缩 placeholder 替换）
2. **`createStepCompactor` seed**：把 toolMap 喂给 stepCompactor，step replay 时仍套用压缩形态

R\_{n+1} 起手的 one-shot 决策（仅在 prepareRoundMessages 内决定，本轮内不切换）：

```
if compactionMap[R_n].roundSummary ready:
    走 Cr（整轮替换为 summary），丢弃 toolMap
    → lastRoundToolMap entry 的 toolCallId 在新 prefix 内不存在，自动失效
elif lastRoundToolMap 在:
    走 Ct（toolMap 套用到 R_n.assistant.parts）
    → 信息质量降级而非丢失
else:
    raw 进 prefix（R_n 没大 tool，或上一轮没 Ct 压缩）
```

**最多累积 1 轮**：R*{n+1} 末 `finalizeRound` 用本轮 toolMap 覆盖 R_n 的；R*{n+1} 起手发现 R_n 的 Cr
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
B/C 场景下 K_RECENT 保护被 D1 击穿的根本原因（详见 walkthrough §1.5）。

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
  triggeredBy: "setup" | "C3" | "C4" | "C5",
  preTokens: number,                 // 触发时的 input tokens（仅观测用）
}
```

`rounds[]` 是**累积**的，不是 delta —— 每个 boundary 包含之前记录的所有轮次加上本轮新增。`prepareRoundMessages`
只读最近的那一条；无需历史合并。

### 何时写入

`finalizeRound` 在轮末计算 `newBoundary`，仅当本轮压缩状态相比上一个 boundary 有新轮次时才写。判定：

```
prevCount    = prevBoundary?.rounds.length ?? 0
currentCount = setupCompactedRounds.summarized.length
             + setupCompactedRounds.dropped.length
             + stepCompactor.activatedRoundReplacements.length

currentCount > prevCount → repo.appendCompactBoundary(...)
```

Step 时的 C3/C4/C5 决策不立即写 boundary —— 它们是轮内瞬态状态。持久化在 round 自然完成或 HITL 暂停时归并。

### 哪些节点塑造 newBoundary

`newBoundary.rounds[]` 由三个数据源组装，最旧到最新：

![newBoundary 如何由三个数据源构成](/docs/images/agent-compaction-boundary-sources_zh.svg)

```
   prevBoundary.rounds[]            ← 数据源 1：上一次写入的 boundary
              │
              ▼  在 deriveFromBoundary 中作为查表
   prepareRoundMessages:
     deriveFromBoundary → 初始 roundStatus（boundary 记录的轮次拿 summary/dropped）
              │
              ▼  数据源 2：setup 阶段追加（if inputTokens > trigger）
     applyCompressionPolicy:
       Phase 1: raw → summary 追加（K_RECENT 保护跳过）
       Phase 2: summary → dropped 追加（长对话兜底）
              │
              ▼  tallyStatus 产出
     setupCompactedRounds.{summarized: string[], dropped: string[]}

   （round 进入 step loop —— 多个 step，Cr 可能激活多次）
              │
              ▼  数据源 3：step 时，在 stepCompactor 内部追加
   stepCompactor.apply 反复运行，其中：
     Phase 4 C3: 激活非保护轮次的 replacement → appliedCount++
     Phase 4.5 C4: 同上（K_RECENT 保护的 replacement）
              │
              ▼  step loop 结束
     stepCompactor.activatedRoundReplacements ← [r1, r2, ...]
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

| 数据源                                        | 何时产生                         | 在 newBoundary.rounds[] 中的位置                |
| --------------------------------------------- | -------------------------------- | ----------------------------------------------- |
| 1. `prevBoundary.rounds[]`                    | 上一轮收尾                       | 完整前缀（通过 deriveFromBoundary 还原）        |
| 2. `setupCompactedRounds`（Phase 1/2 追加）   | 本轮 `prepareRoundMessages` 入口 | 接在 1 之后（同样的 dropped → summarized 顺序） |
| 3. `stepCompactor.activatedRoundReplacements` | 本轮 step loop（C3/C4 触发）     | 接在 2 之后                                     |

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

| 位置                                | 期望 read 次数              | 放置条件                                                                                   | 长 loop (20 step) | 短 loop (2 step) | 1-step round |
| ----------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------ | ----------------- | ---------------- | ------------ |
| `mid-prefix` (`compactedPrefixEnd`) | Loop 内每个 step            | `stepIndex >= 1 && extraBreakpointAt >= 0`                                                 | N≈19              | N≈1              | N=0          |
| `last_user`                         | 多 step ReAct 读取          | `hasToolUse`（扫消息）                                                                     | N≈19              | N≈1              | N=0          |
| 双 breakpoint（C3/C4 触发那一步）   | 旧 cache 仍存活，hit-on-old | `stepIndex >= 1` && 双 breakpoint 都有效 && `priorExtraBreakpointAt !== extraBreakpointAt` | 近零成本          | ——               | ——           |
| `last_message`                      | N≈1 边界负收益              | 默认跳过                                                                                   | ——                | ——               | ——           |

双 breakpoint 处理 cache breakpoint 漂移。在 C3/C4 触发那一步，`extraBreakpointAt`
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
   跳过 enqueue round summary       enqueue generateRoundSummary
              │                       │
   等用户 → 新的 runAgentLoop        下一轮
              ↓
   Loop K+1 起手:
   inProgressRound seed stepCompactor 闭包
   (toolMap + activatedExtraRounds 重建)
```

`splitRoundsAndTail` 把带 `input-available` 工具的 A_n 当作完整 assistant；R_n 出现在 `rounds[]`
末尾，`K_RECENT_ROUNDS_RAW=1` 自动保护 R_n。HITL 暂停时 R_n 没有 RoundSummary —— `generateRoundSummary`
只在 round 自然完成时跑，暂停会跳过 —— 所以即使去掉 K_RECENT，Cr 也无法折叠它。这里的 K_RECENT 是冗余防御，为语义清晰保留。

### 决策矩阵

| 场景                       | rounds[]                             | K_RECENT 保护 | Cr 候选                            | 兜底                         |
| -------------------------- | ------------------------------------ | ------------- | ---------------------------------- | ---------------------------- |
| R_1 首轮（无 prior round） | `[]`                                 | 无            | 空                                 | C2 + C5 + throw              |
| R_1 HITL 恢复（无 prior）  | `[{U_1, A_1_partial}]`               | R_1           | 空（R_1 无 summary）               | inProgressRound + D1 + throw |
| R_n 正常起手（n ≥ 2）      | `[R_1..R_{n-1}]`，tail=[U_n]         | R\_{n-1}      | R*1..R*{n-2}（C3）+ R\_{n-1}（C4） | Cr 激活或 D1                 |
| R_n HITL 恢复（n ≥ 2）     | `[R_1..R_{n-1}, {U_n, A_n_partial}]` | R_n           | R*1..R*{n-2}（C3）+ R\_{n-1}（C4） | inProgressRound + Cr         |

---

## 配置参数

`@zapvol/backend/src/agent/compaction/config.ts`：

| 常量                              | 默认                   | 含义                                              |
| --------------------------------- | ---------------------- | ------------------------------------------------- |
| `MIN_STEPS_BETWEEN_TRIGGERS`      | 5                      | 设计目标：每次触发后 N 个 step 不再触发           |
| `MAX_POST_PRECOMPACT_TOOL_TOKENS` | 8_000                  | onToolCallFinish 预压后单工具大小上限             |
| `W_OUTPUT`                        | 8_000                  | 每轮起手保留的输出预算                            |
| `K_RECENT_ROUNDS_RAW`             | 1                      | Setup 阶段 Cr 跳过最近 N 个已完成轮次             |
| `ROUND_UI_SPAN`                   | 2                      | 一轮占 2 行 UIMessage（U+A）                      |
| `TOOL_TARGET_TOKENS`              | 1_500                  | Ct 压缩工具目标 token 数                          |
| `TOOL_MIN_TOKENS`                 | 4_500                  | Ct 候选最小大小（3× target ROI 门槛）             |
| `TOOL_TRUNCATE_TOKENS`            | 250                    | Ct hint.budget；体积守卫阈值 rawTokens ≥ × 1.2    |
| `TOOL_KEEP_BUDGET_RATIO`          | 0.3                    | Ct 体积保护：尾部工具在 `trigger × 此值` 之内免压 |
| `TOOL_HARD_CEILING_RATIO`         | 0.5                    | Ct 硬顶：单工具 > `trigger × 此值` 强制进候选集   |
| `PRECOMPACT_TRIGGER_TOKENS`       | 2_500                  | C2 onToolCallFinish 触发阈值                      |
| `ROUND_TARGET_TOKENS`             | 3_000                  | Cr round-summary 目标 token 数                    |
| `ROUND_TOOL_OUTPUT_TOKENS`        | 500                    | Cr 内部工具大小守卫                               |
| `TAIL_CEILING_RATIO`              | 0.5                    | C0 用户尾部文本 > `trigger × 此值` → 落盘         |
| `OFFLOAD_DIR`                     | `conversation_history` | 沙箱完整轮次 dump 路径                            |
| `TOOL_DATA_OFFLOAD_DIR`           | `compacted_outputs`    | 沙箱工具 raw 和超长用户输入路径                   |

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
  triggeredBy: "setup" | "C3" | "C4" | "C5",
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
  lastRoundToolMap?: {                   // Path A 跨轮 Ct 继承（上一轮 Cr 未 ready）
    assistantId: string,                 // 匹配 prefix 内某 round 的 assistantId
    toolCompactions: Record<string, unknown>,  // 上一轮 toolMap 序列化
  },
}
```

三个字段语义互斥：

- `inProgressRound`：同 round 内 HITL pause/resume 续命（本 round 未完成）
- `lastRoundToolMap`：上一轮已完成，但 RoundSummary 后台未生成 → R\_{n+1} race fallback
- 都不存在：cold start / 上一轮已干净结束（Cr 已 ready）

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

## 压缩审计 —— `compaction_production` + `compaction_application`

上述五种状态(messages / boundary / compactionMap / task.metadata / 沙箱)是**hot
path 必需的运行数据**。但要**观察 / 调优 / 监控**压缩行为(例如 race B 频率、Ct vs Cr 触发分布、压缩物的复用度、raw vs
compacted 实际差异),还需要独立的**审计层**。

两张独立审计表,1:N 关系,append-only,**完全独立于 hot path**(fire-and-forget,失败不阻塞主流程):

| 表                       | 用途                                                                                                                            | 写入方                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `compaction_production`  | 记录"压缩物生产"事件:C2 Ct LLM 压缩 / C1 dedup placeholder / D1 drop placeholder / Cr round summary                             | `onToolCallFinish` / `stepCompactor` Phase 5 / `generateRoundSummary` |
| `compaction_application` | 记录"压缩物应用到 prefix"事件:setup phase 决策(setup_cr / setup_dropped / setup_path_a_ct) + stepCompactor Phase 4/4.5/5 新激活 | `prepareRoundMessages` / `stepCompactor.apply`                        |

**一个 production 可被 N 次 application**(C2 压缩物在后续每个 step 的 Phase R replay 中被应用,但 Phase R replay
**不单独记 application** —— 它是"延续上次决策",非新动作)。

**核心字段**(详见 `packages/common/src/types/compaction-audit.ts`):

```ts
// compaction_production
{
  id, task_id, assistant_id,
  production_type: 'ct_llm_precompact' | 'cd_dedup_supersede' | 'd1_drop_placeholder' | 'cr_round_summary',
  triggered_by: 'onToolCallFinish' | 'stepCompactor' | 'generateRoundSummary',
  raw_data_ref: { type: 'sandbox' | 'message', path? | messageId? },  // 引用 raw 数据,不复制
  raw_size_bytes, compacted_size_bytes,
  compacted_data: JSONB,                                              // 内联压缩后内容(< 5K typically)
  tool_call_id, tool_name, metadata,
  created_at,
}

// compaction_application
{
  id, task_id, assistant_id,
  application_type: 'setup_cr' | 'setup_dropped' | 'setup_path_a_ct'
                  | 'step_cr_activate' | 'step_d1_apply',
  triggered_by: 'prepareRoundMessages' | 'stepCompactor',
  step_index, phase, seq_in_step,            // 时间序坐标
  production_id,                              // FK,可 NULL(不指向单个 production 的应用)
  tokens_before, tokens_after,
  metadata, applied_at,
}
```

### 典型查询场景

```sql
-- 1. Task X 的全部压缩历史(production + application)
SELECT * FROM compaction_production WHERE task_id = 'X' ORDER BY created_at;
SELECT * FROM compaction_application WHERE task_id = 'X' ORDER BY applied_at;

-- 2. 某个 step 实际应用了什么(ORDER BY seq_in_step)
SELECT application_type, phase, tokens_before, tokens_after, metadata
FROM compaction_application
WHERE task_id = 'X' AND assistant_id = 'A_n' AND step_index = 5
ORDER BY seq_in_step;

-- 3. Path A race 介入频率(setup_path_a_ct 触发次数)
SELECT COUNT(*) FROM compaction_application WHERE application_type = 'setup_path_a_ct';

-- 4. 每个压缩物的复用次数 + 节省汇总
SELECT p.id, p.production_type, p.tool_name,
       (p.raw_size_bytes - p.compacted_size_bytes) AS bytes_saved,
       COUNT(a.id) AS applied_count
FROM compaction_production p
LEFT JOIN compaction_application a ON a.production_id = p.id
WHERE p.task_id = 'X'
GROUP BY p.id
ORDER BY applied_count DESC;

-- 5. Step 级聚合(可建 SQL VIEW v_compaction_step)
SELECT step_index, phase,
       COUNT(*) FILTER (WHERE application_type = 'step_cr_activate') AS cr_count,
       COUNT(*) FILTER (WHERE application_type = 'step_d1_apply') AS d1_count,
       MIN(tokens_before) AS step_start_tokens,
       MAX(tokens_after) AS step_end_tokens
FROM compaction_application
WHERE task_id = 'X' AND assistant_id = 'A_n' AND step_index IS NOT NULL
GROUP BY step_index, phase
ORDER BY step_index;
```

### Admin API

`/api/admin/compaction/tasks/:taskId/history` —— 列出 production + application 完整审计
`/api/admin/compaction/tasks/:taskId/metrics` —— 聚合指标 `/api/admin/compaction/productions/:id/diff`
—— 单个 production 的 raw(从沙箱读)vs compacted 对比

### 写入语义 —— 不阻塞 hot path,batched + graceful

`CompactionAuditService.recordProduction` / `recordApplication` 是 **fire-and-forget**(签名
`void`),不返回 Promise。Caller push 到 in-memory buffer 后立即返回,**hot path 0 ms 阻塞**(< 1 µs)。

**Flush 触发**(二选一,先到先 flush):

| 触发条件   | 默认值                      | 说明                                                               |
| ---------- | --------------------------- | ------------------------------------------------------------------ |
| Buffer 满  | `FLUSH_BATCH_SIZE = 50`     | production + application 总数达到阈值即刻 flush(setTimeout cancel) |
| Timer 到时 | `FLUSH_INTERVAL_MS = 200ms` | 兜底,防低频场景永不 flush                                          |

Flush 时 production / application 并发(`safePromise`)写两表 batch
insert(`recordBatch`),**单 statement 多 rows**,显著减少 PG roundtrip。

**为什么用 `safePromise` 而非 `Promise.all`**:

- `Promise.all` first-rejection 短路 —— 一个表写挂会让另一个 batch 也算"失败"
- `safePromise`(`@zapvol/common`)每项独立 catch + 5s 超时,**总是 resolve**
- 结果:production 失败不影响 application,反之亦然;单表挂死不会卡死 audit flush

**失败处理**:`safePromise` 返回 `SafeResult[]`,**逐项分别 log**:

- `audit.production_flush_failed { count, err }`
- `audit.application_flush_failed { count, err }`

**不重试** —— audit 是 best-effort,丢就丢,不无界堆积。

**优雅 shutdown**:

```ts
// server bootstrap (apps/server/src/index.ts):
process.on("SIGTERM", async () => {
  await taskOrchestrator.shutdown(); // 内部调 compactionAuditService.close()
  // close() = clear timer + 等当前 flush 完 + final flush 一次清空 buffer
  server.close();
  process.exit(0);
});
```

否则 SIGTERM 时 buffer 内 < 200ms 内的 events 会丢。Worker(BullMQ)端类似:`worker.ts` SIGTERM handler 调
`closeCompactionWorkerAudit()`。

**性能**:单 round 5-15 events × 100 round = 500-1500 events / task。Batched 后 DB INSERT 次数 ~10-30 次(节省 10-50x)。

详见 walkthrough doc §11 + 单测 `packages/backend/src/services/__tests__/compaction-audit-service.test.ts`(9 个 test
cases verify fire-and-forget 契约 / batched flush 时机 / graceful shutdown / failure isolation)。

---

## 文件结构

```
@zapvol/backend/src/agent/compaction/
├── index.ts                # barrel + 心智模型说明
├── types.ts                # CompactionDeps + factory + state types
├── config.ts               # 常量（BUFFER 阈值）
├── budget.ts               # BudgetPolicy + computeBudget
│
├── orchestrator.ts         # prepareRoundMessages + isRoundProtected
├── step-compactor.ts       # createStepCompactor（每 step C0-C6 主循环）
│
├── tool-compact.ts         # Ct 主路径 + planToolCompaction（Ct/Cr 共享 planner）
├── tool-precompact.ts      # C2 钩子（onToolCallFinish 单工具）
├── round-precompact.ts     # Cr 离线生产者（generateRoundSummary）
│
├── step-input.ts           # countCurrentStepInputTokens
├── offload.ts              # 沙箱 offload 工具函数
│
└── utils/
    ├── format.ts           # wrapTaskReminder
    ├── llm.ts              # tryStructuredWithFallback
    ├── messages.ts         # toModelMessages + mergeConsecutiveSameRole
    ├── model-to-ui.ts      # ModelMessage → UIMessage 反向转换
    └── text.ts             # stringifyValue / truncateHead
```

入口签名：

```ts
prepareRoundMessages(messages, compactionMap, deps, checkpoint?) → PrepareRoundMessagesResult
   PrepareRoundMessagesResult.setupCompactedRounds: { summarized: string[]; dropped: string[] }
   (assistantId 列表供 finalizeRound 写 boundary 用)

findLastCompactBoundary(messages) → CompactBoundaryMetadata | null
   反向扫描，返回最近一条 meta=compact_boundary 消息的 metadata

createStepCompactor(deps, summarizedRoundCount, roundReplacements, protectedFromIndex?, inProgressSeed?)
  → { apply, toolMap, roundCompactedCount, activatedExtraRounds,
      activatedRoundReplacements, compactedToolIds, serializedToolCompactions }

createOnToolCallFinish(deps, toolMap) → (event: OnToolCallFinishEvent) => Promise<void>

generateRoundSummary(deps, round) → MessageCompaction | null
```

Repository 层加 `appendCompactBoundary(taskId, metadata, currentMessageCount)`，由 `finalizeRound` 在 round 收尾时仅当
`newBoundary` 非空时调用。`getMessages`（UI 路径）默认
`WHERE role != 'meta'`；`loadAllMessages`（后端路径）返回完整集合。
