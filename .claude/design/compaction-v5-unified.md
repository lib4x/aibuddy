# Compaction V5 设计:v2 为核心 + turn 层补缺(carry-forward 进独立态)

> **SUPERSEDED** —— 由 [V6-rolling](./compaction-v6-rolling.md) 取代。
> V5 想"把 in-loop 滚动态持久化、跨 turn read-time 复用"。但 prepareStep 的 `ModelMessage[]` 无 id
> (`toUIMessages` 对每条重铸 `generateId()`,本轮新 step 在 turn 末前也无 DB id),in-loop 的位置态**落不到任何耐久锚** ——
> 这个念头在无 id 层根本接不住。V6 改回 V3 的两层独立:in-loop 位置态 ephemeral + turn 边界纯 id 锚异步 fold,
> 文本桥接;并把 offload 从 V5 推迟的 "future" 拉回核心(快照可取回)。以下原 V5 内容保留供对比。
>
> 状态:~~Design Draft(待 review,未实施)~~ → SUPERSEDED
> 替代:统一 v1(decision-log / [V4](./compaction-log.md))与 v2(CC 摘要 / [compaction2](./compaction2.md))。**以 v2 为引擎核心**(per-step `autoCompact`),**v2 做不了的跨 turn 持久化由 turn 层补**(carry-forward 摘要进独立态、read-time 组合,**不重写消息流**)。
> 范围裁剪:**offload 本版不纳入**(列为 future)。代价是巨型单条消息只能靠 v2 摘要有损处理、更老内容不可取回 —— 明确接受,待 offload 落地再补。
> 目标:在 **append-only 存储**约束下,解决「turn 内 step 膨胀不抛错」(v2 已强)与「跨 turn 不忘近因」(turn 层补),且压缩不让下游决策质量退化。

---

## 0. 出发点:v2 解决了 turn 内,差一个干净的跨 turn

压缩是**两个正交问题**:

- **问题 B:turn 内 step 膨胀** —— 单 turn 跑很多步 / 巨型输出,当轮撑爆窗口。**v2 已经做对**(每步 `autoCompact`:microCompact 清陈旧 tool 输出 + 超阈值才 LLM 摘要,保留近 N 单元逐字)。
- **问题 A:跨 turn 交接** —— 下一个用户开口时带什么过去。**v2 在这里栽了**:它想把 `[boundary, summary, …tail]` 重写进消息流,但存储是 append-only + 按 id upsert,**近尾(复用原 id)落不到 boundary 之后 → 下一轮丢近因**。

**本设计的判断:v2 的引擎(per-step autoCompact)是对的,留作核心;它做不了的跨 turn 持久化,换一种存法 —— 不碰消息流,进独立态、读取时组合。**

### 0.1 一条不可违反的铁律(v2 的死因)

> **消息流(`task_message`)永远是纯 raw、只追加,绝不被压缩重写。压缩态进独立表 + 进程内工作集。**

v2 之所以丢近因,就是违反了它(把合成 summary/boundary 塞进消息流,近尾原 id 撞已有行被原地更新)。turn 层只要遵守这条,就能干净地补上 v2 的跨 turn 缺口。

---

## 1. 架构:一个引擎核心 + 一个 turn 层

```
                       ┌──────────────────────────────────────┐
  每 step(turn 内)──▶│  v2 引擎核心(吸收)                  │
                       │  autoCompact:microCompact + 摘要      │
                       │  保留近 N 单元逐字;工作集喂模型       │
                       │  —— 纯进程内 ephemeral,不落库         │
                       └──────────────────────────────────────┘
                                      │ turn 末取其折叠态
                                      ▼
                       ┌──────────────────────────────────────┐
  turn 末 ───────────▶│  turn 层补缺(v2 做不了的)            │
                       │  carry-forward 摘要 → 独立态(一行,    │
                       │  可 supersede),**不写消息流**         │
                       └──────────────────────────────────────┘
                                      │ 下一 turn 起手
                                      ▼
   buildTurnInput = [carry-forward 摘要(读独立态)]
                  + [R_{n-1} raw 最近完成 turn,逐字]
                  + [R_n in-progress tail]
```

