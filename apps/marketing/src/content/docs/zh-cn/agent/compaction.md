---
title: 上下文压缩
description:
  消息流永远不被改写 —— 它始终是纯 raw、只追加、永久保留。所有压缩态都活在投影里：一条按 turn 逐轮折叠的 rolling
  summary，加上可取回的快照，所以被压掉的内容永不丢失。近因保护住在读路径，不在 fold。
lang: zh-cn
order: 9
---

## 消息流永不被改写

一次 20 步、带文件读取、grep 和代码执行的 agent run，轻松就到 100K+
token。放任它增长会超出模型的上下文窗口；为了缩小而原地改写历史，则会丢掉 agent 可能还要用的信息，并击碎 prompt
cache。V6 用一条结构性承诺化解这对矛盾：raw 对话**只追加、绝不编辑**，所有压缩都活在从它计算出来的**投影**里。

由此推出三条铁律，其余每个决策都是它们的下游：

1. **`task_message` 永远纯 raw、只追加、绝不被改写。**
   它是恢复的唯一真相源。每一种压缩态都活在投影里（独立的表，或进程内工作集）—— 绝不写回消息流。
2. **in-loop 这一层没有消息 id，也绝不向外导出位置。** `prepareStep` 拿到的是 `ModelMessage[]`（AI SDK 的 `CoreMessage`
   形态，不带 id 字段）；`toUIMessages` 给每条重铸一个新的 `generateId()`；当前 turn 的新 step 还没落库，根本没有 DB
   id。in-loop 是一个封闭、无 id、纯位置的世界。
3. **耐久锚只用真 DB id，且只在 turn 边界计算**（`onFinish`，此时 `ctx.history`
   携带真 id）。in-loop 的位置态是 ephemeral 的；它死了，下一轮从 raw 重投影自愈。

第 2 条是整套设计的命门。它**结构性地**把"无 id"问题关在 in-loop 层；DB 层永远 id-keyed，前后两套坐标系不串。早期设计里出现的 bug，本质上都是违反了这三条之一。

全部压缩逻辑活在 `@zapvol/backend/src/agent/compaction/`。

---

## 同一根坐标轴上的两个杠杆

常见的误框是"压缩 vs cache"。纯 raw 其实**命中率最高** —— 它只追加、前缀永不变、每次跨 turn 调用都命中。raw 的真问题是
**size**：每次调用都以 cache-read 价重读越滚越大的历史，且终将溢出窗口。所以压缩不是为了"赢 cache"
—— 它是为了**压住 size、避免溢出**，代价是付一点 cache。

压缩和 prompt cache 是同一根坐标轴上的两个杠杆，目标是两者成本之**和**最小化，而不是任一项的极值。

| 杠杆         | 做什么                     | 约束                               |
| ------------ | -------------------------- | ---------------------------------- |
| 压缩         | 缩小 prompt size；总是应用 | 受信息损失约束                     |
| Prompt cache | 以 read 价复用已发送的前缀 | 5 分钟 TTL；miss 时 1.25× 写入溢价 |

Sonnet 4.6 定价（2026）：input $3.00/M、cache-write $3.75/M、cache-read $0.30/M。盈亏平衡 `3N = 3.75 + 0.3(N-1)` 解得 N
≈ 1.28
—— 一个前缀至少要被读 2 次才净赚。这个数字决定了 cache 断点放在哪里，以及为什么 summary 必须在一个 turn 内保持稳定（见下方的"预算"与"急切写，滞后读"两节）。

cache 收益分两层，二者权重差别很大：

- **within-turn（主导，与窗宽无关）。** 一个 turn 有 S 个 step（常 10–20）。`[system + Σ + raw 窗口]`
  前缀在整个 turn 内固定，所以第 1 step 写一次（1.25×），其余 S−1
  step 全部以 0.10× 读命中。护身不变式：**Σ 在一个 turn 内不变。** 如果每步都重摘改写前缀，这层收益就归零。
