# Compaction V6:Rolling Summary + 快照后备 + Raw 窗口保护(全流程自洽版)

> 状态:**Design Draft**(待 review)
> 取代:[V5-unified](./compaction-v5-unified.md)(已 superseded)、统一并修正 [V3-rolling](./compaction-v3-rolling.md)(框架对、被错误理由废掉)与 [compaction-log / V4](./compaction-log.md)(typed-entry,本版弃用其"decision"叫法)。
> 目标:在 **append-only 消息流**约束下,把 **turn 内 step 膨胀**(in-loop)与 **跨 turn 交接**(cross-turn)统一成一个自洽机制,且压缩**快照可取回、不可逆丢失为零**。

---

## 0. 术语更正:压缩不做 decision

**废弃 "decision-log" / "Decision Context" / "decision-supporting entries" 这套叫法。** 压缩不做任何决策,它只做两件事:

1. **结转(carry-forward)** —— 把较早历史折成一条 **rolling 叙事摘要**(不是 typed entry)。
2. **快照(snapshot)** —— 把被压掉的工具/文本原文留一个**可取回**的副本。

正文统一用:rolling summary(滚动摘要)、fold(折叠)、snapshot(快照)、raw window(原文窗口)。

---

## 0.1 实现更新(2026-06-12,Stage A+B 已落地)—— tool 压缩解耦,本节优先于下文旧 in-loop 描述

下文 §5.1 / §6 / §7 / §8 描述的旧 in-loop 工具压缩机制(内存 `pendingByCallId`/`appliedByCallId` 两 Map、
eager-compute-lazy-`promote`、`serialize()` + `task.metadata.inFlightTurn.toolCompactions` 续命、Phase 5a/5b drop、
S_{n-5} 保护)**已被一个独立的 store-backed 工厂取代**。读旧节时以本节为准。

**`createToolCompactor(deps)`(`compaction/tool-compactor.ts`)—— 纯机制零策略,两方法:**
- `compact(toolCallId, rawPart)`:跑工具自带 compactor → offload raw → `repo.put` 按 `toolCallId` 落 store(+ write-through 内存缓存)。
- `findCompactedPart(toolCallId)`:读回压缩态(`ToolPart | null`)。

**关键:`toolCallId` 是 in-loop 唯一可用的稳定持久键(§2),所以 tool 压缩态能进 durable store 而非内存 Map** ——
turn/step 粒度受铁律 2 困在"无 id 纯位置",tool 粒度不受限。状态 durable → resume 直接重读,**不再需要 serialize / inFlightTurn**。

**runner(`v1/runner.ts`)每 step 从 raw 重投影**:Phase0 ≤trigger 返回 raw → Phase1 `findCompactedPart` 最老优先换入到 ≤stop
→ Phase2 最小 Map-free drop 兜底(oldest-first 占位,无 S_{n-5})→ Phase3 throw。store 确定性 → 同 raw 字节稳定,cache 友好。

**`task_tool_compaction` 从"审计"升级成"真存储"**:`(task_id, tool_call_id)` upsert + `payload` jsonb(compacted ToolPart)。
旧"选择性审计"(只记 phase3/5a/5b/supersession)删除 —— 这也是之前"表为空"的根因。`CompactionAuditRepository` → `ToolCompactionRepository`(`put`/`find`)。

**已删**:`compactTools`(Phase3 LLM lazy compact,预压已覆盖)、`restoreFromMap`、`checkpoint.ts`/`captureTurnCheckpoint`、
supersession(同资源重查去重,后续作为 factory 内能力重加)、S_{n-5}。`CompactionEngine` 去掉 `promoteAllPending`/`serialize`/`InFlightCompaction`/`createStepCompactor(inFlight)`。

---

## 1. 三条铁律(违反任意一条都会退化成 V2 的旧 bug)

1. **消息流 `task_message` 永远纯 raw、只追加、绝不被压缩重写。** 它是恢复的唯一真相源。压缩态全部活在**投影**里(独立表 + 进程内工作集)。
2. **in-loop 这一层没有消息 id,绝不向外导出任何位置信息。** prepareStep 拿到的是 `ModelMessage[]`(`CoreMessage`,无 id 字段);`toUIMessages` 对每条重铸 `generateId()`;本轮新 step 在 turn 结束前还没落库、根本没有 DB id。所以 in-loop 是一个**封闭、无 id、纯位置**的世界。
3. **耐久锚只用真 DB id,且只在 turn 边界(`onFinish`,拿 `ctx.history` 真 id)计算。** in-loop 的位置态(`coveredUnits`)是 ephemeral,死了从 raw 重投影自愈。

> 第 2 条是整套设计的命门:它**结构性地**把"无 id"问题关在 in-loop 里,DB 层永远 id-keyed,前后坐标系不串。

---

## 2. 两个稳定句柄:无 id 世界里能抓住的只有这俩

| 句柄 | 来源 | 为什么穿透 round-trip | 用途 |
| --- | --- | --- | --- |
| **`toolCallId`** | 活在 tool-call **content** 里(非消息 id) | `model-to-ui.ts:255` 重建时原样保留 | 工具压缩的快照键 |
| **content `hash`** | 从文本内容派生 | 内容不变 hash 不变,与消息 id 无关 | 文本压缩的快照键 |