- **消息流自始至终纯 raw**,carry-forward 在独立态;next turn **read-time 组合**(沿用 v1/V4 的存储纪律,但内容是 v2 的叙事摘要,不是 V4 的 typed entry)。
- 这样既拿到 v2 的 turn 内能力,又用 v1 的存储纪律补上 v2 的跨 turn 缺口,**且不引入 v2 的存储 bug**。

---

## 2. 核心(吸收 v2):turn 内 step 膨胀

直接用 v2 的 `autoCompact` / `microCompact` / `split-steps`,作为每步 `prepareStep` 的工作集管理:

1. **microCompact**(零 LLM):清陈旧 tool 输出(保留最近 N 条),廉价先行。
2. 仍超阈值 → **LLM 摘要**:把较早单元折成摘要,保留近 keepRecent 个单元逐字。
3. 跨步复用摘要(`coveredUnits` 锚点),避免每步从全量重摘。
4. 连续失败熔断,停在 microCompact。

**关键约束:这一层的产物只活在进程内工作集(喂模型那一份),HITL/abort 靠 `task.metadata.inFlightTurn` 续命,绝不落消息流。** 这是 v2 本就该有的形态;本设计只是把它**限定为 in-loop 用途**,剥离它那条错误的"turn 末写消息流"路径。

→ 推理密集 / 长单轮不再"无可丢就抛错":mid-turn 折叠把较早 step 收进摘要、保留近因 step。`contextLengthErrors` 目标归零。

---

## 3. turn 层补缺(v2 做不了的):跨 turn carry-forward

v2 能在 turn 内算出"折叠摘要 + 近因",但**存不住、传不到下一轮**。turn 层接手:

### 3.1 turn 末:carry-forward 摘要进独立态

- turn 自然结束时,取 step compactor 当前的折叠态(`summaryText` + 覆盖到哪个 assistant)。
- 写入**独立表**(carry-forward 一行,按 task,可被下一轮 supersede),记 `{ summaryText, coveredThroughAssistantId, updatedAt }`。
- **不写 `task_message`。** 消息流不动。
- 后台 job(沿用 v1 的 enqueue 机制),失败永不致命。

### 3.2 turn 起手:read-time 组合

```
buildTurnInput =
  [carry-forward 摘要]                 ← 读独立态;代表 R_{n-1} 之前的全部历史
  + [R_{n-1} raw 最近完成 turn,逐字]   ← 近因无损(v1 纪律)
  + [tail 当前 in-progress]
```

更老的 raw **不进 prefix**。**注意(本版限制):offload 暂不做 → 没有 `view_turn` 取回通道,所以 R_{n-1} 之前的内容只由 carry-forward 摘要代表、有损且不可拉回。这是本版明确接受的代价**(见 §5)。

### 3.3 为什么这不是 v2 的老 bug

v2 把 `[summary, …tail]` append 进消息流 → 近尾撞原 id 落不下。
本版 carry-forward 进**独立表**、在**读取时**拼进 prefix,从不进消息流、从不依赖 append-by-id 的位置 → **结构上不可能复现那个 bug**。R_{n-1} 的近因来自**直接读消息流的最近完成 turn 原文**,不需要"搬到某个位置"。

---

## 4. 数据模型

- **消息流 `task_message`:纯 raw,只追加。** 不再有 `compact_boundary` meta、不再有 `cb:`/`cs:` 合成 id —— v2/v3 的 turn-replace 遗产全部废弃。
- **carry-forward 独立态:** 一张轻表(或复用 V4 `task_compaction` 收敛成"单条 rolling 摘要"形态),按 task 一行 active,记 `summaryText + coveredThroughAssistantId + updatedAt`。
- **抽取 job 状态:** 沿用 `task_compaction_log`(idempotency + ordering)。
- **不引入 ToolDataStore 依赖**(offload 是 future)。

