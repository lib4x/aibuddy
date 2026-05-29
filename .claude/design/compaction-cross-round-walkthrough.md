# Compaction Cross-Round Walkthrough — 多轮场景预演

> **位置**:`.claude/design/`,**不进 marketing site**。代码落地后,`apps/marketing/.../agent/compaction.md`
> 会同步更新为最终描述。

## 决策摘要(已拍板 — 后续优化的参照基线)

**核心决定:Path A · R\_{n+1} 继承 R_n 的 Ct toolMap**

1. **`task.metadata.lastRoundToolMap` 持久化**最近一轮的 Ct 压缩态(`{ assistantId, toolCompactions }`)
2. **R\_{n+1} 起手 one-shot 替换决策**(`prepareRoundMessages` 内):
   - Cr ready → 用 Cr,丢弃 toolMap
   - Cr not ready → 用 Ct(继承 toolMap)
   - 两个都没 → raw 进 prefix
3. **R\_{n+1} 内本轮不切换**(cache stability 优先 — prefix 字节流稳定)
4. **token 估算改为 `estimateTokens(modelMessages)`** —— `lastStepTotalTokens + tail` 跨轮公式废弃(语义不一致)
5. **lastRoundToolMap 失效时机** —— R\_{n+1} 起手发现 R_n 的 Cr 已 ready 时清掉;否则继续传递(最多累积 1 轮)
6. **保留 step-compactor 当前 Ct → Cr 顺序**(原计划"对调"已撤销,理由见 §12.13)
7. **不引入 Anthropic countTokens API 兜底** —— 纯本地估算。理由:延迟(hot
   path 上 ~50-200ms)/ 多 provider 不可移植 / 调用量随对话线性增长 / Desktop 离线场景。**Claude Code 自己在 hot
   path 也不调,精确 API 只用于 `/context` 命令 + 测试**
8. **`estimateTokens` 重构为 per-block 分发** —— 模仿 Claude Code
   `roughTokenCountEstimationForBlock`(`claude-code/services/tokenEstimation.ts:391-435`),按 text / image / tool-call /
   tool-result / reasoning 分别估算。改善 tool-heavy 对话场景的次级误差(估计 20%→5%)
9. **跨轮 token 公式**:`max(estimateTokens(modelMessages), lastStepTotalTokens + estimateTokens(tail))`
   — 两者取大保安全。estimate 反映 prefix 形态(套用 toolMap 后),lastStepTotalTokens 兜底 system +
   tools 开销(modelMessages 不含 system / tools schema)

**为什么是 Path A 而不是 Path B(不继承)**:K_RECENT 保护被 race 击穿时,R_n(用户最新指令所在轮)会被 D1 整轮 drop ——
**agent 失忆刚发生的事**。继承 toolMap 让 R_n 仍以 Ct 压缩态进 prefix,信息**质量降级**而非**丢失**。

**为什么不是 Path
B + 同步等 RoundSummary**:延迟 5-30s,operator 在发完消息后看到 "Thinking..." 卡 5-30s 才有 token 流出,体验难以解释。

详细论证见 §6 决定理由、§7 替换规则、§8 生命周期、§9 实施清单、§10 不变量清单。

**改动文件位置**(实施清单见 §9):

| 层                                | 文件                                                                                                                                                     | 状态         |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| 类型                              | `packages/common/src/types/task.ts`(`taskMetadataSchema` 加 `lastRoundToolMap`)                                                                          | ✓ 落地       |
| 类型                              | `packages/backend/src/agent/types.ts`(`CompactionCheckpoint` 加 `lastRoundToolMap`)                                                                      | ✓ 落地       |
| token 公式 + prefix 构造          | `packages/backend/src/agent/compaction/orchestrator.ts`(`prepareRoundMessages` 双轨 token 估算 + `buildResult` 套用 `applyToolRestoration`)              | ✓ 落地       |
| finalizeRound 写入                | `packages/backend/src/services/task-service.ts`(自然完成 + toolMap 非空 → 写 `lastRoundToolMap`,HITL pause → 写 `inProgressRound`,互斥)                  | ✓ 落地       |
| loadCompactionCheckpoint 读取     | 同上(`loadCompactionCheckpoint` 加 `lastRoundToolMap` 字段)                                                                                              | ✓ 落地       |
| 起手 seed 优先级                  | `packages/backend/src/agent/run-agent-loop.ts`(`createStepCompactor` seed:HITL inProgressRound > 跨轮 lastRoundToolMap > undefined,带 Cr-ready 兜底丢弃) | ✓ 落地       |
| **estimateTokens per-block 重构** | `packages/backend/src/utils/token-utils.ts`(拆 `estimateMessageTokens` + `estimateBlockTokens` + `estimateOutputTokens`)                                 | ✓ 落地       |
| ~~Phase 3/4 顺序对调~~            | ~~step-compactor.ts~~                                                                                                                                    | 撤销(§12.13) |

---

## 文档结构

- **§ 整体执行模型** 心智模型:重建 ≠ 恢复,多轮跨度全景(读完决策摘要后第一站)
- **§0–§3** 当前代码事实分析 + token 估算偏差诊断 + race condition 分类(**底层事实层**,不要改)
- **§4** Path A 的两层 seed 设计预演
- **§5** 5 个候选方案对比(决策记录)
- **§6** Path A 决定理由(含 K_RECENT 击穿论据)
- **§7** Ct/Cr 替换规则(核心不变量)
- **§8** lastRoundToolMap 生命周期(状态机 + 写入/清理时机 + 多轮累积处理)
- **§9** 实施清单(按改动顺序,独立可验证)
- **§10** 不变量清单(后续优化的边界)
- **§11** Open items(待数据 + 监控指标)
- **§12** Token 估算的实际代码对比 + 改进路径(Claude Code vs 我们,带行号引用)

---

## 整体执行模型 — 重建,不是恢复

**最常见的疑问**:R\_{n+1} 起手是不是先"恢复"上一轮的压缩态,再判断要不要新压?**不是**。是"重建 prefix"一步 —— 每轮起手从持久化产物组装当前应有的 prefix 形态,只在估算超 trigger 时才追加新压缩。

完整的多轮跨度可视化 + 文字论述见 marketing doc `apps/marketing/src/content/docs/{en,zh-cn}/agent/compaction.md` →
**§ 整体执行模型** + SVG `agent-compaction-multi-round.svg`。

### 角色分工 — 谁产出,谁消费

| 角色                         | 类型                 | 读                                    | 写                                                 |
| ---------------------------- | -------------------- | ------------------------------------- | -------------------------------------------------- |
| `onToolCallFinish`           | producer             | toolMap(自查)                         | 内存 toolMap(C1/C2)+ 沙箱                          |
| `stepCompactor.apply`        | producer + consumer  | toolMap + roundReplacements + token   | toolMap(Phase 3/5)+ activatedExtraRounds(Phase 4)  |
| `prepareRoundMessages`       | **纯 consumer**      | messages + compactionMap + checkpoint | (不写持久化)— 产 modelMessages + roundReplacements |
| `finalizeRound` / `onFinish` | producer             | captureCheckpoint 快照                | task.metadata + boundary msg + enqueue summary job |
| `generateRoundSummary`       | producer(后台 5-30s) | round messages                        | assistant_message.compression + 沙箱 .md           |

**关键观察**:

- `prepareRoundMessages` 纯消费,**不写任何持久化**,只读 DB + checkpoint 决策 prefix 形态。这是"重建 prefix"的本质
- `stepCompactor.apply` 双角色:replay 历史(消费)+ 必要时新增(产出到内存),由 `finalizeRound` 收尾时序列化到 DB
- `onToolCallFinish` 在 hot path 但只写内存,**不直接 DB IO**

### 三层时间尺度(按频率)

| 尺度    | 入口                   | 频率               | 决策范围                        |
| ------- | ---------------------- | ------------------ | ------------------------------- |
| 跨 tool | `onToolCallFinish`     | 每 tool 一次       | C1 dedup + C2 单 tool LLM 预压  |
| 跨 step | `stepCompactor.apply`  | 每 LLM 调用前 N 次 | replay + 必要时 Ct/Cr/D1        |
| 跨轮    | `prepareRoundMessages` | R\_{n+1} 起手一次  | 每个已结束 round 的 prefix 形态 |

附加(非 hot path):`finalizeRound` 收尾持久化 + `generateRoundSummary` 后台异步生成。

### 四类数据状态