消息 id 这层接不住(铁律 2),但这俩能。**所有 in-loop 快照/取回都用这两个键,不用消息 id。**

---

## 3. 数据模型(复用现有三表,适当调整)

| 表 | 现状(decision-log) | V6 调整 | 角色 |
| --- | --- | --- | --- |
| **`task_message`** | 纯 raw,append-only | **不变** | 真相源 / 恢复源 / `view_turn` 数据源 |
| **`task_compaction`** | `CompactionEntry` 行(typed entry + supersession) | **重塑**:每 fold 一行 `{ taskId, assistantId(覆盖到的轮), payload={summary, touched}(见 §3.1), fallbackTier, created_at }`,append-only | rolling summary 投影 |
| **`task_compaction_log`** | 抽取 job 状态机 | **几乎不变**(`pending→processing→ready→failed`,per `(taskId, assistantId)`,3 档 fallbackTier) | 异步 fold job 状态 + **延迟吸收**的依据 |
| **`task_tool_compaction`** | 工具压缩审计(`toolCallId` + `phase` + `offloadRef`) | **已升级为真存储(§0.1)**:`(task_id, tool_call_id)` upsert + `payload` jsonb(compacted ToolPart)+ `offloadRef`;审计语义(phase/occurred_at)删除 | `createToolCompactor` 的 store(按 toolCallId) |

进程内(非表):**StepCompactor 闭包** `{ summaryText, coveredUnits, consecutiveFailures }` —— ephemeral,只在一个 turn 内有效。

> `task_compaction.assistantId` 与 `task_compaction_log` 的 `(taskId, assistantId)` 主键**本来就是 id-keyed**,天然满足铁律 3。重塑主要是把 `EntryType`/`EntryContent`/supersession 整套换成单字段 `text`。

> **payload = `{ summary, touched }`(见 §3.1)。** `summary` 是受约束的 CC 9 段叙事(fold prompt 强制保留失败尝试、关键数据、user 消息等),把 V4 typed-entry 的"防重复探索"价值塞回来但不要 typed-entry 表、不要 "decision" 框架;`touched` 是确定性资源图(带 `view_turn` 锚)。**fold 输入剥掉 reasoning**(已完成轮的 thinking 不结转,见 §12 P4)。完整契约见 §3.1。

### 3.1 fold 内容契约:T_n 压完,agent 拿到什么(核心)

整套机制(锚/表/cache/延迟)是管道;**这一节是产物本身** —— 压完一轮,agent 拿到的内容必须同时满足:

- **信息密度** —— 结论、当前状态、具体数据值 inline,让 agent **不用重新取数**。
- **避免重复执行** —— 已读/已跑/已失败的地图,让 agent **不重读、不重跑、不重蹈失败**。

这两者不是一回事,分别由下面不同手段保证。

**(a) fold 是逐单元分类,不是"摘要平铺"**

| 处理 | 用于 | 例 |
| --- | --- | --- |
| **逐字保留** | 小而高频引用的关键数据 | config 值、ID、error message |
| **蒸馏 + 句柄** | 大输出 | "grep `authToken` → a/b/c.ts 三处 `(view_turn(a5_id))`"(touched 带所属 turn 的 assistantId,**live**;`view_tool(toolCallId)` 单输出取回属 M5 offload 层,未建) |
| **直接丢** | 无前向价值 | reasoning、寒暄、被取代的中间态 |

→ 密度是**分层**的:近 turn(raw 窗口)= 全密度逐字;已折叠 turn(Σ)= 蒸馏结论 + 关键值 inline + 大数据留句柄;reasoning/冗余 = 丢。**保留密度 = raw 窗口扛近因 + 蒸馏带句柄扛远因**,不是把一切塞进摘要。

**(b) Σ payload = `{ summary, touched }`**

最终落地是**两个字段**(放弃了早期的 5 结构槽 `{state,facts,results,failures,touched}` —— 叙事更全、更成熟):

```
summary  —— CC 风格 9 段叙事:意图 / 概念 / 文件 / 错误与失败尝试 / 问题求解 /
            全部 user 消息 / 待办 / 当前 / next-step 带引用。
            9 段已涵盖 state·goal·facts·results·failures。LLM 增量产出。  ← 密度
touched  —— 确定性抽取的"已读/已搜资源"图,每条带 view_turn(assistantId) 锚。 ← 防重读
```

防重复两条腿:`summary` 的"错误与失败尝试"段("这条路死了别再试")+ `touched`("这些别再读")。

**(c) 混合:确定性 touched + LLM 叙事(要害)**

同时满足两目标、又躲开叙事漂移的关键 —— **两层不同来源**:

| 层 | 字段 | 来源 | 性质 |
| --- | --- | --- | --- |
| 地图层 | `touched`(+ `view_turn` 锚) | **确定性抽取**(从 tool-call input:read_file 有 path,grep 有 pattern;`fold.ts` 的 `extractTouched`) | 准确、零 LLM、**跨 N 次 fold 不漂移** |
| 叙事层 | `summary`(9 段) | **LLM**(增量:prev.summary + 本轮,`aiGenerateText` + 抽 `<summary>` 块) | 需理解,只能 LLM |