- **cross-turn（次要，由窗宽决定频率）。** 在 turn 边界 Σ 变化（`Σ@a_{N-1} → Σ@a_N`），令 `[system + Σ]`
  段失效、需重写 delta。raw 窗口越窄、fold 越频，边界 miss 越频。

两层都已拿到 within-turn 大头；唯一的旋钮是边界重写频率与 raw 窗口 P 的大小。这就是"size ↔
cache"那根轴 —— 问题从来不是*要不要* cache，只是*停在轴的哪一点*。轴本身见
[Cache vs Compression](/docs/zh-cn/context-engineering/compaction)。

---

## 一轮折叠后，agent 拿到什么

管道（锚、表、cache、延迟容忍）是下游；这一节是产物本身。一轮被折叠后，agent 看到的内容必须同时满足两个不同目标，由两种不同手段保证：

- **信息密度** —— 结论、当前状态、具体数据值 inline，让 agent **不用重新取数**。
- **避免重复执行** —— 一张"已读、已跑、已失败"的地图，让 agent **不重读、不重跑、不重蹈失败**。

这两者不是一回事，把它们混为一谈正是叙事摘要漂成废话的原因。V6 用两层不同来源把它们分开：

| 层     | 字段      | 来源                                                                   | 性质                              |
| ------ | --------- | ---------------------------------------------------------------------- | --------------------------------- |
| 地图层 | `touched` | **确定性抽取**自 tool-call input（`turn/fold.ts` 的 `extractTouched`） | 准确、零 LLM、跨 N 次 fold 不漂移 |
| 叙事层 | `summary` | **LLM**，增量（`prev.summary` + 本轮，经 `aiGenerateText`）            | 需要理解，只能 LLM                |

payload 恰好就是这两个字段：

```
RollingSummaryPayload = {
  summary  // CC 风格 9 段叙事：意图 / 概念 / 文件 / 错误与失败尝试 / 问题求解 /
           //              全部 user 消息 / 待办 / 当前状态 / next-step（带引用）。LLM 增量产出。
  touched  // 确定性抽取的"已读 / 已搜资源"图，
           // 每条带一个 view_turn(assistantId) 取回锚。
}
```

`renderRollingSummary` 把它渲染成每个 prefix 起手的 `## Task Context` 块，外加一个
`### Resources Already Examined (do NOT re-read)` 列表，每条都带一个 `view_turn(assistantId)` 锚。

**密度是分层的，不是平铺的。**
近 turn（raw 窗口）保持全密度逐字；已折叠 turn（Σ）保留蒸馏结论 + 关键值 inline + 大输出缩成一个 `view_turn`
句柄；reasoning 与寒暄丢弃。是"距离"在用保真度换句柄 —— summary 从不被要求扛下一切。

**漂移有三道防线。** rolling 每次 fold 都重压
`prev Σ + 新 turn`，N 次后早期信息会传话游戏式衰减。对策：（1）地图层不漂移（确定性抽取）；（2）fold
prompt 带 sticky 约束 —— `facts` 非被显式取代不得删；（3）raw 是兜底 —— 漂了就 `view_turn`
重读原文，Σ 超预算时在下一次正常 fold 内 force-recompact。

**reasoning 是被丢弃，不是被保留。**
模型不回读自己上一轮的 thinking，且 Anthropic 允许删掉前序 turn 的 thinking 块。所以 fold 输入剥掉所有已完成 turn 的 reasoning；唯一保留的是**当前进行中 turn**
的 `thinking ↔ tool_call` 绑定，直到该轮工具循环结束。

---

## 任意 turn 起手的 prefix 形态

`buildTurnInput` 在一趟里从持久化产物拼出 prefix —— 它不"恢复"上一轮的状态机，而是**重建**：

```
buildTurnInput =
    [ system prompt ]
  + [ rolling summary Σ ]    ← task_compaction，锚之前（at-or-before）最近的已提交代际；
                               覆盖锚 turn 之前的全部历史
  + [ raw window W ]         ← 最近若干完成 turn 的逐字原文（近因保护）
  + [ in-progress tail ]     ← 当前 user 消息 + 任何 in-flight assistant
```