| 数据                    | 位置 | 生命周期                                                                 |
| ----------------------- | ---- | ------------------------------------------------------------------------ |
| `messages`              | DB   | 追加,raw 永不重写                                                        |
| `compactionMap`         | DB   | 追加,异步填充(后台 generateRoundSummary 5-30s)                           |
| `task.metadata`         | DB   | 每轮覆盖(`lastStepTotalTokens` / `inProgressRound` / `lastRoundToolMap`) |
| `stepCompactor.toolMap` | 内存 | round 内生灭                                                             |

**关键不变量**:**跨轮不靠任何内存对象**。R_n 末的内存 toolMap GC,**没有可"恢复"的状态机**。跨轮信息全靠 DB 三层持久化。

### 重建 vs 恢复 —— 两种续接语义

跨边界续接有两种语义,**区分核心是 Cr 是否可能接管 Ct**:

| 场景                             | 持久化 vs 内存态                                                                              | 语义                         | 字段                               |
| -------------------------------- | --------------------------------------------------------------------------------------------- | ---------------------------- | ---------------------------------- |
| HITL pause / resume(同 round 内) | **完全对齐** —— pause 前 toolMap 全部序列化,resume byte-identical 重建                        | **完全恢复**(restore)        | `inProgressRound.toolCompactions`  |
| 跨轮 R*n → R*{n+1}               | **大部分对齐 + 一种可能的替换** —— R*n 末 toolMap 持久化,但 Cr 可能在 R*{n+1} 起手 ready 接管 | **重建 + 可能继承**(rebuild) | `lastRoundToolMap.toolCompactions` |

**HITL 时 Cr 不可能 ready**(R_n 还没结束,`generateRoundSummary`
未 enqueue)→ 完全恢复。**跨轮时 Cr 可能 ready**(R_n 已结束,后台 5-30s 可能跑完)→ 重建有 Cr 接管 Ct 的可能性。

**两个字段 `toolCompactions` 数据格式相同**(都是 `Record<toolCallId, ToolUIPart>`),互斥写入。`createStepCompactor`
seed 优先级:`inProgressRound`(HITL,最高)> `lastRoundToolMap`(跨轮 Cr 未 ready)> `undefined`。

完整对比表 + 论证见 marketing doc 的 § 整体执行模型 → "重建 vs 恢复"。

### 跨轮 5 步("rebuild")

```
1. 加载 DB 三份产物(messages / compactionMap / task.metadata)
2. 推算 effectiveLastRoundToolMap(Cr ready 时丢弃)
3. buildResult 第一次(对每 round 按数据源决定形态)
4. estimateTokens 双轨 max
5. 超 trigger? 才 applyCompressionPolicy + 重新 build
```

详细 5 步、数据源决策表、跨 step 对称模式见 marketing doc。本 walkthrough 后续章节(§0-§12)集中在 Path
A 决策的论证 + 实施。

---

## 0. 起点 — 当前代码事实(必须先 align)

读完代码后,事实层面这些是确定的:

### 0.1 执行入口与时机

| 时机           | 函数                                                               | 行为                                                                                                                                        |
| -------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Round 起手     | `prepareRoundMessages(messages, compactionMap, deps, checkpoint?)` | 派生 `modelMessages` + `roundReplacements`(Cr 候选池)+ `setupCompactedRounds`(给收尾写 boundary 用)                                         |
| 每个 tool 完成 | `onToolCallFinish` 钩子                                            | C1 resource dedup → C2 Ct LLM 预压(超 `PRECOMPACT_TRIGGER=2500` 才调),写 `stepCompactor.toolMap`(内存)                                      |
| 每个 step 前   | `stepCompactor.apply`                                              | Phase R replay → budget check → Phase 3 Ct → Phase 4 Cr → Phase 4.5 Cr K_RECENT → Phase 5 D1 → Phase 6 D2 throw                             |
| Round 收尾     | `finalizeRound`                                                    | upsertAssistantMessage → `appendCompactBoundary`(若 `newBoundary != null`)→ updateTaskMetadata → enqueue `compaction.summary` job(**异步**) |
| 后台           | `generateRoundSummary`                                             | 调压缩 LLM(5-30s)产 `MessageCompaction` 写 `assistant_message.compression`                                                                  |

### 0.2 跨轮持久化字段

- `task_message` 中 `role="meta"` 的 `compact_boundary` 消息 — **boundary metadata** =
  round 层压缩态(`rounds[] = { assistantId, status: "summary" \| "dropped" }`)
- `assistant_message.compression`(jsonb 列)—
  `MessageCompaction = { roundSummary, originalTokens, summaryTokens, offloadPath }`(round 内容的压缩产物)
- `task.metadata.lastStepTotalTokens` — 上一步实测 totalTokens(token 估算锚点)
- `task.metadata.inProgressRound`(仅 HITL pause 期间)— 序列化的 toolMap + activatedExtraRounds

### 0.3 跨轮**不**持久化的

- **`stepCompactor.toolMap`**(round 内压缩好的 ToolUIPart 内存 Map)— round 自然完成时**丢失**
- 沙箱 `{toolCallId}.json` raw 文件**留下**但**不参与 replay**,只供 agent `read_file` 主动回收

---

## 1. 场景 R_1 — 首轮(从零开始)

### 1.1 起手 — prepareRoundMessages

```
输入:
  messages = [U_1]  (用户第一条消息)
  compactionMap = empty (任何 round 都还没 MessageCompaction)
  checkpoint = EMPTY_COMPACTION_CHECKPOINT  (lastStepTotalTokens = undefined)

处理:
  findLastCompactBoundary → null
  splitRoundsAndTail → rounds=[], tail=[U_1]
  inputTokens = estimateTokens(messages)  (粗估,因为 lastStepTotalTokens 缺)
  deriveFromBoundary → []  (rounds 数组本身为空)
  applyCompressionPolicy → 不触发(rounds 为空)

输出:
  modelMessages = [U_1]
  roundReplacements = []  ← 关键:Cr 池为空
  setupCompactedRounds = { summarized: [], dropped: [] }
```

**含义**:R_1 起手时 **Cr 池为空** —— 因为 prefix 没有任何已结束 round 可压。这是设计上必然的。

### 1.2 R_1 step loop

每个 step:

```
prepareStep callback
  → stepCompactor.apply
       Phase 0: 早路径
         - 若 toolMap 空 + appliedCount=0 + currentTokens < trigger → 直接 raw 透传
       Phase R: replay
         - applyToolRestoration(ui, toolMap)  ← R_1 内积累的 Ct 在此套用
         - applyRoundReplacements(ui, [], 0)  ← roundReplacements 空,no-op
       Phase 2: budget check
         - if currentTokens < trigger → 提前返回
       Phase 3 Ct: compactTools(uiPending, ...)
         - 扫 uiPending 内未压的大 tool,调 compactor LLM → 写 toolMap
       Phase 4 Cr: roundReplacements 空 → skip
       Phase 4.5 Cr K_RECENT: 同样 skip
       Phase 5 D1: 仍超 → drop oldest tool → placeholder 写 toolMap
       Phase 6 D2: 仍超 → throw ContextLengthError

tool 调用 → onToolCallFinish
  → applySupersession(toolMap, ...)  (C1 resource dedup)
  → 若 tokens > PRECOMPACT_TRIGGER 且 toolMap 无该 entry → 调 compactor LLM,写 toolMap

onStepFinish
  → context.lastStepTotalTokens = step.usage.totalTokens  ← 持续更新
```

**关键观察**:

- R_1 内的所有压缩都是 **Ct(工具级)+ D1(drop tool)**。**Cr 永远不会在 R_1 内触发**。
- toolMap 累积所有 Ct 压缩态。
- `lastStepTotalTokens` 每步覆盖,最后一步的值是 R_1 末态 token 数(**含 R_1 内的 Ct 压缩**)。

### 1.3 R_1 收尾

```
stream onFinish
  → captureCheckpoint()
       buildNewBoundary:
         setupCompactedRounds = { summarized: [], dropped: [] }  (本轮 setup 没压)
         stepCompactor.activatedRoundReplacements = []  (Cr 没激活)
         prevBoundary = null
         currentCount = 0 + 0 + 0 = 0
         prevCount = 0
         currentCount > prevCount? false → newBoundary = null  ← R_1 不写 boundary

  → finalizeRound:
       upsertAssistantMessage → DB ← A_1 (raw, with all R_1 tool calls)
       newBoundary == null → 不写 boundary message
       updateTaskMetadata:
         lastStepTotalTokens = ... (R_1 末实测)
         inProgressRound = undefined (R_1 自然完成清空)

  → enqueue compaction.summary job (async)
       → generateRoundSummary(R_1)  (在后台,5-30s)
            → 写 A_1.compression = MessageCompaction(roundSummary + offloadPath + tokens)
```