防重复这条腿压在**确定性 touched** 上(免疫漂移);密度/结论交 **LLM 叙事**。

**(d) 增量 fold 的漂移 + 三道防线**

rolling 是 `prev Σ + 新 turn` 增量重压,N 次后早期信息会传话游戏式衰减(V3 §15 隐忧):
1. **地图层不漂移**(确定性抽取)—— 防重复腿天然免疫。
2. **sticky 约束** —— fold prompt 明令 `facts` 非被显式取代不得删。
3. **raw 兜底** —— 漂了就 `view_turn` 重读;Σ 超 cap 时 force-recompact(见 §12 P6)。

**(e) 落地决定**

- **payload = `{ summary, touched }`**(已实现):`summary` 纯叙事文本(jsonb 里存字符串)、`touched` 结构化(可编程合并 + 锚)。最初设想的"全 5 槽轻结构"被否——叙事(9 段)比结构槽覆盖更全、更成熟,只把**确定性的 touched** 单独结构化(那条腿需要可编程去重 + 锚)。
- **inline / 句柄取舍交给 LLM**:9 段叙事里"小值 inline、大输出一行带 toolCallId provenance",由 fold prompt 引导,不硬切 token 阈值。

---

## 4. 读取时的 prefix 形态(任意 turn 起手)

```
buildTurnInput =
    [system prompt]
  + [rolling summary Σ]      ← 读 task_compaction latest-ready,覆盖 raw 窗口之前的全部历史
  + [raw window W]           ← 最近若干完成 turn 的逐字原文(保护区)
  + [当前 in-progress tail]
```

- **raw window W** = 消息流尾部、累计 token ≤ `RAW_BUDGET` 的最近若干完成 turn。
  - MVP:`W = 最近 1 个完成 turn`(= 你说的 "T_{n-1} 保护",最简正确)。
  - 优化:`W = token 预算窗口`(小 turn 多留几个 → Σ 变更频率低 → 边界 cache miss 更稀,见 §5.5)。
- **切片靠纯 id**:`splitIdx = messages.findIndex(m => m.id === Σ.assistantId) + 1; rawTail = messages.slice(splitIdx)`。anchor 在 append-only 流里永远可解析、之前的消息永不变。
- **Σ 不存在(冷启动)** → prefix 只有 `[raw window] + [tail]`,合法。

---

## 5. 完整流程:turn 1 step 1 → turn n

设 `RAW_BUDGET` 留给 raw 窗口,`THRESH = effectiveWindow − 13k`(CC 对齐)是 in-loop 触发线。约定 `RAW_BUDGET ≪ THRESH`,给当前 turn 自己的 step 留空间。

### 5.1 Turn 1(冷启动)

**起手**:`task_compaction` 空 → `buildTurnInput = [system] + [user1]`。闭包 `summaryText=null, coveredUnits=0`。

| Step | prepareStep 收到(SDK 全量 raw) | apply 做什么 | 闭包变化 | cache |
| --- | --- | --- | --- | --- |
| 0 | `[user1]` | 未过 THRESH;microcompact 无陈旧 → 原样透传 | 不变 | 首次,全 miss(正常) |
| 1 | `[user1, a(step0), t0]` | t0 在 S_{n-5} 内受保护;未过线 → 透传 | 不变 | `[user1]` 前缀命中 |
| … | 累积 `[user1, a(step0..k), t0..tk]`(整轮在一条 assistant 上,`step-start` 分隔) | 同上 | 不变 | 尾部增长,前缀命中 |
| **k(过 THRESH —— 深单轮)** | 巨大 raw | ① microcompact:陈旧工具(非 S_{n-5})换占位符,原文→`task_tool_compaction`(toolCallId 快照)。② 仍超 → **LLM 摘要**:折较早单元,保留近 `keepRecent`;折掉的文本→hash 快照 | `summaryText=Σ', coveredUnits=total−keepRecent` | 前缀变(插入摘要)→1 次 miss,之后稳 |
| k+1 | **又是全量 raw**(SDK 不知道压过) | 用闭包重投影:`working=[Σ'消息, ...coveredUnits 之后的单元]`;在小工作集上跑 autoCompact,通常只 microcompact | 一般不变 | `[system+Σ']` 稳定 → 命中 |

**关键**:turn 1 的 in-loop 摘要 `Σ'` 是 **ephemeral,绝不写 `task_compaction`**(它覆盖的是无 id 的位置区间,落不到耐久锚)。它只为"扛住巨型单轮"存在。

**Turn 1 末(`onFinish` / `finalizeTurn`)**:
- assistant 消息定型,落库拿真 id `a1`。`task_message = [user1, a1]`。
- **fold 决策(延迟一轮语义)**:turn N 末入队 fold 的是"刚滑出 raw 窗口"的那个 turn。turn 1 末,窗口里只有 R_1,**没有 turn 滑出 → 不 fold**。`task_compaction` 仍空,R_1 留 raw 给 turn 2。
- 入队的(若有)是异步 job,`task_compaction_log` 记 `pending`。**永不阻塞**。

### 5.2 Turn 2(用上 R_1 raw 保护区)

**起手**:`task_compaction` 仍空(R_1 未 fold)→ `buildTurnInput = [system] + [R_1 raw 整轮] + [user2]`。