选锚与切片只用纯 id，所以在 append-only 流里永远可解析：

1. `anchor = pickReadAnchor(messages, { keepRawTurns, rawBudget })` —— 倒数第 `keepRawTurns`
   轮那个 assistant 消息的 id。
2. `Σ = compactionRepo.findSummaryAtOrBefore(taskId, anchor)`。
3. `splitIdx = messages.findIndex(m => m.id === Σ.assistantId) + 1`；raw 窗口 = `messages.slice(splitIdx)`。

`pickReadAnchor` 是个纯函数，带一个 floor 和一个 ceiling：

- **floor —— `RAW_WINDOW_KEEP_TURNS`（1）。**
  最近一个完成 turn 永远保持 raw，不论多大。最近轮自身过大时，其内部交给 in-loop 层压，而不是在这里丢。
- **ceiling —— `RAW_WINDOW_BUDGET_RATIO`（0.25）。** 在 floor 之上，按需多留几个较老 turn，只要其累计 token 仍 ≤
  `trigger × 0.25`。多留几个小 turn raw 意味着 Σ 变更更少，跨 turn 边界 cache miss 更稀。约束
  `RAW_BUDGET ≪ trigger`，给当前轮自己的 step 工作集留空间。

完成轮 ≤ `keepRawTurns`（冷启动 / 单轮）时，`pickReadAnchor` 返回 null，不读 summary，prefix 就是 `[raw 窗口] + [tail]`
—— 一个合法的无 Σ 形态。

**延迟容忍是免费的。** `findSummaryAtOrBefore` 返回锚 _at-or-before_
处最近的已提交代际。若边界处的代际尚未落库（急切 fold 仍在跑），它返回次新的已提交代际 ——
raw 窗口临时变宽。读永不阻塞、永不重复：summary 覆盖 `≤ 锚`，raw 窗口从 summary 实际锚之后开始。

---

## 急切写，滞后读

近因保护住在**读**路径，不在 **fold**。写侧极简，策略住在读侧 —— 这与工具层完全对称（`onToolCallFinish`
急切写 store，runner 在读时才决定套用哪些、保最近 raw）。

**写 —— 急切折 self。** 每个 turn 末，`runCompactionJob`
把**刚完成的那个 turn**（`R_n`）折进它自己的代际，anchor=`R_n`。驱动在 `turn-job.ts`：

1. `upsertJob(taskId, assistantId)` —— UNIQUE 行即幂等锁；若已 `ready` 则返回。
2. **ordering check。** 增量折 `R_n` 需要覆盖其前驱 `R_{n-1}` 的 summary，那是 `job(R_{n-1})` 写的。所以要求 `job(prev)`
   为 `ready`；否则 `markPending` 并抛 `DeferredFoldError`（BullMQ 退避重试；desktop 的 inline 队列记日志后丢弃）。首轮
   `prev = null` —— 无依赖，从空摘要折 `R_1`。
3. 重建 `R_n`，经 `findLatestSummary` 读 `prevSummary`（ordering 闸保证它恰是 `R_{n-1}`
   的代际），`foldTurnIntoSummary`，再原子 `commitSummary`，anchor=`R_n`。

**读 —— 滞后选锚。** `R_n` 的 fold 在 `R_n` 一结束就存在，但 `pickReadAnchor` 故意选回退一轮的锚，让 `R_n`
保持 raw。turn N+1 起手的稳态 prefix：

```
[ system ] + [ Σ@a_{N-1} ] + [ R_N raw ] + [ user_{N+1} ]
              └ 覆盖 R_1..R_{N-1}        └ 近因窗口（pickReadAnchor）
```