**关键观察 — R_1 收尾后的状态**:

| 字段                                | R_1 收尾时                      | 后台 job 跑完后 |
| ----------------------------------- | ------------------------------- | --------------- |
| `task_message` boundary             | 没写(本轮无 round 级压缩)       | 还是没写        |
| `A_1.compression`                   | **null**(后台未完成)            | 有 RoundSummary |
| `task.metadata.lastStepTotalTokens` | 写(R_1 末实测,**压缩态尺寸**)   | 不变            |
| `task.metadata.inProgressRound`     | 已清空                          | 不变            |
| `toolMap`(内存)                     | **丢失**(stepCompactor 闭包 GC) | 不变            |
| 沙箱 `{toolCallId}.json` × N        | 留(异步写)                      | 留              |
| DB 中 `A_1.parts`                   | **raw**(toolMap 是内存,没写 DB) | 不变            |

**两个数字的偏差是 1.5 节的核心**:`lastStepTotalTokens` 反映**压缩态**,`A_1.parts` 是 **raw**。两者**不一致**。

---

## 1.5 Token 估算偏差 —— 即使没 race 也存在

这是个比 race 更**根本**的问题。先讲清楚,后面 race 分析才完整。

### 1.5.1 问题来源

R_1 内有 Ct 压缩时:

```
R_1 末态(LLM 实际看到):
   prefix = U_1 (12K) + A_1_compacted (65K)  ← Ct 压过的
   step.usage.totalTokens = 80K               ← LLM 实测 input
   写入: task.metadata.lastStepTotalTokens = 80K

R_1 持久化产物:
   DB task_message[A_1].parts = RAW tool calls (100K)  ← Ct 在内存,DB 存原始
   DB task.metadata.lastStepTotalTokens = 80K           ← 压缩态尺寸
```

**这两个数字不对齐**:80K 是压缩态实测,100K 是 DB 中 raw 的真实尺寸。

### 1.5.2 R_2 起手 inputTokens 算错

`prepareRoundMessages` 当前公式(`orchestrator.ts:142-143`):

```ts
const inputTokens =
  lastStepTotalTokens != null ? lastStepTotalTokens + estimateTokens(tailMsg) : estimateTokens(messages);
```

R_2 起手:

- `lastStepTotalTokens = 80K`(R_1 末压缩态)
- `tailMsg = [U_2]`(3K)
- **算出 inputTokens = 83K**

但**实际 prefix**(只看 messages):

- `messages = [U_1 (12K), A_1_raw (100K), U_2 (3K)]`
- 真实总 tokens ≈ **115K**

→ **低估 32K**。

### 1.5.3 后果链

```
inputTokens = 83K  <  trigger = 137K
  → applyCompressionPolicy 不触发
  → R_1 进 prefix 仍 raw
  → 实际 modelMessages = 115K(prefix)+ 后续 step 产出

→ 进 step loop:
    Phase 2 budget check 用 estimateCurrentStepInputTokens(replayedModel, ...) 实测
       这里能发现真 prefix 115K + 当前 step 工具产出 = 可能超 trigger
    Phase 3 Ct: 只能压 uiPending(prefix 之后),无法压 prefix 内 R_1 的 raw tool
    Phase 4 Cr: roundReplacements 池里若有 R_1 的 RoundSummary(race A),能激活
       但 race B(后台没完成)→ roundReplacements 池缺 R_1 → skip
    Phase 5 D1: uiPending 内 drop,仍动不到 prefix
    Phase 6 D2: throw
```

### 1.5.4 这就是 race 子场景 B/C 失败的**根本原因**

R_1 → R_2 race 时,以下三件事同时坏:

| 问题                          | 原因                                                         |
| ----------------------------- | ------------------------------------------------------------ |
| inputTokens 低估 32K          | `lastStepTotalTokens` 反映压缩态,但 DB 中 `A_1.parts` 是 raw |
| applyCompressionPolicy 不触发 | 低估导致 inputTokens < trigger                               |
| stepCompactor 内无法事后救场  | prefix 锁定,Ct/D1 只能动 uiPending                           |

**核心问题**:**lastStepTotalTokens 跟 DB 中的 A_1.parts 是两个不同语义的 token 计数,但 prepareRoundMessages 把它们当一致用**。

---

## 2. 场景 R_1 → R_2 过渡 — Race Condition

用户在 R_1 完成后**立即发送 U_2**(典型场景:用户连续提问)。R_2 起手时 `generateRoundSummary` 的状态有 3 种 race 子场景:

### 2.1 Race 子场景 A — RoundSummary 已就绪

`generateRoundSummary` 已经跑完(任务很轻 / 用户输入有延迟)。

```
R_2 起手 loadAllMessages →
  messages = [U_1, A_1, U_2]
  compactionMap = { A_1.id → MessageCompaction(R_1 summary) }
  checkpoint.lastStepTotalTokens = R_1 末实测

prepareRoundMessages:
  findLastCompactBoundary → null  (R_1 没写 boundary)
  splitRoundsAndTail → rounds=[R_1={U_1,A_1}], tail=[U_2]
  deriveFromBoundary → [raw]  (R_1 默认 raw,没 boundary 指定状态)
  inputTokens = lastStepTotalTokens + estimateTokens([U_2])
    ⚠ lastStepTotalTokens 是 R_1 末态 (含 Ct 压缩) 数值,
      但 messages 里 R_1.A_1 是 raw (DB 存原始) →
      预估值 < 实际 raw 形态。低估。

  if inputTokens > trigger:
    applyCompressionPolicy:
      Phase 1: rounds[0] = R_1 → raw → summary
        c = compactionMap.get(A_1.id) → MessageCompaction(R_1 summary)
        c.summaryTokens 存在 → status[0] = "summary" ✓

buildResult: R_1 进 prefix 时被 RoundSummary UIMessage 替换
```

**结果**:R_2 起手能成功用 Cr 把 R_1 折叠。✓ **理想路径**。

### 2.2 Race 子场景 B — RoundSummary 进行中(后台正跑)

```
loadAllMessages →
  compactionMap = { A_1.id → null }  ← 没 ready

prepareRoundMessages:
  applyCompressionPolicy Phase 1:
    rounds[0] = R_1 → raw → ???
      c = compactionMap.get(A_1.id) → undefined
      c?.summaryTokens 缺 → skip (不能转 summary)
      status[0] 保持 raw
```

**结果**:R_1 进 prefix 仍是 **raw**(含 R_1 的所有 tool calls 的原始 input/output)。

**但是** 这是 inputTokens 估算的偏差:

- `lastStepTotalTokens` 反映 R_1 末时的 **toolMap 压缩态**(假设 R_1 内 Ct 压过)
- DB 里的 A_1.parts 是 **raw**(toolMap 内存写没存 DB)
- → R_2 起手 prefix 比 `lastStepTotalTokens` 预估**更大**(可能差几十 K)

如果 R_2 起手 token 超 trigger 但没法 Cr(R_1 没 RoundSummary),会发生:

1. Phase 1: `applyCompressionPolicy` 想转 R_1 为 summary,失败(无 MessageCompaction)→ skip
2. Phase 2 dropped: 同样依赖 MessageCompaction → skip
3. buildResult: R_1 进 prefix 仍 raw
4. Round step loop:
   - stepCompactor.apply Phase R: roundReplacements 空,no-op
   - Phase 3 Ct: uiPending 是 `[U_2]` + 后续 step 产物,**R_1 内的 tool 不在 uiPending(prefix 之内)**→
     Ct 无法压 R_1 内的 tool
   - Phase 4 Cr: roundReplacements 空 → skip
   - Phase 5 D1: 同 Ct 局限,uiPending 内可能没东西可 drop
   - Phase 6 D2: **throw**

**结果**:**潜在 ContextLengthError** ⚠ — 如果 R_1 内含大量 raw tool 数据 + R_2 起手即超 trigger。

### 2.3 Race 子场景 C — RoundSummary 跑失败

`generateRoundSummary` 返回 null(LLM 调用失败 / 网络问题)。