- 若 R_1 巨大,turn 2 起手前缀就大 → **turn 2 的 in-loop 第 0 步立刻接管**:microcompact R_1 的陈旧工具(toolCallId 快照)→ 仍超就 ephemeral 摘要 R_1 较早 step。**消息流不动**,R_1 在 `task_message` 仍是全量 raw。
- 这印证铁律 1+2:**每个 turn 都从 raw 重投影**,in-loop 产物从不回写流。turn 1 的 `Σ'` 丢了无妨,turn 2 从 raw 重算(深单轮的代价:偶发重复摘要,可接受)。

**Turn 2 末**:R_1 此时滑出 1-turn 窗口(R_2 成为新的"最近完成轮")→ **入队 fold(R_1)**,anchor=`a1`。异步,`log: pending`。

### 5.3 Turn 3 及之后(稳态)

**Turn 3 起手**:读 `task_compaction` latest-ready = `Σ@a1`(覆盖 R_1)。
```
buildTurnInput = [system] + [Σ@a1] + [R_2 raw] + [user3]
```
- `Σ@a1` 是 turn 2 末入队的 fold,**有整个 turn 3 之前的 think-time + turn 2 执行时间**去完成 → 起手时基本已 `ready`。
- **延迟吸收(你点的第一性收益)**:若 `Σ@a1` 还没 ready,fallback —— 读更老的 ready(`Σ@(无)`)+ 多留 R_1 raw:`[R_1 raw] + [R_2 raw] + [user3]`。**窗口临时变宽,永不阻塞、永不出错**(V3 §8.2 lag-tolerant 读)。

**稳态通式(turn N+1 起手)**:
```
[system] + [Σ@a_{N-1}] + [R_N raw] + [user_{N+1}]
            └ 覆盖 R_1..R_{N-1}    └ 保护区(最近完成轮)
```
- turn N+1 用 `Σ@a_{N-1}`,**故意不用** turn N 末刚入队的 `Σ@a_N`(那要等 R_N 滑出窗口才用)→ R_N 始终 raw。
- 每个 fold 都有"一整轮"的提前量完成。lag 超一轮 → 窗口自动多留一轮 raw。

**turn N+1 的 in-loop**:工作集起点 `[Σ@a_{N-1}] + [R_N raw] + 累积 step`。涨过 THRESH 时,microcompact → ephemeral 摘要(可把 `Σ@a_{N-1}` + R_N 较早 step 一起折成更紧的临时摘要)。全 ephemeral,下一轮从 raw + `task_compaction` 重投影。

### 5.4 为什么 T2 能"对齐"T1:重投影一致性(不是状态继承)

T1 在 step 内已折出 ephemeral 摘要 `Σ'`,T1 末把 `Σ'` 丢掉、只留 raw。**T2 起手读的是 R_1 的全量 raw,不是 T1 结束时那个压缩视图。** 所以"对齐"不是继承,是重投影:

1. **T2 起手 ⊇ T1 末** —— T2 拿到 R_1 无损全量(铁律 1,流纯 raw),信息只多不少;T1 的压缩有损但可取回,T2 干脆重读无损源。
2. **重投影必然回到同一形态** —— R_1 既然在 T1 内触发过压缩,说明 `R_1 > THRESH`。T2 第 0 步工作集 `[R_1 raw] + [user2]` 照样超线 → 立刻用**同一个 `autoCompact`(同 THRESH、同 keepRecent)**重折。同一份 raw + 同一套规则 → 折叠边界、保留的近 K step、microcompact 掉的工具(toolCallId 确定)**结构上与 T1 末一致**。这与 turn *内* step→step 同理:SDK 每步重喂全量 raw、压缩器每步重投影;turn→turn 只是把重投影周期放大到 turn。
3. **"一致" = 结构/功能一致,非字节一致** —— LLM 摘要文本非确定,且 T2 多挂 user2。但模型在 T2 只需一份自洽上下文,**不与 T1 比对** → 摘要文本不同无害。
4. **保护是预算内的(易漏)** —— "R_N raw 保护"只在 `R_N ≤ RAW_BUDGET` 时整轮成立。R_1 自身超线时**无法整轮 raw 进 T2**,只能保其近 K step 逐字、较早重折 —— 这恰与 T1 自己也只保近 K step **完全一致**。保护的承诺始终是"**最近 K step 逐字**",不是"整轮逐字不论多大"。

**代价**:巨型轮会被多次摘要(T1 in-loop ephemeral、T2 in-loop ephemeral、T2 末 durable fold)—— 每轮从 raw 重投影的代价。巨型单轮罕见可接受;普通轮根本不触发 in-loop 摘要,无此开销。

> 这条把铁律 1 的价值点透:**消息流纯 raw = 所有 turn 共享的重投影源**。正因为流不被压缩重写,每个 turn 才能从同一份 raw 独立投影出结构一致的压缩视图,无需继承上一轮的 ephemeral 态。

### 5.5 成本模型:context size ↔ cache 权衡(窗口标定)

**先纠一个常见误框:cache 收益不是"压缩 vs 不压缩"。** 全 raw 其实**命中率最高** —— 纯 append、前缀永不变、跨 turn 全命中。全 raw 的真问题是 **size**:每次调用 0.1× 读越滚越大的历史,且终将溢出窗口。所以压缩不是为了"赢 cache",是为了**压住 size + 不溢出**,代价是付一点 cache。