收益是 wall-clock 预算。`Σ@a_{N-1}` 在 turn N−1 末就折好；它直到 turn
N+1 起手才作为生效锚被需要 —— 隔了一整轮生成时长。于是每个 fold 都有约一整轮的提前量落库；万一 lag 超过这个量，窗口只是再多留一轮 raw。从冷启动走一遍：

| Turn | 起手时的完成轮  | `pickReadAnchor` | Prefix                                                                |
| ---- | --------------- | ---------------- | --------------------------------------------------------------------- |
| 1    | 0               | null             | `[system] + [user1]`                                                  |
| 2    | 1（`R_1`）      | null（= floor）  | `[system] + [R_1 raw] + [user2]`（即便 `Σ@a1` 已 ready 也保 R_1 raw） |
| 3    | 2（`R_1, R_2`） | `a1`             | `[system] + [Σ@a1] + [R_2 raw] + [user3]`                             |
| N+1  | N               | `a_{N-1}`        | `[system] + [Σ@a_{N-1}] + [R_N raw] + [user_{N+1}]`                   |

这也解释了为什么一个 turn 是**重投影**到同一形态、而非继承状态：turn N+1 从流里读的是 `R_N`
的**全量 raw**（铁律 1），不是 turn
N 结束时的压缩视图。"对齐"是从共享 raw 源重投影，不是状态继承 —— 这正是任意中断都能自愈的原因。

---

## 扛住单个巨型 turn

fold 处理跨 turn 累积。单个 turn 自己就撑过预算（深 ReAct 循环、巨型工具输出），由 **in-loop** 的 step
runner 处理 —— 它每步从 raw 重投影并套用已存的工具压缩态，没有需要恢复的内存状态。

工具层是 in-loop 里**唯一**能做到 durable + id-keyed 的地方，因为 `toolCallId` 活在消息 content 里、能穿透
`ModelMessage` round-trip（不像消息 id 会被 `toUIMessages` 重铸）。所以工具压缩态活在一个按 `toolCallId` 索引的 durable
store（`task_tool_compaction`），而不是要靠 serialize 才能熬过崩溃 / HITL pause 的内存 Map。

- **`createToolCompactor`** —— 纯机制、零策略。`compact(toolCallId, rawPart)`
  跑工具自带的 compactor（便宜模型）、offload raw、写 store（带 write-through 缓存）。`findCompactedPart(toolCallId)`
  读回压缩态。
- **`createOnToolCallFinish`** —— 急切写的驱动。工具完成且输出超 `TOOL_PRECOMPACT_THRESHOLD`（2500
  token）时，在 tool-execute 间隙（不在关键路径上）调 `compact()`，并 race 一个
  `AbortSignal`，让被取消的任务不必等压缩 LLM。

`createStepRunner.apply` 每个 `prepareStep` 跑一次，仅在预算压力下逐级升级：

| Phase | 动作                                                                                 | LLM |
| ----- | ------------------------------------------------------------------------------------ | --- |
| 0     | `≤ trigger` → 原样返回 raw                                                           | 无  |
| 1     | `> trigger` → 最老优先（`findCompactedPart`）换入已存压缩态，降到 `stop`，保最近 raw | 无  |
| 2     | 仍超 → 最小 `dropTools` 兜底（最老工具 → 占位符，无保护）                            | 无  |
| 3     | 仍超 → 向主循环抛 `ContextLengthError`（换更大窗口或中止）                           | —   |

调 LLM 的工作全在急切 **precompute** 路径（`onToolCallFinish`）；runner 本身不调 LLM
—— 它读确定性的已存态，所以同 raw + 同 store 产出字节一致的 prefix，保住 cache 命中。跨 turn 的 `R_N`
raw 窗口是 prefix，结构上 in-loop 不可击穿；它只在滑出窗口、被下一次 fold 吸收时才被压。

---

## 压缩不等于丢失

每一种被折 / 被压的形态都可取回，因为 raw 源永不消失：