```
compactionMap = { A_1.id → null }  ← 永远不会 ready
```

跟子场景 B 完全一样,但**永远不会自愈**。每次 R_2 / R_3 / ... 都重复同样的失败路径。

---

## 3. 当前代码的根本问题

子场景 B + C 暴露:

**`prepareRoundMessages` 当前路径假设 `MessageCompaction` 一定能拿到(后台 job 一定跑完)。这个假设在 race
condition 下 false,导致 R_1 内的压缩状态在 R_2 起手时**完全丢失**(toolMap 跨轮清,RoundSummary 还没生成)。**

这跟你的观察一致:**"上一轮是有 Ct 压缩的,如果不恢复就要预计算 tokens 然后 Cr 开始,但 Cr 也是后台进行的,这个时候可能还没有生成,就要沿用上一 loop 的 Ct 来处理"**。

---

## 4. 你提议方案的预演 — 跨轮沿用 toolMap

把 `stepCompactor.toolMap` 在 round 收尾时持久化(到 `task.metadata.lastRoundToolMap`),R_2 起手时**两个层面**都要 seed:

### 4.1 prepareRoundMessages 层(修 token 估算 + prefix 形态)

```
R_2 起手 prepareRoundMessages:

  ① 加载 lastRoundToolMap 到 deps:
       deps.lastRoundToolMap = task.metadata.lastRoundToolMap?.toolCompactions

  ② findLastCompactBoundary + deriveFromBoundary (现有逻辑,不变)

  ③ 构造 prefix UIMessage[] 时,套用 toolMap:
       对每个 raw round (R_1 在内),若 round.assistant.id 在 toolMap 内有 entry,
       用 toolMap[toolCallId] 替换 raw assistant.parts 中对应 tool part
       → A_1 进 prefix 时是 **压缩态**,跟 lastStepTotalTokens 对齐

  ④ inputTokens 估算:
       直接 estimateTokens(modelMessages) 而不是 lastStepTotalTokens + tail
       因为 modelMessages 已经是套用 toolMap 后的形态
       → 估算准确(80K + 3K + system + tools = 实际值)

  ⑤ applyCompressionPolicy(if > trigger):
       现有逻辑,但准确的 inputTokens 让它正确触发
       race A: 可激活 R_1 RoundSummary → 进一步压
       race B: 无 RoundSummary,但 R_1 已是压缩态进 prefix,可能根本不超 trigger
```

### 4.2 stepCompactor 层(保留 R_1 内 Ct 在 step replay)

```
R_2 createStepCompactor:

  if compactionMap[R_1].RoundSummary ready:   ← race A
    使用 RoundSummary 通过 Cr 路径替换 R_1 整 round
    lastRoundToolMap 不再需要(R_1 整轮已折叠为 summary)
    seed inProgressRound = undefined

  else:                                          ← race B / C
    seed inProgressRound 形态的对象给 stepCompactor:
       toolCompactions = lastRoundToolMap.toolCompactions  ← R_1 内的 Ct
       activatedExtraRounds = 0
    → stepCompactor.toolMap 包含 R_1 的 Ct entries
    → Phase R replay 时套用 R_1 内 tool 的压缩形态
    → 后续 R_2 内新 tool 完成,onToolCallFinish 还能继续往 toolMap 写
```

### 4.3 失效时机

- R_2 收尾时:
  - 如果 compactionMap[R_1].RoundSummary **现在 ready**(R_2 期间后台跑完了)→ **删**
    `lastRoundToolMap`(R_3 起手 Cr 能 cover R_1)
  - 如果仍 not ready → **保留** `lastRoundToolMap`,继续给 R_3 用
- R_2 收尾时把 R_2 自己的 toolMap 写为新的 `lastRoundToolMap`(覆盖 R_1 的)

### 4.4 收益 + 代价

**收益**:

- inputTokens 估算修正:R_1 内 Ct 压缩在 R_2 起手算 token 时**实际套用**,与 `lastStepTotalTokens` 对齐
- race B/C 不再 throw:R_2 内 R_1 的 tool 形态是压缩态,占空间小
- race A 时 RoundSummary 仍走 Cr,toolMap 自然丢弃(Cr 折叠整 round,toolMap 失效)

**代价**:

- 持久化 ~50K toolMap 数据(粗估)
- TaskMetadata 加一个字段

**关键判断**:之前 `compaction-redesign-v2.md` 说"跨轮不投入 cache,5min TTL 过期" —— 那讲的是
**cache 写入的 ROI**,**不是反对持久化 toolMap**。持久化 toolMap 的价值不是 cache 复用,**是 token 估算的正确性 + race
fallback**。两个判断不冲突。

---

## 5. 方案候选(决策记录)

讨论过的五条路,留此作为后续 revisit 的参照。**最终采纳 A**,§6 后详细展开。

| 方案                             | 思路                                                     | 否决理由                                      |
| -------------------------------- | -------------------------------------------------------- | --------------------------------------------- |
| **A · 继承 toolMap**             | R*n 末持久化 toolMap → R*{n+1} 起手 seed,Cr ready 时丢弃 | **已采纳**                                    |
| B · 同步生成 RoundSummary        | finalizeRound 阻塞等 LLM 完成                            | R_1 用户可见完成时间 + 5-30s,体验差           |
| C · R_2 起手阻塞等               | prepareRoundMessages 前 await 后台 job                   | 同 B,延迟点更难解释("我刚发完消息,为啥卡住?") |
| D · 双模式                       | A + 短超时等待 + fallback A                              | 复杂度高,A 已涵盖 fallback 需求               |
| E · 改 stepCompactor 能动 prefix | 让 stepCompactor 在 step loop 内压上轮 raw tool          | 需要破坏 stepCompactor 的 prefix 不变量,大改  |

---

## 6. 最终决定 — 方案 A(继承 toolMap)

### 6.1 决定本身

**`task.metadata.lastRoundToolMap` 持久化最近一轮的 toolMap**。R\_{n+1} 起手 `prepareRoundMessages`:

- `compactionMap[R_n].roundSummary` ready → **走 Cr**,丢弃 `lastRoundToolMap`
- 没 ready → **走 Ct**(套用 toolMap 到 prefix)
- R\_{n+1} 内**不切换**(本轮锁定起手时的决定;cache stability 优先)

R\_{n+1} 收尾时:

- 若**本轮**(R\_{n+1})的 RoundSummary 立即 ready → `lastRoundToolMap = null`
- 否则 → `lastRoundToolMap = R_{n+1}.toolMap`(覆盖 R_n 的)

### 6.2 决定理由 — 三层

**理由 1:不继承会击穿保护层 + 丢失最新信息**

R_n 是当前对话中**最新最重要**的一轮 —— 用户刚发的指令、agent 刚抓到的事实、刚读完的关键文件。

如果不继承,race B/C 下 R\_{n+1} 起手:

```
inputTokens > trigger
  → Cr(R_n) 没数据(RoundSummary not ready)
  → C4 K_RECENT 降级 → R_n 失去保护
  → 仍没 Cr → 唯一可选 D1
  → R_n 整轮 [ROUND DROPPED] placeholder
  → 用户的最新指令 / agent 刚抓的事实 = 100% 丢失
```

C5 D1 在 R_n 上击穿 =
**agent 失忆刚发生的事**。这个失败模式比"老 round 被 drop"恶劣得多 —— 后者用户已不在意,前者用户**正在追问**。

继承的话:R_n 仍以 Ct 压缩态进 prefix,**推理链 + tool 摘要保留**,只是 tool
output 详情从 raw 降为摘要。信息**质量降级**,不是**丢失**。

**理由 2:token 估算偏差的根本修复**

§1.5 已展开 —— `lastStepTotalTokens`(压缩态)和 DB 中
`A_n.parts`(raw)语义不一致,继承 toolMap 后两者重新对齐(套用 toolMap 后 prefix 形态 = 压缩态 = `lastStepTotalTokens`
反映的形态)。

**理由 3:零延迟,代价小**

R\_{n+1} 起手延迟 < 100ms(读 DB metadata)vs 同步等 RoundSummary 5-30s(方案 B/C)。代价仅是 TaskMetadata 加一个 ~30K
JSON 字段,**已经在项目现有模式内** —— `task.metadata.inProgressRound` 已经是"跨 HITL
pause 序列化内存态"先例,`lastRoundToolMap` 是同模式扩展。

### 6.3 拒绝的 trade-off