**两层 cache 收益,要分清:**

1. **within-turn(大头,与窗宽无关,MVP 已吃满)** —— 一个 turn 有 S 个 step(常 10–20)。turn 内 `[system + Σ + raw 窗口]` 前缀固定 → 第 1 step 写一次(1.25×),后 S−1 step 全 **0.1× 读命中**。
   - **护身不变式:turn 内 Σ 不变**(`coveredUnits` 复用,只有 tail 再次撑过 THRESH 才重折,occasional)。若每步重摘改前缀 → 逐步 1.25× 重写 = 灾难。这条必须守住,否则 within-turn 收益归零。
2. **cross-turn(小头,窗宽决定频率)** —— turn 边界 Σ 一变(`Σ@a_{N-1} → Σ@a_N`),`[system+Σ]` 段失效,要重写 Σ 变更的 delta。窗越窄、fold 越频 → 边界 miss 越频。

**两轴权衡**(对齐 [[axis/cache-vs-compression]] 的 1.25× 写 / 0.10× 读):

| 旋钮 | size(每步读) | cache(边界重写) |
| --- | --- | --- |
| 窄窗(1-turn) | P 最小,读最便宜 | Σ 每轮变 → 每边界一次重写 |
| 宽窗(预算) | P 较大,读较贵 | Σ 跨多轮不变 → 重写稀 |

两者都拿到了 within-turn 大头;差别只在**边界重写频率**与 **P 大小** —— 即"context size ↔ cache"这根轴。不是"要不要 cache",是"停在轴的哪一点"。

**粗成本(单 turn,S 步,前缀 P,fold delta D)**:
```
turn 内    ≈ 1.25·P (首步写前缀) + (S−1)·0.10·P (后续读命中) + Σ tail 增量
边界一次性 ≈ 1.25·D (Σ 变更那段重写)
全 raw 对照 = 把 P 换成全历史 H,无 D 项,但 H 持续增长且终将溢出
```
长任务 `H ≫ P` → size 节省 `(H−P)·0.10·S` 远超边界重写 `1.25·D`。**净赢来自 size,cache 是这里要管理的成本项**,不是收益来源。

**窗宽按 workload 标定(不拍死)**:
- 平均 **S 大**(每 turn 步多)→ within-turn 已经大赚,窗可窄(省 size);边界 miss 摊在 S 步上,不疼。
- 平均 **单 turn 大**(token 多)→ 宽窗会让 P 迅速逼近 THRESH,宜窄。
- 平均 **turn 小而多**(碎聊)→ 宜宽:多留几轮 raw,Σ 长期不变,边界 miss 稀,P 仍小。
- 起点:`RAW_BUDGET ≈ 30–40% context`,留 ~60% 给当前 turn 的 step 工作空间;按上面三条按实测调。

---

## 6. 一个 step 内的升级阶梯(廉价先行,你说的"突破保护")

在 in-loop `apply` 内,按预算压力逐级升级:

| 级 | 动作 | LLM | 快照 | 击穿? |
| --- | --- | --- | --- | --- |
| 1 microcompact | 清陈旧可压工具输出 → 占位符 | 零 | toolCallId | — |
| 2 LLM 摘要 | 折非保护区较早文本/step 进(ephemeral)摘要 | 1 次 | hash(折掉的原文) | — |
| 3 Phase 5a drop | 删非保护工具(oldest first) | 零 | toolCallId | — |
| 4 Phase 5b 击穿 | 删 **S_{n-5}** 内最老的,`log.warn` | 零 | toolCallId | **是,仅 step 级** |
| 5 Phase 6 throw | `ContextLengthError` | — | — | 有 offload 几乎不到 |

- **reasoning 头号 drop(零成本先行)**:**已完成 turn** 的 reasoning 直接丢(模型不回读,Anthropic 允许删)—— 比 microcompact 工具更优先。只保**当前进行中 turn** 的 thinking↔tool-call 绑定(P4)。
- **击穿只到 step 级 S_{n-5}**;**turn 级 R_N 保护区结构性不可击穿**(它是 prefix,要被压只能等它滑出窗口后由 cross-turn fold 处理,且 fold 也是快照可取回的)。
- **连失败熔断**:LLM 摘要连续失败到上限 → 停在 microcompact,不反复烧钱。

---

## 7. 恢复:为什么"压缩"不等于"丢失"

- **真相源永在**:`task_message` 纯 raw、永不删 → 任何被折/被压的内容,`view_turn(assistantId)` 重读该轮原文即可恢复。
- **取回(live)**:rolling 块的 "Resources Already Examined" 每条带 `view_turn(assistantId)` 锚(touched 存所属 turn 的 assistantId)→ agent 整轮取回已折叠内容。**这是当前唯一已建的取回通道**。
- **快照索引(M5,未建)**:`task_tool_compaction`(toolCallId)+ 文本 hash 表 + `view_tool(toolCallId)` 单输出精确取回——属 offload 层,尚未落地;在此之前大块折叠输出只有损蒸馏 + 整轮 `view_turn` 兜底。
- **真·巨型项才 offload-by-ref**:单条 190k 工具输出 / 巨型用户粘贴 → 存 blob,流里放 `offloadRef`(现有 `offload-tail.ts` 路径)。**这是铁律 1 的唯一例外**:超大项按引用存,恢复=取 blob。