> 相比 V4:**丢掉 typed-entry 分类(note/goal/fact/…)**,carry-forward 就是 v2 的叙事摘要——这正是"吸收 v2"。相比 v2:**丢掉写消息流的持久化**,改独立态。

---

## 5. 本版明确接受的代价(offload 推迟的后果)

| 限制 | 后果 | 何时解 |
| --- | --- | --- |
| 无 offload / 无 `view_turn` 取回 | R_{n-1} 之前的内容只由 carry-forward 摘要代表,**有损、不可拉回精确原文** | 未来加 offload + `view_turn`(本版不做) |
| 单条巨型消息(66k/190k 研究输出) | 只能靠 v2 摘要有损压;无法 offload 到 store | 同上 |
| R_{n-1} 自身巨型 | 整轮逐字进 prefix,可能占用较大窗口(v2 摘要只压更早的,不压 R_{n-1}) | offload 落地后对 R_{n-1} 的 tool 输出也 offload |

**这些是有意识的范围裁剪,不是遗漏。** 先把"v2 核心 + turn 层 carry-forward"跑通、消灭跨 turn 遗忘和 turn 内抛错;offload 作为下一阶段增益。

---

## 6. 不变式

- 消息流永远纯 raw、只追加;压缩态在独立表 + 进程内工作集。
- in-loop 折叠产物只在工作集,**绝不落消息流**。
- carry-forward 写独立态、read-time 组合,**绝不写消息流**。
- turn 末 carry-forward / 抽取 **永不抛错、永不返回 null**(代码 bug 当 bug 修)。
- HITL/abort:in-loop 折叠态由 `inFlightTurn` 续命;resume 从 raw 重折叠(自愈)。

---

## 7. 评估(沿用 V4 §12)

三组对照:A. 全 raw baseline / B. 现状 / C. V5。指标:`outcomeCorrect`、`turnsToCompletion`、`repeatToolCalls`、`contextLengthErrors`(**目标 0**)、`prefixTokensAvg`、**跨 turn 近因保真**(下一轮是否还记得上一轮结论 —— 直接针对你遇到的"忘记/重复")。门槛:outcome ≥ baseline 95%、`contextLengthErrors = 0`。

---

## 8. 迁移阶段

| 里程碑 | 内容 |
| --- | --- |
| **M0** | Benchmark suite(长单轮 + 多轮持久两类),跑现状 baseline |
| **M1** | in-loop 落定 v2 核心:`autoCompact` 作 step compactor,**剥离 turn 末写消息流路径**(删 `runTurnCompaction` 的 persist / boundary / `cb:cs:` id) |
| **M2** | turn 层 carry-forward:独立表 + turn 末写入 + `buildTurnInput` read-time 组合 `[carry-forward] + [R_{n-1} raw] + [tail]` |
| **M3** | 消息流去 v2 遗产(boundary meta / 合成 id);收敛/废弃 V4 typed entry |
| **M4** | 跑 benchmark,对门槛(§7);重点验"跨 turn 不忘" |
| **M5** | 切默认引擎为 V5 |
| **(future)** | offload + `view_turn`/`view_tool`:解 §5 三条限制 |

---

## 9. 与现有代码的关系

- **核心吸收(v2):** `autoCompact` / `microCompact` / `split-steps` / `summarize` → in-loop step compactor。**限定 in-loop,剥离 turn 末写消息流。**
- **turn 层补缺(取 v1 纪律):** `buildLoopInput` 的 read-time 组合骨架 + 后台 job enqueue 机制;carry-forward 内容换成 v2 叙事摘要(非 V4 typed entry)。
- **废弃:** v2 `runTurnCompaction` 的消息流持久化、`compact_boundary` meta、`cb:`/`cs:` 合成 id;V4 的 typed-entry 抽取分类。
- **推迟(future):** ToolDataStore offload、`view_turn`/`view_tool` 取回。
- **一句话:** v2 引擎管 turn 内(只在工作集),turn 层把 v2 的折叠摘要存进独立态、读取时拼 `[摘要 + R_{n-1} raw + tail]` —— 不碰消息流,offload 留到下一阶段。