下面这两个曾经反对过 A,**澄清记入**避免后续 revisit 时被同样的论点拐弯:

- "跨轮不投入 cache,因为 5min TTL 过期" —— 这讲的是
  **cache 写入 ROI**,不是反对持久化。持久化 toolMap 的价值**不是 cache 复用,是 token 估算正确性 + race fallback**。
- "Path B 架构更清洁(每轮独立状态机,不跨轮耦合)" —— 清洁度的代价是上面理由 1 的信息丢失,**不值**。

---

## 7. Ct 与 Cr 的替换规则(核心不变量)

继承后必须明确:同时存在 `toolMap[R_n]`(Ct)和 `compactionMap[R_n].roundSummary`(Cr)时,prefix 怎么构造?

### 7.1 Ct 和 Cr 不组合,是择一替换

它们是 R_n.A_n 这条 assistant message 的**两种替换载体**,只能择一:

| 替换   | 作用粒度  | 改的字段                                                   |
| ------ | --------- | ---------------------------------------------------------- |
| **Ct** | per-tool  | `A_n.parts[i].output`(单个 ToolUIPart.output)              |
| **Cr** | per-round | `A_n.parts`(整条 assistant.parts 全替换为 single TextPart) |

**Cr 一旦应用,A_n 内所有 `toolCallId` 在新 prefix 里都不存在了** → toolMap entry **自然作废**(key 失配)。

### 7.2 替换时机 — R\_{n+1} 起手 one-shot

**触发点**:`prepareRoundMessages` 起手,**单点决策**:

```
R_{n+1} prepareRoundMessages:
  for each round R_i in prefix:
    if compactionMap[R_i.A_i].roundSummary ready:
      A_i.parts = [TextPart(roundSummary)]          ← Cr 接管
      // toolMap[R_i.*] 自动失效(key 不存在)
    elif lastRoundToolMap.assistantId == R_i.A_i.id:
      A_i.parts[j].output = toolMap[toolCallId_j]   ← Ct 逐个替换
      // A_i.parts 结构保留(模型仍看到自己调过哪些 tool)
    else:
      raw 进 prefix

  inputTokens = estimateTokens(modelMessages)       ← 套用后估算,准确
```

### 7.3 R\_{n+1} 内不再切换

**即使** R\_{n+1} 第 5 个 step 时后台 Cr job 跑完了,**本轮坚持起手时的决定**。

理由:中途切 prefix 字节流会让 prompt cache **整段失效**(cache key =
prefix 字节流),损失大于"用更好压缩"的收益。下一轮 R\_{n+2} 起手再重新决策。

### 7.4 优先级 — Cr ready 时优先 Cr

Cr 信息密度更全 —— 包含 round-level reasoning + tool I/O 概述;Ct 只压 tool output。两者都 ready 时 Cr 是更优选择。

**例外**:无。框架信任 RoundSummary 文本质量(质量判断由 generateRoundSummary 内部 LLM 负责),不在替换层做二次裁决。

### 7.5 不变量总结(给后续优化做边界)

1. **prefix 字节流跨 step 稳定**(本轮内不切换替换载体)
2. **替换择一**(Ct 和 Cr 不会同时作用于同一个 A_i)
3. **toolMap 总反映"最近一轮且 Cr 未 ready"的 Ct 状态**(详见 §8)
4. **prepareRoundMessages 是唯一的替换决策点**(stepCompactor 不再决定 R_n 是 Ct 还是 Cr,只 replay 已决定的形态)

---

## 8. lastRoundToolMap 生命周期

围绕 §7 不变量 3 展开 —— `lastRoundToolMap` 永远只装"最近一轮且其 RoundSummary 仍未 ready"的 toolMap。

### 8.1 状态机

```
                       R_{n+1} 收尾
                  ┌──────────────────────────────┐
                  │                              │
                  ▼                              │
┌────────────────────────────┐                   │
│  null / 空                  │                  │
│  (R_n 内没 Ct,             │                  │
│   或 R_n 的 Cr 已 ready)    │                  │
└────────────────────────────┘                   │
            │                                    │
            │ R_{n+1} 收尾                       │
            │ + 本轮有 Ct                        │
            │ + 本轮 Cr not ready                │
            ▼                                    │
┌─────────────────────────────┐                  │
│  装 R_{n+1} 的 toolMap       │ ─────────────────┘
│  + assistantId = A_{n+1}.id │
└─────────────────────────────┘
            │
            │ R_{n+2} 起手 + Cr(R_{n+1}) now ready
            ▼
        清空 → null
```

### 8.2 finalizeRound 写入规则

```ts
const summaryReady = generateRoundSummary 本轮同步完成?(几乎永远 false,但留判断)

if (toolMap.size > 0 && !summaryReady) {
  metadata.lastRoundToolMap = {
    assistantId: aiMessage.id,
    toolCompactions: stepCompactor.serializedToolCompactions,
  };
} else {
  delete metadata.lastRoundToolMap;
}
```

### 8.3 R\_{n+1} 起手清理规则

```ts
// 检查上一轮的 Cr 是否在本轮起手时已 ready
if (lastRoundToolMap && compactionMap[lastRoundToolMap.assistantId]?.roundSummary) {
  // Cr 接管了,toolMap 不再需要
  delete metadata.lastRoundToolMap;
  seed = undefined; // 不传给 stepCompactor
} else if (lastRoundToolMap) {
  // Cr 还没好,继续用 toolMap
  seed = { toolCompactions: lastRoundToolMap.toolCompactions, activatedExtraRounds: 0 };
}
```

### 8.4 多轮累积处理

R_1 → R_2 → R_3 连续提问 + 后台都没跑完的边缘场景:

- **只保留最近一轮的 toolMap**(覆盖 R_1 的)
- 更老的 R_1 仍 raw 进 prefix → 走 Cr 替换(若 R_1 Cr 也 ready)或 D1(若都没 ready)
- 这意味着 R_3 起手时如果连 R_1 也没 Cr → R_1 走 D1,**但 R_1 已经不是最新轮**,信息重要性递减,可接受

**实际频率**:连续 3 轮 race 极端罕见(<1%),95% case 最近一轮 fallback 足够。

### 8.5 HITL pause 与 lastRoundToolMap 的并存

`task.metadata.inProgressRound` 和 `lastRoundToolMap` **互斥**:

- HITL pause 期间:R*n 还没结束 → `inProgressRound` 有,`lastRoundToolMap` 是 R*{n-1} 留下的或 null
- R_n 自然完成:`inProgressRound = undefined`,`lastRoundToolMap` 用 R_n 的 toolMap 覆盖

两个字段不会**同时指向同一个 round**。

---

## 9. 实施清单

按改动顺序,每条独立可验证。

### 9.1 类型扩展(`@zapvol/common`)

`packages/common/src/types/task.ts` — `TaskMetadata` 加字段:

```ts
lastRoundToolMap?: {
  assistantId: string;
  toolCompactions: Record<string, unknown>;  // ToolUIPart map,serializable
};
```

Schema 同步:`packages/common/src/schemas/task.ts`。

### 9.2 token 估算公式修正(`prepareRoundMessages`)

`packages/backend/src/agent/compaction/orchestrator.ts:142-143`:

**改前**:

```ts
const inputTokens =
  lastStepTotalTokens != null ? lastStepTotalTokens + estimateTokens(tailMsg) : estimateTokens(messages);
```

**改后**(套用 toolMap 后基于 modelMessages 估算):

```ts
// 套用 lastRoundToolMap 到 messages prefix → modelMessages 已是压缩态
const inputTokens = estimateTokens(modelMessages);
```

(`lastStepTotalTokens` 仍保留作 step-level 参考,跨轮不再用)

### 9.3 prefix 构造时套用 toolMap

`prepareRoundMessages` 内,buildResult 前:

```ts
if (deps.lastRoundToolMap && /* Cr 没接管该 round */) {
  applyToolRestoration(prefix, deps.lastRoundToolMap.toolCompactions);
}
```

`applyToolRestoration` 已存在(stepCompactor 用),抽出为独立函数复用。

### 9.4 finalizeRound 写入

`packages/backend/src/agent/run-agent-loop.ts` 内的 `buildNewBoundary` 旁,加 `buildLastRoundToolMap`:

```ts
const lastRoundToolMap = stepCompactor.toolMap.size > 0
  ? {
      assistantId: aiMessage.id,
      toolCompactions: serializeToolMap(stepCompactor.toolMap),
    }
  : undefined;

// 在 updateTaskMetadata 调用里:
metadata: {
  ...prev,
  lastStepTotalTokens,
  lastRoundToolMap,  // 显式赋值(可能是 undefined → 清空)
}
```

### 9.5 R\_{n+1} 起手读 + 失效清理

在 task 流程入口(load metadata 后):

```ts
const { lastRoundToolMap } = task.metadata;
const lastRoundCrReady = lastRoundToolMap && compactionMap.get(lastRoundToolMap.assistantId)?.summaryTokens != null;

const effectiveLastRoundToolMap = lastRoundCrReady ? undefined : lastRoundToolMap;
// 传给 prepareRoundMessages 和 createStepCompactor

// 若 Cr 接管,本次 finalizeRound 时新 metadata.lastRoundToolMap 会是
// R_{n+1} 自己的 toolMap(覆盖) 或 undefined(自然清理)
```

### 9.6 createStepCompactor seed 优先级

`run-agent-loop.ts` 内:

```ts
let seed: StepCompactorSeed | undefined;
if (checkpoint.inProgressRound) {
  // HITL resume 优先级最高
  seed = checkpoint.inProgressRound;
} else if (effectiveLastRoundToolMap) {
  // 跨轮 Ct 继承
  seed = {
    toolCompactions: effectiveLastRoundToolMap.toolCompactions,
    activatedExtraRounds: 0,
  };
}
```

### 9.7 ~~Phase 3 / Phase 4 顺序~~(撤销 — 见 §12.13)

原计划:`step-compactor.ts` 内 `stepCompactor.apply` 把 Phase 3 Ct ↔ Phase 4 Cr 对调,理由是"Cr 是 O(1),Ct 是 LLM 调用"。

**撤销决定**:落地实施过程中重新审视后判断 ROI 视角下对调反而劣化 — 详见 §12.13。结论是 prepareRoundMessages 层和 step-compactor 层的"Cr 优先"决策维度不同,不应机械对齐。

保留代码现状:`step-compactor.ts` 内 `stepCompactor.apply` 顺序 =
`Phase 3 Ct → Phase 4 Cr (C3) → Phase 4.5 Cr (C4) → Phase 5 D1 → Phase 6 D2`。

---

## 10. 不变量清单(后续优化参照)

后续做压缩优化时,这些不变量先看一遍 —— 任何方案破坏其中之一就要重新论证。

1. **prefix 字节流跨 step 稳定** —— 本轮内不切换替换载体
2. **Ct / Cr 替换择一** —— 不组合
3. **lastRoundToolMap 装最近一轮且 Cr 未 ready 的 Ct 状态** —— 多轮累积时只覆盖,不堆积
4. **prepareRoundMessages 是唯一替换决策点** —— stepCompactor 只 replay,不决策
5. **`lastStepTotalTokens` 跨 step 用,跨轮不用** —— 跨轮 token 估算走 `estimateTokens(modelMessages)`
6. **R_n 是 K_RECENT 默认保护范围内的最新轮** ——
   C4 降级保护时,**继承 toolMap 是信息保留的最后防线**,没了它 D1 会直接削掉用户最新指令
7. **inProgressRound 与 lastRoundToolMap 互斥** —— 同一个 round 不会同时在两个字段
8. **toolMap 内的 toolCallId 必须存在于 prefix 中的某个 ToolUIPart** —— 否则 entry 是 dead key,清理时机见 §8
9. **step-compactor 内 Ct 在 Cr 前** ——
   Cr 是有限池(roundReplacements,round 起手时一次性 build),Ct 是无限资源(toolMap)。先 Ct 让细粒度局部压缩 cover 单点超载,保 Cr 池给真正需要整轮折叠的场景。详见 §12.13。改这个顺序需先论证 ROI 翻转

---

## 11. 可观察性 + Open items

### 11.1 压缩审计层(已实现)

为运维 / 调优 / 监控,加了两张独立审计表 + admin API,**完全独立于 hot path**:

| 表                       | 用途                                                   |
| ------------------------ | ------------------------------------------------------ |
| `compaction_production`  | 记录压缩物生产事件(C2 / C1 / D1 / Cr)                  |
| `compaction_application` | 记录压缩物应用事件(setup phase / step-time activation) |

1:N 关系(一个 production 可被 N 次 application);Phase R replay 不单独记 application(延续而非新动作)。

**写入**:fire-and-forget `CompactionAuditService`
(`packages/backend/src/services/compaction-audit-service.ts`),**batched + graceful + safePromise**:

- caller `recordProduction` / `recordApplication` 同步返回(签名 `void`),push 到 in-memory buffer
- flush 触发:buffer 满 `FLUSH_BATCH_SIZE=50` 立即 / `FLUSH_INTERVAL_MS=200ms` 兜底 timer
- flush 用 `recordBatch` 单 statement 多 rows,减 10-50x DB roundtrip
- 并发用 `safePromise`(`@zapvol/common`)而非 `Promise.all`:一个表写挂不影响另一个 + 5s 超时防 PG 慢挂死
- 失败按表独立 log:`audit.{production,application}_flush_failed`,不重试(audit best-effort)
- Graceful shutdown:server bootstrap SIGTERM 调 `taskOrchestrator.shutdown()` → 内部
  `compactionAuditService.close()`(flush pending + 等 in-flight);worker.ts 同样调 `closeCompactionWorkerAudit()`

**查询**:

- `/api/admin/compaction/tasks/:taskId/history` —— production + application 完整列表
- `/api/admin/compaction/tasks/:taskId/metrics` —— 聚合指标
- `/api/admin/compaction/productions/:id/diff` —— 单 production 的 raw(沙箱读)vs compacted 对比

详细 schema + 典型 SQL 见 marketing doc § 压缩审计。

### 11.2 监控指标(已可查)

由审计层自然得到:

- **Path A race 介入频率**:`SELECT COUNT(*) FROM compaction_application WHERE application_type = 'setup_path_a_ct'`
- **race B 频率间接**:Path A 触发数 / 总轮数(R_n.Cr 未 ready 占比)
- **Ct vs Cr 触发分布**:`compaction_application` GROUP BY application_type
- **压缩物复用度**:`compaction_application` GROUP BY production_id

### 11.3 仍 Open

- **实际生产数据 baseline**:R*n → R*{n+1} 之间用户平均隔多久?后台 LLM 多久跑完?race B 频率多高?
  - 用 §11.1 审计表的实际数据回填,验证 §8.4 的"95% case 最近一轮 fallback 够用"假设
- **沙箱 raw 文件方案**(已否决,记录原因):让 stepCompactor 在 race 时从沙箱 read raw
  tool 重建 toolMap?— 关键路径多 N 个 LLM 调用,延迟不可接受
- **Phase 3 / Phase 4 顺序改动**(§9.7)— 已撤销,详见 §12.13
- **审计表保留策略**:暂无自动清理 job;长期生产环境需加 30 天 TTL + 大 compacted_data 截断逻辑

---

## 12. Token 估算的实际代码对比 + 改进路径

读完 `claude-code/` 实际代码后整理的对比与决策。后续优化 token 估算逻辑时,**先看这一节**避免被同样的论点反复说服。

### 12.1 两边核心估算公式 — 表面相同,语义本质不同

**Claude Code**(`claude-code/utils/tokens.ts:226-261`):

```ts
export function tokenCountWithEstimation(messages: readonly Message[]): number {
  let i = messages.length - 1;
  while (i >= 0) {
    const usage = getTokenUsage(messages[i]);
    if (usage) {
      // 回溯同 message.id 的并行 tool call splits
      // (streaming 把并行 tool call 拆成多条 assistant 记录,共享 message.id + usage)
      // ... walk back ...
      return getTokenCountFromUsage(usage) + roughTokenCountEstimationForMessages(messages.slice(i + 1));
    }
    i--;
  }
  return roughTokenCountEstimationForMessages(messages); // cold start fallback
}

// getTokenCountFromUsage = input + cache_creation + cache_read + output
```

**我们**(`packages/backend/src/agent/compaction/orchestrator.ts:142-143`):

```ts
const inputTokens =
  lastStepTotalTokens != null ? lastStepTotalTokens + estimateTokens(tailMsg) : estimateTokens(messages);
```

**结构等价**:都是"上次实测 + 之后新消息估算"。**但 Claude Code 永远对得上,我们永远对不上**
— 根因不在公式,在数据状态分离(详见 §1.5 + §12.4)。