> **结论(定 V5 留的悬念):offload 是核心,不是 future。** 表(`offloadRef`)、取回工具(`view_turn`/`view_tool`)的位都在;压缩既然快照可取回,offload 就是它的后备存储,**同期落地**。

---

## 8. 失败 / HITL / 崩溃:自愈

- **in-loop 闭包 ephemeral**:turn 中途 HITL pause / abort / 崩溃 → 闭包丢失无妨。
- **续命**:`task.metadata.inFlightTurn.toolCompactions` 持久化"哪些工具已快照"供 resume。
- **resume**:从 `task_message` raw(R_N raw + 本轮已落库的部分)+ `task_compaction` 的 `Σ@a_{N-1}` **重投影**;in-loop 超线则重折一次(多一次 LLM,无害)。
- **耐久 Σ 不受中途中断影响**:fold 只在 turn 边界发生,不在 turn 中途。

---

## 9. 机制自洽性验证清单

逐条对照,确认全流程 work:

- [ ] **预算永不爆**:in-loop 每 step 在 THRESH 上判断 + 五级阶梯 → `contextLengthErrors` 目标 0(有 offload 兜底)。
- [ ] **近因永远逐字**:raw 窗口 W ≥ 最近 1 完成轮 + 当前 turn 的 S_{n-5};跨 turn 由 R_N raw 保证,turn 内由 keepRecent / S_{n-5} 保证。
- [ ] **无不可逆丢失**:消息流纯 raw 永存 + 快照索引(toolCallId / hash)+ 巨型项 offloadRef → 一切可 `view_turn`/`view_tool` 取回。
- [ ] **无 id 不外泄**:in-loop 只用 coveredUnits(位置)+ toolCallId + hash;cross-turn 只用真 assistant id;两坐标系不串(铁律 2/3)。
- [ ] **不阻塞**:fold 全异步(`task_compaction_log` 状态机);Σ 未 ready → 窗口自动加宽 raw,read 永不等。
- [ ] **cache 友好**:两次 fold 之间 `[system+Σ]` 前缀不变 → 跨 step、跨 turn 命中;Σ 只在 fold 时变一次。
- [ ] **自愈**:任意中断后从 raw + `task_compaction` 重投影,ephemeral 态可丢可重建。
- [ ] **fold 不漏轮**:`task_compaction_log` 的 `(taskId, assistantId)` 唯一键 + `findPrevAssistantId` ordering check(turn N fold 须等 N-1 ready)→ rolling chain 无 gap(V3 §7.2)。

---

## 10. 迁移阶段

| 里程碑 | 内容 |
| --- | --- |
| **M0** | Benchmark suite(深单轮 + 多轮持久两类),跑现状 baseline |
| **M1 ✅** | `task_compaction` 重塑:typed entry → payload `{ summary, touched }`(§3.1)+ `assistantId` + `created_at`;repo 接口 `findActiveEntries/appendEntries/supersede/commitExtraction` → `findLatestReadySummary` + `commitSummary`(`findTurnMessages`/`findPrevAssistantId` 保留);common types+schemas、两端 DB schema、desktop DDL、server mapper、两端 repo impl 全部改完。迁移:dev `db:push`(列改名需手动确认,见对话:首推误判 rename,已手 ALTER 修正 fallback_tier 可空 + created_at timestamp) |
| **M2 ✅** | cross-turn fold:`turn-job` → `findLatestReadySummary` + `foldTurnIntoSummary`(`turn/fold.ts`)+ `commitSummary`。**确定性 `touched` 抽取 + merge**(防重读腿,drift-free,带 `view_turn` 锚)+ **LLM 增量叙事**(`turn/fold-prompt.ts` CC 9 段宪法 + `turn/fold-llm.ts` 主→fallback `aiGenerateText` + 抽 `<summary>`;heuristic 兜底结转 prev.summary)+ **one-turn 延迟**(折 `findPrevAssistantId` = R_{n-1},R_n 留 raw)。ordering check(§12 P5);Σ-cap 预算压缩(§12 P6,fold prompt 内置);3 个测试已改写到 rolling 形态并通过(119 全过) |
| **v2 退役 ✅** | 删 `compaction/v2/` 整目录 + flag(`createCompactionEngine` 唯一 rolling)+ `TurnEndContext` 去 `persist`/`history`/`now`(压缩结构上不碰 task_message);死 decision-log 代码(extract*、common 类型/schema)清除;命名统一(fold 动作 / commitSummary 持久化 / DeferredFoldError / `compaction.fold` job) |
| **M3 ✅** | `buildLoopInput` 重写:读 `findLatestReadySummary` → 渲染 `## Task Context`(`format-context.ts` 的 `renderRollingSummary`,五槽位)→ 按 `assistantId` 纯 id 切 raw 窗口(`sliceRawWindow`,悬空锚 warn+退回 all-raw);tail offload 保留。backend/server **非测试零报错** |