- **真相源。** `task_message` 纯 raw、永不删，所以任何被折 / 被压的内容都能靠重读该轮恢复。
- **`view_turn(assistantId)` —— 已建。** 每条 `touched` 项和每行 `### Resources Already Examined` 都带 `view_turn`
  锚；叙事不够时，agent 整轮重读 raw。这是当前已上线的取回通道（`view-turn.tool.ts`）。
- **`view_tool_call(toolCallId)` / offload-by-ref —— 尚未建。** 按 `toolCallId` 精确取回单次工具调用（该调用的 input +
  output），加上文本 hash 快照索引，属于 offload 层，尚未落地。在此之前，大块折叠输出只有它的有损蒸馏 + 整轮 `view_turn`
  兜底。工具 compactor 已经写了一个指向 raw I/O 的 `offloadRef`，所以存储的位已经留好。

---

## 数据模型

四张表，raw 真相源与其投影之间界限清晰：

| 表                     | 角色                                                   | 形态                                                                                         |
| ---------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `task_message`         | 真相源 / 恢复源 / `view_turn` 数据源 —— 纯 raw、只追加 | user / assistant / meta 行                                                                   |
| `task_compaction`      | rolling summary 投影 —— 每 fold 一行、只追加           | `{ taskId, assistantId（锚 turn）, payload: { summary, touched }, fallbackTier, createdAt }` |
| `task_compaction_log`  | 异步 fold job 状态机 + 延迟吸收的依据                  | `pending → processing → ready → failed`，按 `(taskId, assistantId)`                          |
| `task_tool_compaction` | `createToolCompactor` 的 store，按 `toolCallId` 索引   | `(taskId, toolCallId)` upsert + `payload` jsonb（compacted `ToolPart`）+ `offloadRef`        |

`task_compaction` **只装已提交（ready）的 fold** —— 一行只在 `commitSummary` 成功时插入，pending/processing/failed 活在
`task_compaction_log`。这就是为什么 `findLatestSummary` 只是"该 task 里 id 最大的行"，而 `findSummaryAtOrBefore` 把
`task_compaction.assistantId → taskMessage.sequenceNumber`
做 join、取边界 at-or-before 的最新一行 —— 两者都不需要 status 过滤。

进程内（非表）：in-loop 工具 compactor 的 write-through 缓存，以及 `pickReadAnchor`
的计算 —— 全是 ephemeral，全可从 raw + store 重新推导。

---

## 预算：trigger 与 stop

预算用"触发后撑 N 步不再触发"的语义参数化：

```
W_eff   = contextWindow − W_system − W_tools − OUTPUT_RESERVED_TOKENS
BUFFER  = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP = 5 × 8000 = 40K
trigger = W_eff − BUFFER     // 超过即触发压缩
stop    = trigger − BUFFER   // 压过这条线；hysteresis 防颠簸
```

| 窗口                               | W_eff | trigger | stop | 利用率 |
| ---------------------------------- | ----- | ------- | ---- | ------ |
| 200K（Sonnet 4.6 / Opus 4.8）      | 177K  | 137K    | 97K  | 69%    |
| 1M（Sonnet 4.6 [1M] / Gemini 2.5） | 977K  | 937K    | 897K | 94%    |

每次触发后，BUFFER 留下 5 × 8K 的余量，所以接下来 5 步只要每步增量不超过一个 max-tool 输出就不再触发。`W_system` 与
`W_tools` 默认 10K / 5K，但在 turn 起手会被实测的 `systemTokens` / `toolsTokens` 覆盖，让真实预算贴近实际 prompt。改
`STEP_BUFFER_COUNT` 或 `POST_PRECOMPACT_TOOL_CAP` 会自动重算 BUFFER。

`computeBudget` 每 turn 起手算一次；同 turn 的各 step 复用结果（窗口不变）—— 这也是 Σ 在 turn 内保持稳定的原因之一。

---

## 给 rolling summary 限幅

长任务会让 Σ 无界增长 —— 它每轮渲进 prefix，又抬高 fold 输入。`prev.summary + 本轮 raw` 两侧都要限幅：