### 12.2 Block 级估算颗粒度 — 差距最大的一点

**Claude Code**(`claude-code/services/tokenEstimation.ts:391-435`)按 block 类型分发:

```ts
function roughTokenCountEstimationForBlock(block) {
  if (block.type === "text") return roughTokenCountEstimation(block.text); // length/4
  if (block.type === "image") return 2000; // 固定,跳过 base64
  if (block.type === "document") return 2000; // 1MB PDF base64 → 325K 估算 vs ~2000 真实
  if (block.type === "tool_result") return roughTokenCountEstimationForContent(block.content); // 递归内层
  if (block.type === "tool_use") return roughTokenCountEstimation(block.name + jsonStringify(block.input ?? {}));
  if (block.type === "thinking") return roughTokenCountEstimation(block.thinking);
  if (block.type === "redacted_thinking") return roughTokenCountEstimation(block.data);
  return roughTokenCountEstimation(jsonStringify(block)); // 兜底
}
```

**JSON-aware 文件扩展**(`claude-code/services/tokenEstimation.ts:215-224`):

```ts
case 'json': case 'jsonl': case 'jsonc': return 2  // 密集 JSON 单字符 token 多
default: return 4
```

**我们**(`packages/backend/src/utils/token-utils.ts:135-143`)整体处理,不分 block:

```ts
export function estimateTokens(data: TokenEstimateInput): number {
  const imageCount = typeof data === "string" ? 0 : countImageParts(data);
  const stripped = imageCount > 0 ? stripBinaryData(data) : data;
  const text = typeof stripped === "string" ? stripped : JSON.stringify(stripped);
  const enc = getEncoder();
  const textTokens = enc ? enc.encode(text).length : Math.ceil(text.length / 4);
  return textTokens + imageCount * IMAGE_TOKEN_ESTIMATE; // 2000
}
```

**反讽对比表**:

| 维度                 | Claude Code                                         | 我们                                                 |
| -------------------- | --------------------------------------------------- | ---------------------------------------------------- |
| Tokenizer 真伪       | 假(纯 `length/bytesPerToken`)                       | 真(`js-tiktoken o200k_base`)                         |
| 但 tokenizer 准确度  | N/A                                                 | **GPT-4o 的 tokenizer 估算 Claude** — 跨模型分词差异 |
| Per-block 知识       | 有(image 2000 / tool_use 特殊 / JSON 文件 bpt=2)    | 无(整体 `JSON.stringify` 后过 tokenizer)             |
| 实际接近 Claude 计费 | 更接近(per-block 校准 + image 固定 + JSON 文件感知) | 不如 CC,`JSON.stringify` 一坨大括号会多算            |

**我们用了"更高级"的 tokenizer 但失去了 per-block 校准**。CC 用纯 char/4 启发但 case-by-case 调整。

### 12.3 已否决:精确 API 兜底

Claude Code 有两层精确兜底(`claude-code/services/tokenEstimation.ts:140-325`):

- `countMessagesTokensWithAPI` — 调 Anthropic `messages.countTokens` API
- `countTokensViaHaikuFallback` — Bedrock/Vertex 不支持 countTokens 时,用 Haiku `max_tokens=1` 调用拿 usage

**我们决定不引入,理由(避免后续 revisit 被同样论点说服)**:

1. **延迟** — countTokens API ~50-200ms,hot path 上 step-level / round-level 校验承受不起
2. **多 provider 不可移植** — 项目支持 OpenAI / DeepSeek / Anthropic /
   ...,countTokens 只覆盖 Anthropic,做适配器统一 = 大改
3. **成本** — 调用量随对话长度线性增长,生产规模上累积明显
4. **Desktop 离线场景** — sandbox 可能无外网

**关键论据 — Claude Code 自己在 hot
path 也不调精确 API**。`shouldAutoCompact`(`claude-code/services/compact/autoCompact.ts:225`)走的是
`tokenCountWithEstimation`(纯本地)。精确 API 只用于 `/context` 命令、测试、forked agent 场景 — **跟我们决定一致**。

### 12.4 数据状态一致性 — 我们的根 bug 不在估算精度

**Claude Code 的 microCompact 直接改 messages**(`claude-code/services/compact/microCompact.ts:483`):

```ts
return { ...block, content: TIME_BASED_MC_CLEARED_MESSAGE }; // '[Old tool result content cleared]'
```

**压缩后**:

- API 看到的:压缩后 messages
- usage 反映的:压缩后 messages
- `tokenCountWithEstimation` 读的:同一个 messages
- → **三者永远对齐**

**我们**:

- `toolMap`:内存(R_n 内 Ct 压缩态)
- DB `messages`:raw(toolMap 没写回)
- `lastStepTotalTokens`:压缩态 LLM 实测
- 跨轮公式:`lastStepTotalTokens + estimateTokens(tailMsg)` — **混用了压缩态数字和 raw messages 数字**
- 进 stepCompactor → 套用 toolMap 重建压缩态进 LLM
- → **三个状态版本,需要 stepCompactor runtime 拼接**

**§1.5 的 32K 偏差是这个架构决定的次级表现,不是 tokenizer 不准导致的**。Per-block 校准只能把"次级误差"从 20% 降到 5%,**"主级偏差"32K 必须靠 Path
A**(详见 §6-§9)。

### 12.5 阈值 buffer 设计差异

| 阈值              | Claude Code                                                     | 我们                                   |
| ----------------- | --------------------------------------------------------------- | -------------------------------------- |
| Effective window  | `contextWindow - min(maxOutput, 20_000)` `autoCompact.ts:33-49` | `wEff = w × BUDGET_RATIO`(0.88)        |
| Auto-compact 阈值 | `effectiveWindow - 13_000`(固定 13K)`autoCompact.ts:62-91`      | `wEff × 0.78`(动态 ratio)              |
| Warning 阈值      | `threshold - 20_000` `autoCompact.ts:63`                        | 无                                     |
| Error 阈值        | `threshold - 20_000` `autoCompact.ts:64`                        | 无                                     |
| Blocking limit    | `effectiveWindow - 3_000` `autoCompact.ts:124`                  | 无                                     |
| 反颠簸            | 无显式,靠 reactive 兜底                                         | **BUFFER = 5 × 8000 = 40K hysteresis** |

**Claude Code 把阈值贴近窗口**(13K buffer ≈ 93% effective),信任 reactive compact 在 413 时自愈。**我们更保守**(40K
buffer ≈ 88% effective × 0.78 = ~69% raw),提前压避免 throw。

### 12.6 失败自愈机制差异

| 机制                                     | Claude Code                                                                             | 我们                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Reactive compact(413 自动 retry+compact) | 有(`services/compact/reactiveCompact.ts`,feature-flagged)                               | **无** — D2 throw ContextLengthError 给主循环                |
| 熔断器                                   | `MAX_CONSECUTIVE_AUTOCOMPACT_FAILURES = 3` `autoCompact.ts:70` + BQ 论据 250K calls/day | 无                                                           |
| 递归护栏                                 | `querySource === 'session_memory' \| 'compact'` 拒绝重复触发 `autoCompact.ts:171-173`   | 我们 `generateRoundSummary` 在 job 队列跑,天然不在主循环递归 |
| snipTokensFreed 调整                     | 有(REPL 删消息但 usage 未减,补减 `autoCompact.ts:225`)                                  | N/A(我们无 snip 操作)                                        |

### 12.7 我们独有的(Claude Code 没有)

- **C1 resource dedup**(`resourceKey` hook,同一 `file:path:offset-limit` 自动只留最新)
- **Cr precompute pool**(`roundReplacements`,所有 round 预先有 RoundSummary 候选,non-disruptive)
- **沙箱 raw 文件**(`{toolCallId}.json` 兜底,agent 可 `read_file` 主动回收)— Claude
  Code 的 transcript 文件路径回指是粗粒度对等
- **per-round boundary message**(CC 是 turn-level 累积,不区分 round)
- **真 tokenizer**(js-tiktoken,虽然是 GPT-4o 的)

### 12.8 借鉴方向(按 ROI 重排,不含已否决的 API 路径)