> **本轮 M1+M2🟡+M3 已落地,web/server 全编译(仅 3 个 v1 测试待改)。剩余对齐设计的关键缺口:**
> 1. **one-turn fold 延迟** —— 现 `finalizeTurn` enqueue 折叠刚完成的 turn(`ctx.assistantId`),Σ 立即覆盖 R_N → 下一轮 raw 窗口只剩 tail,**丢了 R_N raw 近因保护 + 异步 fold lag 缓冲**(§5.3)。修法:worker 折叠 `findPrevAssistantId(assistantId)`(R_{n-1}),anchor=R_{n-1};job key 仍按 assistantId。
> 2. **LLM narrative fold 层**(§3.1 density 腿)—— `turn/fold.ts` 已留 seam。
> 3. **3 个 v1 测试**(build-loop-input / format-context / turn-job)测旧 decision-log 行为,需改写到 rolling。
> 4. 迁移:dev `db:push`;正式 `db:generate`。desktop 既有 dev DB 的 runtime 迁移待 desktop 阶段。
> 5. 清理(M7):删 dead `turn/extract*.ts`、重命名 `v1/` 目录、删 `CompactionEntry`/`EntryType` 等。
| **M4** | in-loop 保留 v2 `autoCompact`/`microCompact`/`split-steps` 作 step compactor;**剥离 turn 末写消息流的老路径**;五级阶梯接通 toolCallId/hash 快照 |
| **M5** | offload 同期:`task_tool_compaction.offloadRef` 接 blob 存储 + `view_tool`;文本 hash 快照 |
| **M6** | 跑 benchmark 对门槛(outcome ≥ baseline 95%,`contextLengthErrors=0`,跨 turn 近因保真);切默认引擎 |
| **M7** | 删 decision-log 遗产:`EntryType`/`EntryContent`/supersession 类型、`## Decision Context` block、`extract-prompt` 的 "decision log" 措辞、`keyDecisions` 字段、相关测试 + marketing 文档 |

---

## 11. 与现有代码的关系

- **吸收(v2)**:`autoCompact`/`microCompact`/`split-steps`/`summarize` → in-loop step compactor(限 in-loop,剥离 turn 末写流)。
- **吸收(V3-rolling)**:两层保护(turn 级 R_N raw / step 级 S_{n-5})、3 档 fold fallback、sanitize、`task_compaction_log` 状态机 + ordering、lag-tolerant 读、anchor=`lastFoldedAssistantId`。
- **修正(V3)**:V3 因"优化信息保留而非决策质量"被废 —— 本版**不再用 decision 框架**,该理由失效;rolling 形态在快照可取回 + 延迟吸收 + 无 id 约束下重新成立。
- **弃用**:V5 "把 in-loop 滚动态持久化跨 turn 复用"(无 id 层接不住);V4 typed-entry decision-log 全套。
- **一句话**:in-loop 在无 id 的工作集上用位置 + toolCallId/hash 快照扛住单轮;cross-turn 在 turn 边界用真 id 把滑出窗口的整轮异步 fold 进 rolling summary;raw 窗口既保近因又吸收 fold 延迟;消息流始终纯 raw、压缩可取回。

---

## 12. 影响压缩机制的风险(仅列改变机制本身的;ops/迁移见 §10)

分级:**必做**(不做则机制有洞)/ **可选**(优化)/ **待确认**(取决于产品边界)。

### P1 —— fold 产物若是自由叙事,会丢"可取回句柄",在防重复探索上退化(必做)

V3→V4 当年换 typed-entry 的真实理由是:rolling narrative 不保留"试过且失败的路 / 已读资源 / `toolCallId`",agent 会**重复探索、重蹈失败、误用陈旧事实**;且"压缩可取回"若 agent **找不到句柄调用**就等于不可取回。我们去掉了 "decision" 这个名,但底层问题没消失。

- **机制改动**:fold prompt(cross-turn)与 in-loop 摘要 prompt 都强制保留 ① 失败尝试 ② 已读/已搜资源 ③ 关键 `toolCallId`。即**受约束半结构叙事** —— 留住 V4 价值,丢掉 typed-entry 表与 decision 框架。已写入 §3 / M2。

### P3 —— 消息编辑(已解:限"仅最后一条")

产品决定:未来可能支持编辑,**但仅限最后一条**。这把 P3 几乎完全消解。

**关键不变式:被 fold 过的消息永远不是最后一条**(fold 延迟,最早只 fold R_{N-1},R_N 必在其后)。故:

> "仅编辑最后一条" ⟹ 编的一定是 raw 窗口里、尚未 fold 的内容 ⟹ `Σ@anchor`(锚 ≤ a_{N-1})**不覆盖被编辑内容** ⟹ Σ 不失真、anchor 不悬空。

- **durable Σ 原样可用**(覆盖范围未变)—— 这才是"不丢压缩"的根本原因,不是 snapshot。
- in-loop 那轮的 ephemeral 压缩本就每轮从新 raw 重投影,重跑即重算。
- `task_compaction` append-only 多代行是 belt-and-suspenders(放宽编辑范围时可回滚到某轮 fold 前的那代 Σ),"仅最后一条"下用不到。