- **summary 侧。** `fold-llm.ts` 量 `estimateTokens(prev.summary)`；超 `SUMMARY_BUDGET_TOKENS`（4000）就给 fold
  prompt 传
  `overBudget`，prompt 随之带一条"压缩它"的硬指令。因为 fold 本就每轮重写整份 summary，这个 recompact 在正常 fold 内发生 —— 不需要额外 LLM 调用。fold 的 system
  prompt 还常驻一条"bounded growth"规则（保 sticky facts / failures / state / next-step，压其余）。
- **raw 侧。** `formatTranscript` 把每个工具的 output 截到 `MAX_TOOL_OUTPUT_CHARS`、input 截到
  `MAX_TOOL_INPUT_CHARS`，带 `…[truncated N chars; view_turn to recover]`
  标记。fold 要的是工具**结论**而非原始字节，所以截断几乎不损 summary 质量，原文仍可 `view_turn` 取回。对话 text
  part 不截。

---

## 失败 / HITL / 崩溃 —— 自愈

- **in-loop 态是 ephemeral 的。** turn 中途 HITL pause、abort 或崩溃，丢掉 in-loop 工作集无妨。
- **耐久 Σ 不受中断影响。** fold 只在 turn 边界发生，不在 turn 中途。
- **resume 即重投影。** resume 时，下一轮从 `task_message` raw 加 `task_compaction` 的 `Σ@a_{N-1}`
  重建；若工作集超 trigger，in-loop
  runner 重新套用已存的工具压缩态（若某工具尚未压则再跑一次急切 precompact）。因为工具 store 是 durable、按 `toolCallId`
  索引，跨 `stream()` 边界没有任何需要 serialize 的东西。
- **不漏轮。** `(taskId, assistantId)` UNIQUE 键加上 `findPrevAssistantId` ordering check（turn N 的 fold 等 N−1
  ready）保证 rolling chain 无 gap。

### 编辑对话

产品只允许编辑**最后一条**消息。被折叠的消息永远不是最后一条（fold 至少滞后一轮，`Σ@anchor` 的 `anchor ≤ a_{N-1}`
永不覆盖可编辑内容）。所以编辑 tail 永不令耐久 Σ 失真、锚不悬空，而那一轮的 in-loop
ephemeral 压缩本就从新 raw 重投影。一条显式 guard 拒绝编辑任何 ≤ 最新 fold 锚的消息 ——
"仅最后一条"自动满足，写死它，将来放宽到"最近 N 条"时才不破 Σ。

---

## 术语：turn 与 step

| 术语 | 含义                                                | 拥有者                 |
| ---- | --------------------------------------------------- | ---------------------- |
| turn | 落库的一个 `(user, assistant)` 消息对               | 本系统                 |
| step | 单次 `agent.stream()` 内的一次 LLM 调用及其工具调用 | AI SDK `ToolLoopAgent` |

一个 turn 对应一次或多次 `agent.stream()` 调用 —— HITL pause/resume 会把一个 turn 拆到多次调用 —— 而单次
`agent.stream()` 含 M 个 step。fold 在 turn 粒度运作；in-loop runner 在 step 粒度运作。

---

## 延伸阅读

- **[Cache vs Compression](/docs/zh-cn/context-engineering/compaction)** —— 抽象层的 size ↔
  cache 轴，以及本实现所处的行业 trigger / 保留 / 恢复策略综述。
- **[记忆设计](/docs/zh-cn/context-engineering/memory-design)**
  —— 活在窗口之外的东西不需要被压缩，只需要被取回；与 rolling summary 互补。
- **[工具](/docs/zh-cn/agent/tools)** —— `view_turn` 是一个工具；工具 compactor 调用每个工具自带的 compactor 钩子。

## 来源

- [Effective Context Engineering for AI Agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
  —— Anthropic，2026
- [Compaction](https://platform.claude.com/docs/en/build-with-claude/compaction) —— Anthropic，Claude API docs