```
P0  Path A 跨轮继承 toolMap            ✓ 落地(§6-§9 主案)
P1  Per-block estimateTokens 重构      ✓ 落地(§12.2 改造方案,次级误差 20%→5%)
P2  413 reactive retry + 熔断器        Pending — §12.6 借鉴,用户感知失败 → 慢一点
P3  并行 tool splits 回溯(需先验证)  Pending — §12.1 借鉴,可能不适用我们消息结构
P4  JSON-aware bytesPerToken fallback   Pending — §12.2 改进,但 tokenizer 失败极罕见

~P0.6  Phase 3 Cr ↔ Phase 4 Ct 对调~  撤销 — §12.13(实施过程重新审视后判断对调劣化 ROI)
```

### 12.9 P1 详细方案 — `estimateTokens` per-block 重构

当前(`packages/backend/src/utils/token-utils.ts:135-143`)整体 `JSON.stringify(data)` 后 tokenize。问题:

- **高估 tool_call** —— `{"type":"tool-call","toolName":"read_file","input":{...}}` JSON 结构 token 被算入
- **完全不知道 image part 在哪** —— stripBinaryData 后 placeholder 字符串本身仍参与 tokenize
- **低估某些密集结构** —— tool result 嵌套对象被 stringify 后转义字符多算

**改造**(参考 CC `roughTokenCountEstimationForBlock`):

```ts
function estimateMessageTokens(msg: ModelMessage): number {
  if (typeof msg.content === "string") return tokenizeText(msg.content);
  let sum = 0;
  for (const block of msg.content) sum += estimateBlockTokens(block);
  return sum;
}

function estimateBlockTokens(block): number {
  switch (block.type) {
    case "text":
      return tokenizeText(block.text);
    case "image":
      return IMAGE_TOKEN_ESTIMATE; // 已有常量 2000
    case "file":
      return IMAGE_TOKEN_ESTIMATE;
    case "tool-call":
      return tokenizeText(block.toolName) + tokenizeText(JSON.stringify(block.input));
    case "tool-result":
      return estimateOutputTokens(block.output);
    case "reasoning":
      return tokenizeText(block.text);
    default:
      return tokenizeText(JSON.stringify(block)); // 兜底
  }
}

function tokenizeText(s: string): number {
  const enc = getEncoder();
  return enc ? enc.encode(s).length : Math.ceil(s.length / 4);
}
```

**保持向后兼容**:`estimateTokens(data: TokenEstimateInput)` 仍是公开入口,内部按 input 形态(消息 / 数组 / part / string /
object)分发到 `estimateMessageTokens` / `estimateBlockTokens` / `tokenizeText`。已有的 `stripBinaryData`
路径仅在"任意 object 兜底"分支保留(防止用户传 ad-hoc dict 时 base64 高估)。

**测试用例**(目标:per-block 估算下次级误差 ≤ 5%):

- 100 个真实 prefix(含 tool-heavy turn),对比改造前后 vs `messages.countTokens` API 真值
- 单独 tool-call 块、单独 image 块、单独 reasoning 块的精确度

### 12.10 P2 详细方案 — 413 reactive retry

**不调 countTokens API**,只是 catch overflow error + 重试:

```ts
// runAgentLoop 内
let consecutiveOverflowFailures = 0;
const MAX_OVERFLOW_RETRIES = 3;

while (true) {
  try {
    result = await streamText(params);
    consecutiveOverflowFailures = 0; // 成功重置
    break;
  } catch (err) {
    if (isContextOverflowError(err)) {
      // 413 / model-specific
      if (consecutiveOverflowFailures >= MAX_OVERFLOW_RETRIES) {
        throw err; // 熔断
      }
      consecutiveOverflowFailures++;
      // 触发 emergency compaction:
      //   - 激活 K_RECENT 降级(C4)
      //   - 强制 D1 drop 最老 tool(C5)
      //   - 重建 modelMessages
      await emergencyCompact(state);
      continue;
    }
    throw err;
  }
}
```

**收益**:用户感知"这一轮慢一点" vs "这一轮失败"。**代价**:加 ~50 行代码 + provider-specific error code 识别。

**生产数据论据**(从 Claude Code 借):`autoCompact.ts:67-69` 注释提到 BigQuery 数据 — 没熔断器之前 1,279 sessions
50+ 连续失败,**每天浪费 250K API 调用**。即使我们规模小,熔断器是这类机制的标配。

### 12.11 P3 待验证 — 我们的消息结构是否有 parallel tool-call splits

Claude Code 的回溯逻辑(`utils/tokens.ts:235-252`):

> when the model makes multiple tool calls in one response, the streaming code emits a SEPARATE assistant record per
> content block (all sharing the same message.id and usage), and the query loop interleaves each tool_result immediately
> after its tool_use.

**需要验证我们的 `task_message` 是否同样拆分**:

- 一个 assistant turn 内 3 个并行 tool call,我们 DB 是 1 条 row 还是 3 条 row?
- 如果 1 条 row(parts 数组内 3 个 tool-call part),不需要回溯
- 如果 3 条 row(共享 message.id 或类似),需要回溯否则估算重复

`packages/server/src/repositories/chat-repository.ts` 的 `upsertAssistantMessage`
逻辑值得查证。在 P3 落地前先 grep 一下。

### 12.12 下一步

P0 + P1 已落地。剩余按 P2 → P3 →
P4 顺序实施。P3 落地前先验证消息结构;P4 优先级低,等真有 tokenizer 失败 telemetry 再启动。

---

### 12.13 撤销记录:Phase 3 Ct ↔ Phase 4 Cr 对调

实施过程中重新审视 §9.7 计划("step-compactor 内 Phase 3 Ct ↔ Phase 4
Cr 对调"),发现**两层 Cr 优先的决策维度不同**,机械对齐反而劣化 ROI。结论:**保留 step-compactor 当前 Ct → Cr 顺序**。

**两层差异**:

| 层                                 | 触发点                 | Cr vs Ct 关系                                                                  |
| ---------------------------------- | ---------------------- | ------------------------------------------------------------------------------ |
| `prepareRoundMessages` (Path A,§7) | round 起手 prefix 构造 | **必须择一** —— Cr 接管整 round → A.parts 全替换 → toolMap entry 自动失效      |
| `stepCompactor.apply`              | step-time 超 trigger   | **作用域不重叠** —— Ct 动 uiPending(当前 step 之后),Cr 动 prefix(已结束 round) |

prepareRoundMessages 的 Cr 优先是**约束**(不能 Ct +
Cr 同时套用同一 round),step-compactor 的顺序只是**先后选择**,无强制约束。

**ROI 视角(为什么 Ct 先更鲁棒)**:

| 维度         | Ct 一次激活                               | Cr 一次激活                                                  |
| ------------ | ----------------------------------------- | ------------------------------------------------------------ |
| LLM 调用     | N 次(每大 tool 一次)                      | **0**                                                        |
| 全局资源消耗 | toolMap entry × N(永久缓存)               | 消耗 **roundReplacements 池一个 round**                      |
| 池消耗后果   | 无(toolMap 无上限)                        | **不可逆** — 后续 step 少一个 Cr 候选                        |
| 信息损失     | 仅该 tool 的 output 摘要,reasoning 全保留 | 整 round 的 assistant reasoning + tool I/O 都变 summary text |

**关键观察**(决定保留 Ct 先):

1. 大多数超 trigger 由**单个大 tool output**触发(read_file 大文件 / bash 一段 log)
2. Ct 单点 1 次 LLM 就能修(节省 ~45K),0 消耗 Cr 池
3. 对调后:每次超 trigger 都消耗 Cr 池 → 长时间对话 Cr 池快速耗尽 → fallback 到 D1 整轮 drop

**对调会让长对话更早失败**。

**为什么之前会判断错**: 原 §9.7 论据是"Cr 是 O(1),Ct 是 LLM 调用,所以 Cr 优先更快"。这只看了 **latency 视角**,忽略了:

- **Cr 池不可再生** ——
  roundReplacements 池在 round 起手时一次性 build(prepareRoundMessages 的 buildResult 内),step-time 不会扩充。消耗完即没。
- **Ct 资源可再生** —— toolMap 只缓存压缩结果,不消耗有限池

**给后续优化的不变量**(再加一条到 §10):

> **9.** **step-compactor 内 Ct 在 Cr 前** ——
> Cr 是有限池(roundReplacements,round 起手时一次性 build),Ct 是无限资源(toolMap)。先 Ct 让细粒度局部压缩 cover 单点超载,保 Cr 池给真正需要整轮折叠的场景。改动这个顺序需先在 walkthrough
> doc 论证为什么 ROI 翻转。