**残留(都轻)**:
- **orphan 快照行**:重答产生新 `toolCallId` / 新文本 hash,旧 `task_tool_compaction` 行悬空 —— append-only 垃圾,无正确性影响,可选 GC。
- **必做 guard**:编辑功能**拒绝编辑任何 ≤ 最新 fold 锚的消息**(已折叠不可编)。"仅最后一条"自动满足;显式写死,将来放宽到"最近一轮/最近 N 条"才不破 Σ。

> 若将来真要支持编辑**已折叠**的历史,才需要原计划那套"作废覆盖含 M 的 rolling 行 + 从 M 重 fold + 悬空 anchor 退回 no-Σ"逻辑。当前范围不需要。

### P4 —— reasoning 是头号 drop 目标,不是 preserve 目标(必做,且简化)

模型不回读自己上一轮 thinking;Anthropic 明确前序 turn 的 thinking 可从历史删掉省 context。所以 reasoning **作为结转内容几乎无意义**,是 fold/drop 时第一个该扔的(直接丢弃,不摘要);其有价值的结论(试过/失败)由 P1 受约束摘要在 outcome 层捕获。

**唯一约束(很窄)**:**当前进行中 turn** 的 tool-use 循环里,紧接 `tool_use` 前的 thinking 块必须保留(含签名)回传,直到该轮工具循环结束;该轮一完成就可删。

> **规则:reasoning 是 current-turn-only。压缩对所有已完成 turn(raw 窗口 + 已折叠)一律 drop reasoning;唯一保留 = 当前进行中 turn 的 thinking↔tool-call 绑定。**

- **机制改动**:fold 输入**剥掉 reasoning**;in-loop microcompact 把"已完成 turn 的 reasoning"列为头号 drop 候选(白赚 token);只在当前进行中轮、且 tool-call 依赖其 thinking 时不拆。**要核 `split-steps`/`microcompact` 是否区分"当前轮 vs 已完成轮"的 reasoning** —— 若一刀切,需加这条边界。

### P5 —— fold 不能漏轮(ordering,必做);desktop fold 是否离开关键路径(待确认)

- **漏轮(必做)**:`fold(R_{N-1})` 早于 `fold(R_{N-2})` 完成 → rolling 跳轮、摘要缺一轮内容。`(taskId, assistantId)` 唯一键 + `findPrevAssistantId` prev-ready check(turn N fold 须等 N-1 ready)+ server grouped-sequential job。**已在接口里有 `findPrevAssistantId`,必须接通。**
- **阻塞(desktop 阶段再核)**:**先 web/server 验证** —— BullMQ 异步,fold 离开关键路径,"fold 永不阻塞"天然成立,非问题。推到 desktop 时再核其 JobQueue 是真 deferred 还是 inline-blocking(后者会把 LLM 秒级延迟压到 turn 末)。

### P6 —— rolling summary 自身无界增长 ✅(已实现)

长任务 Σ 越滚越大,自己变成预算负担(每轮渲进 prefix + 抬高 fold 输入)。

fold 输入 = `prev.summary + 本轮 raw`,**两侧都要限幅**:

- **prev.summary 侧(Σ-cap)**:`fold-llm.ts` 量 `estimateTokens(prev.summary)`,超 `SUMMARY_BUDGET_TOKENS`(4000)→ 给 `buildFoldUserPrompt` 传 `overBudget`,fold prompt 收"压缩它"硬指令。**关键:fold 本就每轮重写整份摘要 → recompact 在正常 fold 内发生,无需单独 LLM 调用。** 外加 `FOLD_SYSTEM_PROMPT` 常驻 "BOUNDED GROWTH" 规则(保 sticky facts/failures/state/next-step,压其余)。超预算记 `compaction.fold_summary_over_budget` 观测。
- **本轮 raw 侧(工具 I/O cap)**:`utils/transcript.ts` 的 `formatTranscript` 把每个 tool 的 output 截到 `MAX_TOOL_OUTPUT_CHARS`(4000)、input 截到 `MAX_TOOL_INPUT_CHARS`(2000),带 `…[truncated N chars; view_turn to recover]` 标记。**通用逻辑**:fold 要的是工具结论不是原始字节,截断几乎不损摘要质量,原文仍可 `view_turn` 取回——把常是大头的"工具阶段"压住,单轮再大也塞得进压缩窗口。text part(user/assistant 对话实质)不截。

### P8 —— 超预算单轮被摘要 2–3 次(可选)

R_N 自身 > `RAW_BUDGET` 时,T_{N+1} 留 R_N raw + in-loop 重摘,与 T_N in-loop、T_{N+1} 末 durable fold 重叠摘 2–3 次。

- **机制改动(可选优化)**:R_N 超预算时,等 `fold(R_N)` ready 后**直接用 durable `Σ@a_N`**、只留其近 K step raw,不再 in-loop 重摘整轮。等于把"保护是预算内的"推到极致 —— 超预算轮直接吃 durable 摘要。

### 机制外(本节不展开,记录在案)

- **P7 fold backlog → 窗口被迫加宽**:job 吞吐问题,in-loop 是安全网(超宽窗口当巨型轮压,不溢出),无机制改动;可加"lag > K 轮触发一次同步紧急 fold"的闸,属 ops 调参。
- **P9 迁移/切换**:schema 破坏性变更 + flag 翻转全员 cache 冷启,属迁移,见 §10(老任务从 raw 重 fold、不迁数据、灰度)。
