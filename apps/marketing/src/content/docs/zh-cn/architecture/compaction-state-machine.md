---
title: 压缩状态机（设计推导）
description: R1 loop 内 prepareStep 间的状态机定义、不变量、token 推算与决策逻辑——上下文压缩系统的形式化基础
lang: zh-cn
order: 18
---

## 文档定位

本文档是 [上下文压缩](./compaction) 的**设计推导**篇，从第一性原理出发，梳理压缩系统在单轮 ReAct
loop（R1）内的状态演化模型。

- **不是**：实现文档（实现见 `@zapvol/backend/src/agent/compaction/`）
- **不是**：架构概览（见 [上下文压缩](./compaction)）
- **是**：状态机的形式化定义、不变量、token 推算与决策逻辑

> 状态：WIP，持续推导。定稿后将同步更新 `compaction.md`。

---

## 1. 符号约定

### 1.1 消息类型

`prepareStep` 收到的 `messages: ModelMessage[]` 中出现的消息类型：

| 符号          | 含义                                                 |
| ------------- | ---------------------------------------------------- |
| `user`        | 用户输入消息                                         |
| `tool`        | LLM 输出的工具调用消息（一条消息可含 N 个 tool_use） |
| `tool_result` | 工具执行返回（每个 tool_use 对应一条）               |
| `text`        | LLM 输出文本（终止信号，R1 结束）                    |

> **关于终止信号**：除了纯 `text`，也可能是 `complete` 工具调用（subagent 通过 `complete`
> 投递最终结果）。两者形态不同但语义等价——都是"R1 结束"。后文统一用 `text` 指代终止分支，对整体状态机设计无影响。

> system prompt 由 AI SDK 外层另传，不在 `prepareStep` 的 messages 里。

### 1.2 状态符号

| 符号                      | 含义                                                                                                                                                                                                  |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `R_k`                     | 第 k 个 **R**ound（回合）。一个回合 = 用户一次提问触发的完整 ReAct 流程，从首次进 `prepareStep` 到 LLM 输出 `text` 终止                                                                               |
| `S_n`                     | 第 n 个 **S**tep 的状态。一个回合包含多个 step（S_1, S_2, ..., S_n），每个 step = 一次 `prepareStep` + 一次 LLM 调用 + 一次工具执行                                                                   |
| `S_n.msgs`                | 进入 `prepareStep` 时的 messages                                                                                                                                                                      |
| `S_n.Ct`                  | 进入 LLM 调用前已压缩的 toolCallId 集合（**C**ompression set for **t**ools）。每个 entry 隐含指向：(a) 压缩后的 (tool, tool_result) 替换形式（≤ `T_target` tokens）；(b) offload 存储中的完整原始数据 |
| `S_n.Cs`                  | 进入 LLM 调用前已被段摘要覆盖的 toolCallId 集合（**C**ompression set for **s**egments）。每个 entry 含 toolCallId 范围 + 单条段摘要 part + offload 路径                                               |
| `S_n.Cr`                  | 进入 LLM 调用前已被轮摘要覆盖的 round 索引集合（**C**ompression set for **r**ounds）。每个 entry 覆盖一个或多个完整 round，含一条 round summary message + offload 路径                                |
| `apply(msgs, Ct, Cs, Cr)` | 三层覆盖：Cr 优先 → Cs → Ct → raw。Cr 整对替换 round；Cs 替整段；Ct 替单 part 的 input/output                                                                                                         |
| `tokens(...)`             | js-tiktoken 精确测量                                                                                                                                                                                  |
| `tokens_n`                | S_n 的 LLM 调用返回的 `usage.totalTokens`（= input + output）                                                                                                                                         |
| `budget`                  | 触发压缩的 token 阈值。详细定义见 §1.3                                                                                                                                                                |
| `T_target`                | 压缩后 (tool, tool_result) 的目标 token 数。**v1 = 1500 tokens**（见 §7 + §11.3 Q7）                                                                                                                  |
| `T_min`                   | 候选最小体积。原始 < T_min 的工具不进候选（无压缩 ROI）。**v1 = 4500 tokens**（= 3 × T_target）                                                                                                       |
| `R_ceiling`               | hard ceiling 比例。单条工具超 `budget × R_ceiling` 强制进候选，不论新旧。建议 0.5（L0 失效时的安全网，见 §2.3）                                                                                       |

> **Round vs Step 关系**：`R_1` 包含 `S_1, S_2, ..., S_n`。本文档先聚焦 R_1 内的 step 间状态演化；跨 round（R_1 →
> R_2）的状态继承在 §9 跨轮持久化讨论。

### 1.3 容量与预算定义

`budget` 不是一个孤立的常量——它从模型上下文窗口出发，逐层扣除固定开销和安全余量得出。

#### 核心三元

| 中文               | English                  | 符号     | 含义                                                                             |
| ------------------ | ------------------------ | -------- | -------------------------------------------------------------------------------- |
| **上下文窗口**     | Context Window           | `W`      | 模型硬限制（Haiku 4.5 = 200K；Sonnet 4.6 / Opus 4.7 = 1M）                       |
| **有效上下文窗口** | Effective Context Window | `W_eff`  | `W` 减去固定开销（system prompt + tools 定义 + 输出预留），messages 实际可用空间 |
| **压缩预算**       | Compression Budget       | `budget` | `W_eff × ratio`，触发压缩的阈值（< W_eff，留余量给 in-flight 内容）              |

#### 固定开销与安全比例

| 名字                       | 符号                      | 默认值      | 说明                                                                                                                                                                                                             |
| -------------------------- | ------------------------- | ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 系统提示词开销             | `W_system`                | ~10K        | 实测：用 js-tiktoken 在 round 起手算一次                                                                                                                                                                         |
| 工具定义开销               | `W_tools`                 | ~5K         | 实测：注册工具数 × 各 schema 字节，可精确算                                                                                                                                                                      |
| 输出预留                   | `W_output`                | 8K          | 给 LLM 一次回答的空间（保守预留）                                                                                                                                                                                |
| 安全比例                   | `ratio`                   | 0.85        | 留 15% 余量给本步新增 tool_result + tokenizer 测量误差                                                                                                                                                           |
| **缓冲比例**（hysteresis） | `HYSTERESIS_TARGET_RATIO` | 0.85        | 触发压缩后**实际压到 budget × 此比例 才停**，留缓冲防颠簸（详见 §1.3 末段）                                                                                                                                      |
| 段摘要目标体积             | `T_segment_target`        | 3000 tokens | 每个 Cs 段摘要后的目标 token 数                                                                                                                                                                                  |
| 段摘要最小入选体积         | `T_segment_min`           | 5000 tokens | stage 体积 < 此值不进 B 路径（无 ROI）                                                                                                                                                                           |
| 轮摘要目标体积             | `T_round_target`          | 3000 tokens | 每个 Cr 轮摘要后的目标 token 数                                                                                                                                                                                  |
| 最新轮保护数               | `K_RECENT_ROUNDS_RAW`     | 1           | 最新 K 个**已结束** round 不进 Cr（agent 推理依赖近期上下文）；当前 in-progress round 自动豁免（user/assistant 对未闭合，无法 Cr）。K=1 含义：保护 R\_{n-1} + in-progress = 2 raw round 总（详见 §8.4.4.2 选型） |

#### 计算关系

```ts
const W_eff = W - (W_system + W_tools + W_output);
const budget = W_eff * ratio; // 触发阈值
const target = budget * HYSTERESIS_TARGET_RATIO; // 实际压缩停止条件（< budget）
```

#### 典型实例

| 模型                  | W    | W_eff | budget    | target    |
| --------------------- | ---- | ----- | --------- | --------- |
| Haiku 4.5             | 200K | ~177K | **~150K** | **~127K** |
| Sonnet 4.6 / Opus 4.7 | 1M   | ~977K | **~830K** | **~705K** |

#### 设计要点

1. **W_eff 动态算**：每个 round 起手基于实际 `W_system + W_tools` 计算一次，不是固化常数（system
   prompt 因任务/角色而异，tools 因 tier 配置而异）
2. **三层缓冲**：`budget < W_eff < W`——W_eff 给固定开销留位，budget 给 in-flight 内容留位
3. **ratio 单一比例**：不分轮次、不分模型，默认 0.85；如出现颠簸触发再上 hysteresis（见本节末段）
4. **保守 vs 激进**：Claude
   Code 内部用 ~93%（`effectiveWindow - 13K`）。我们 0.85 更保守，但留出空间给"本 step 已新增但未压缩的 tool_result"

#### Hysteresis：触发用 budget，停止用 target

朴素方案 `if (next_input > budget) 压到 next_input ≤ budget` 有**颠簸问题**：

```
Step N:   next_input = 150.1K → 触发，压到 149.9K
Step N+1: 加 5K tool_result → 154.9K，再触发，再压到 150K
Step N+2: 又加 5K → 155K，又触发……
```

每次触发都让 cache 从压缩位置失效，颠簸 = cache 反复失效 = 成本飙升。

**Hysteresis 方案**：

- **触发**：`next_input > budget`（不变）
- **停止**：`next_input ≤ target = budget × 0.85`（每次压"过头"，留出 buffer）

```
Step N:   next_input = 150.1K → 触发，压到 127K（target）
Step N+1: 加 5K → 132K（仍 < 150K budget）→ 不触发
Step N+2: 加 5K → 137K → 不触发
Step N+3: 加 5K → 142K → 不触发
Step N+4: 加 5K → 147K → 不触发
Step N+5: 加 5K → 152K → 触发，再压到 127K
```

颠簸频率从"每步触发"降到"每 ~5 步触发一次"。代价：每次压更深（多 22K 节省）。

#### 关键区分：budget vs target

| 用途                  | 阈值     | 含义                                                |
| --------------------- | -------- | --------------------------------------------------- |
| 触发压缩              | `budget` | 超过即触发本步压缩                                  |
| 各 tier 内停止        | `target` | 每个 tier 内压到 target 才停（不是 budget）         |
| 跨 tier 切换          | `target` | 一个 tier 没压到 target → 进下一 tier               |
| D4 ContextLengthError | `budget` | 全部 tier 跑完仍 > budget 才报错（target 没到不报） |

**这是不对称的**：触发宽松（budget），停止严格（target）。这就是 hysteresis 的本质。

---

## 2. 前置假设：分层防御

本状态机不是孤立工作的——它假定**工具源头的体积约束（L0）**已经存在。L0 + L1（本状态机）共同构成完整的工程防御。

### 2.1 L0 / L1 职责划分

| 层     | 职责                                   | 实现位置                                                       | 解决的问题            |
| ------ | -------------------------------------- | -------------------------------------------------------------- | --------------------- |
| **L0** | 工具自身限制单次输出体积               | 各工具内部（如 `read_file` 默认 cap 行数 + offset/limit 续读） | 单条工具返回过大      |
| **L1** | 累积超 budget 时压老的；单条爆容时兜底 | 本文档定义的状态机                                             | 多步累积；L0 漏网之鱼 |

L0 = prevention（前置防止），L1 = mitigation（事后缓解）。两者互补，缺一不可。

### 2.2 为什么 L0 不能替代 L1

L0 解决不了的三种情况：

1. **累积问题**：每条工具 5KB，30 步后 150KB —— 单条都没超 cap，但累积超 budget
2. **MCP 工具**：第三方工具源码我们改不了，无法注入 L0
3. **cap 与上下文不匹配**：静态 cap 不可能对所有场景都合适

### 2.3 L1 hard ceiling 的角色

§6 决策逻辑中的 hard ceiling（"单条 tool > `budget × R_ceiling` 一律候选"）是 **L0 失效时的安全网**，不是主路径：

- 大部分场景不会触发（L0 已经把单条体积压住）
- 触发即意味着 L0 漏了 —— L1 仍接得住，避免 Q4 兜底层被频繁惊动

这个分层让每一层的设计都更纯粹：L0 关注"单条该多大"（业务问题），L1 关注"累积该多压"（系统问题）。

### 2.4 工程含义

- L0 应在 `tools.md` / `new-tool.md` 的工具规范中明确要求：每个工具声明输出大小预期 + cap 策略
- L1 的 `R_ceiling` 默认值因此可以放宽（建议 0.5），承认它是 fallback 而非常态
- 缺失 L0 的工具应被 lint 警告（dev 模式可禁止）

---

## 3. R1 时间线

```
S_1:
  msgs = [user]
  Ct   = ∅
  → LLM(apply(msgs, ∅))
  ← tool × N                    （假设 LLM 走工具分支）
  → 执行 → tool_result × N

S_2:
  msgs = [user, tool × N, tool_result × N]
  Ct   = ?                      ← 决策点
  → LLM(apply(msgs, Ct))
  ← tool × M  或  text
       ↓             ↓
   执行 → S_3       R1 结束

...

S_n:
  ← text → R1 结束
```

每个 step 由三部分组成：

1. **prepareStep**：决定 `Ct_n`，产出 `apply(S_n.msgs, Ct_n)` 送给 LLM
2. **LLM 调用**：返回 `tool × N` 或 `text`
3. **工具执行**（仅 tool 分支）：产出 `tool_result × N`，追加到 `msgs`

---

## 4. 三条硬不变量

| #   | 不变量                                       | 由谁保证           | 违反后果                      |
| --- | -------------------------------------------- | ------------------ | ----------------------------- |
| 1   | **追加性**：`S_{n+1}.msgs ⊇ S_n.msgs`        | AI SDK             | 历史被改写，agent 失忆        |
| 2   | **单调性**：`S_{n+1}.Ct ⊇ S_n.Ct`            | 我们的设计         | agent 推理跳变 + cache 全失效 |
| 3   | **确定性**：`apply(msgs, Ct)` byte-identical | 我们的设计（缓存） | Anthropic prompt cache 全失效 |

**为什么 #2 必须**：若解压（Ct 收缩），同一工具 agent 看到两次不同内容（先压缩版、后 raw），形成噪声推理；同时收缩 Ct
= 上下文增大，与"超 budget 才触发压缩"的前提自相矛盾。

**为什么 #3 必须**：LLM 压缩非确定，今天压"abc"出"摘要A"，明天可能出"摘要A'"。S*n 用 A、S*{n+1} 重做出 A'
→ 同一 toolCallId 两次字节不同 → cache 全段失效。**缓存不是优化，是正确性约束**。

---

## 5. Token 推算

LLM 返回的 `tokens_n = usage.totalTokens` = input + output：

- input = `tokens(apply(S_n.msgs, Ct_n))`
- output = `tokens(tool × N)` ← 即 LLM 输出本身

**关键事实**：`tokens_n` 已经包含了 `tool × N` 那一截。

下一步输入推算：

```
S_{n+1}.msgs = S_n.msgs + [tool × N] + [tool_result × N]

如果 Ct_{n+1} = Ct_n（不新压）:
  S_{n+1} 实际 input
    = tokens(apply(S_n.msgs, Ct_n)) + tokens(tool × N) + tokens(tool_result × N)
    = input_n                       + output_n         + tokens(tool_result × N)
    = tokens_n                                         + tokens(tool_result × N)
```

**干净结论**：

```
next_input ≈ tokens_n + tokens(new tool_result × N)
```

> 测量基于 js-tiktoken，是精确值不是估算。

#### tokens(new tool_result × N) 的实现

倒序扫 raw_msgs，**统计末尾所有未送 LLM 的消息**（user 或 tool），遇到 `assistant` 即停（上次 LLM 调用的输出终点）：

```ts
function countNextStepInputTokens(rawMsgs: ModelMessage[]): number {
  let total = 0;
  for (let i = rawMsgs.length - 1; i >= 0; i--) {
    if (rawMsgs[i].role === "assistant") break; // 上次 LLM 输出终点
    total += tokens(rawMsgs[i]); // user 或 tool 都计入
  }
  return total;
}

function countNextInput(rawMsgs: ModelMessage[], tokens_n: number | null): number {
  if (tokens_n === null) {
    // S_1：没有上一步实测，全量算（rawMsgs = [user]，很小）
    return tokens(rawMsgs);
  }
  return tokens_n + countNextStepInputTokens(rawMsgs);
}
```

**为什么 (a) 现场算优于其他方案**：

| 方案                              | 评估                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------- |
| (a) prepareStep 现场算            | **采用**。每步新增小（几 KB），js-tiktoken sub-ms 级；无状态、无 schema 污染 |
| (b) tool 执行时记字段             | 修改 ToolUIPart schema，与 AI SDK 紧耦合，不必要                             |
| (c) 全量重算 `tokens(apply(...))` | 50K+ msgs 每步 tokenize = 100s ms 浪费，无信息收益                           |

**统一规则覆盖三种场景**：

| 末尾是什么                   | 含义                                            | 增量构成                        |
| ---------------------------- | ----------------------------------------------- | ------------------------------- |
| `tool`（轮内常规）           | S_n+1，LLM 刚返回 tool_use 且执行完             | tokens(tool_result × N)         |
| `user`，前一条是 `assistant` | R\_{n+1}.S_1 正常起手（R_n 已 text 终止）       | tokens(user)                    |
| `user`，前面有 `tool` 串     | R*n 中断后 R*{n+1} 接管（user 中断 + 切上下文） | tokens(user) + tokens(tool × N) |

一律靠"倒序走，遇 assistant 即停"覆盖，不需特例分支。

**Edge cases**：

- **S_1（首轮首步）**：`tokens_n = null`，走全量分支（rawMsgs 只含 [user]）
- **LLM 返回 text 终止**：R 结束不进下一 prepareStep，函数不被调用
- **多 tool_use 并发**：倒序连续吃 N 条 tool message
- **理论错位**（tool 后又有 assistant）：break 兜底，已统计的 tail 即为答案

---

## 6. 决策逻辑

> 本节给出 **Ct-only** 的基础决策骨架。完整版本（叠加 Cs 兜底分支）在 §8.7.2。
>
> 候选选择和压缩动作都发生在 `toUIMessages` 转换后的 **UIMessage[parts]** 工作空间——具体数据结构事实见 §8.7.1.1。

```ts
function prepareStep(rawMsgs: ModelMessage[]): ModelMessage[] {
  // 用上一步 LLM 实测 tokens 推算本步输入
  const nextInput = tokens_n + tokens(newToolResults);

  const CtNext =
    nextInput <= budget // 触发用 budget
      ? Ct_n
      : expandCompression(rawMsgs, Ct_n, nextInput);

  // apply 内部走 toUIMessages → 改写 → toModelMessages
  return apply(rawMsgs, CtNext, Cs_n);
}

function expandCompression(rawMsgs: ModelMessage[], Ct: Set<string>, nextInput: number): Set<string> {
  const uiMsgs = toUIMessages(rawMsgs);

  // 候选空间：assistant UIMessage 里的 ToolUIPart（除 write_todos）
  const allToolParts: ToolUIPart[] = uiMsgs
    .filter((ui) => ui.role === "assistant")
    .flatMap((ui) => ui.parts.filter(isToolUIPart))
    .filter((p) => p.toolName !== "write_todos");

  // 候选规则：未压 + 体积 ≥ T_min
  const candidates = allToolParts.filter((p) => !Ct.has(p.toolCallId) && size(p) >= T_min);

  // hard ceiling 优先 + 余下 oldest-first（按出现顺序）
  const priority = candidates.filter((p) => size(p) > budget * R_ceiling);
  const rest = candidates.filter((p) => !priority.includes(p));
  const queue: ToolUIPart[] = [...priority, ...rest];

  const CtNext = new Set(Ct);
  let estimatedInput = nextInput;

  for (const p of queue) {
    if (estimatedInput <= target) break; // 停止用 target（hysteresis，§1.3 末段）
    CtNext.add(p.toolCallId); // 触发实际压缩动作（见 §7）
    estimatedInput -= size(p) - T_target; // 估算节省
  }

  // queue 耗尽仍 > target → 由 prepareStep 上层 fall through 到 §8 跨工具摘要
  return CtNext;
}

function size(p: ToolUIPart): number {
  return tokens(p.input) + tokens(p.output);
}
```

**关键点**：

- `rawMsgs` 是 ModelMessage[]（AI
  SDK 提供），但候选枚举在 UIMessage 工作空间，因为 ToolUIPart 是 input/output 配对的最小单元
- `size(p)` = `tokens(p.input) + tokens(p.output)`——一个 ToolUIPart 的总 token 体积
- "oldest-first" = 按 part 在 `assistant.parts` 数组中的出现顺序（数组下标小的在前）
- `write_todos` 工具不进候选（任务结构脊柱，永不压）
- **Hysteresis**：trigger threshold 是 `budget`，stop condition 是 `target`（< budget），见 §1.3 末段
- 完整 4-phase 流程（Restore + Check + Expand + Send）+ Cs 兜底分支见 §8.7.2

---

## 7. 压缩方式

每当 `toolCallId` 被加入 Ct，触发对应 (tool, tool_result) 对的"实际压缩动作"。压缩动作的目标：**输出 ≤ T_target
tokens 的可缓存替换形式 + 落盘 offload 文件**。

### 7.1 通用约束（所有路径必须满足）

> **截断不是字符串切割。** 任何路径产出的压缩版必须仍然是一个**符合该工具 response schema 的合法结构**——能被 JSON
> parser 正确解析，能被下游 LLM 当作 tool_result 读取，schema 字段类型不被破坏。

具体含义：

- **不**对序列化后的 JSON 字符串做 `slice(0, N)`——会切出无效 JSON
- **是**对结构内部的 large fields（长字符串、长数组）做 in-place 截断，外层 schema 保持完整
- **是**保留所有非 large 标量字段（path / id / status / count 等典型 anchor）
- **是**为被截断的字段补元数据：`{"_truncated_from": 51200, "_offload_path": "..."}`

举例 —— grep 工具压缩前后：

```jsonc
// 原始（30KB）
{ "matches": [{file, line, snippet}, ... × 800], "total": 800, "elapsed_ms": 234 }

// 错误的"dumb 截断"（破坏 schema）
"{\"matches\":[{\"file\":\"a.ts\",\"line\":42,\"snip..."     ← 无效 JSON

// 正确的结构化截断（schema 完整）
{
  "matches": [{file, line, snippet}, ... × 20],     // 仅留前 20 条
  "total": 800,                                     // 元数据保留
  "elapsed_ms": 234,
  "_truncated": { "matches_omitted": 780 },
  "_offload_path": "/offload/grep_xyz.json"
}
```

### 7.2 三层路径（主 → 兜底 → 紧急）

| 层       | 路径                                      | 何时使用                           | 信息密度                               |
| -------- | ----------------------------------------- | ---------------------------------- | -------------------------------------- |
| **主**   | LLM 摘要（工具自定义 `compact()` 钩子）   | 工具有 compact 钩子且 LLM 调用成功 | 高（语义重写，跨段综合）               |
| **兜底** | 工具特定结构化截断（按工具类型默认行为）  | 工具无 compact 钩子，或 LLM 失败   | 中（保前 N + 末 M + 关键结构）         |
| **紧急** | 通用结构化截断（schema-aware 字段级截断） | 兜底也失败（如未注册的 MCP 工具）  | 低（保 schema 形态，丢失内容选择智能） |

### 7.3 主路径：LLM 摘要

由工具自身 `compact(input, output, hint, ctx)` 钩子触发。要求：

- **anchor-preserving**：必须保留 file paths / line numbers / identifiers / IDs（在压缩 system prompt 中强制）
- **structured**：输出符合该工具的 response schema（保 schema 完整性，下游 LLM 仍能正确读取）
- **self-describing**：含 `_compacted: true` 标记和 `_offload_path` 引用
- **anchor over narrative**：宁可列 anchor 不可写散文（agent 用 anchor 重读，不用读总结）

### 7.4 兜底：工具特定结构化截断

工具未定义 compact 钩子时按工具类型应用默认截断策略，**截断作用于 schema 内的特定字段**：

- `read_file` → `content` 字段截前 N 行 + 末 M 行；其他字段（`path`、`total_lines`）保留
- `grep` → `matches` 数组截前 X 项；`total`、`elapsed_ms` 保留
- `bash` → `stdout` 截前 M 行 + `stderr` 截末 N 行；`exit_code`、`duration` 保留
- 通用类工具 → 见 §7.5

### 7.5 紧急：通用结构化截断

兜底失败的最后一道（如未注册的 MCP 工具，无法获知 schema 字段语义）。算法：

1. 解析 tool_result 为 JSON tree
2. 遍历 leaves，按字节体积排序
3. 对**长字符串** leaf：保前 2/3 T_target chars + "...[truncated K chars]" + 末 1/3 T_target chars
4. 对**长数组** leaf：保前 K 项 + `{"_omitted": N}` 占位 + 末 L 项
5. 对**短标量** leaf（路径、ID、count 等）：原样保留
6. 重新序列化，附加 `_offload_path` 字段

输出仍是合法 JSON，外层 schema 不变，只有内部大字段被截。

### 7.6 与不变量的对齐

| 不变量                         | 压缩方式如何满足                                               |
| ------------------------------ | -------------------------------------------------------------- |
| **#2 单调性**                  | 任一路径成功后必更新 Ct；失败回退 raw（不进 Ct）               |
| **#3 确定性**                  | LLM 路径必走缓存（同 toolCallId 必产同字节）；截断路径天然确定 |
| **#1 schema 合规**（隐式新增） | 见 §7.1 通用约束                                               |

### 7.7 offload 文件的角色

- 任一路径都必须先把 raw `(input, output)` 写入 offload 存储，再做压缩
- 压缩版的 `_offload_path` 字段是**唯一对外暴露的恢复入口**
- agent 真要细节就 `read_file(_offload_path)`——把"压缩"和"细节可恢复"在系统层解耦
- 暂未约束 offload 存储的实现（沙箱文件 / 对象存储等），只要满足"可读回原始字节"

---

## 8. Queue 耗尽与跨工具摘要

§6 决策逻辑里有一个尾巴："若 queue 耗尽仍超 budget，进兜底"。这一节定义那个兜底。

### 8.1 容量上限的硬数学

单回合工程上限：100 step × 5 tool = **500 个 tool 调用**。

压缩后单工具体积下界：

- 小工具（< T_min = 4500 tokens）→ 原样保留，平均 500 tokens
- 大工具（≥ T_min）→ 压到 T_target = 1500 tokens

典型混合（70% 小 / 30% 大）：

- 350 × 500 + 150 × 1500 = 175K + 225K = **400K tokens**

这是"全部能压的都压完"之后的下界。

### 8.2 对照预算

| 模型                        | window | budget (×0.8) | 500 tool 后状态                       |
| --------------------------- | ------ | ------------- | ------------------------------------- |
| Haiku 4.5（200K）           | 200K   | 160K          | 在 step ~40 就用完，剩 60 step 跑不下 |
| Sonnet 4.6 / Opus 4.7（1M） | 1M     | 800K          | 还剩 400K 余量，能跑完 100 step       |

不同工作模式下的耗尽 step：

| 模式                           | 平均工具大小          | 200K budget 耗尽    | 1M budget 耗尽      |
| ------------------------------ | --------------------- | ------------------- | ------------------- |
| 轻探索（多次小 grep）          | 200 tokens            | step ~160（不耗尽） | 不耗尽              |
| 一般 codegen（混合）           | 800 tokens            | step ~40            | step ~200（不耗尽） |
| 重数据（read 大文件 / 抓网页） | 1500 tokens（压缩后） | step ~21            | step ~106           |
| 病态（每步 5 个大工具）        | 7500 / step           | step ~21            | step ~106           |

### 8.3 设计含义

**Queue 耗尽不是异常分支，是 200K-class 模型的常态**：

- BUA agent（浏览器抓页面）→ 每步 1-2 个 ~5K tool_result，**很容易撞到耗尽**
- Codegen agent → 平均偏小，问题中等
- 简单 chat with tools → 几乎不撞到

跨工具摘要必须作为 **first-class 设计**，不能定位为 emergency。

### 8.4 双路径方案：A（线性切段）+ B（stage-aware）

| 方案                    | 机制                                                  | 触发                      | 压缩比 |
| ----------------------- | ----------------------------------------------------- | ------------------------- | ------ |
| **B. Stage-aware 摘要** | 按 `write_todos` 边界分组，每段压成 1 条摘要消息      | 任务有显式 stage 结构     | 10-25× |
| **A. 线性切段摘要**     | 无 stage 边界时，按 token 体积找切点，分段做 LLM 摘要 | 无 stage 结构（fallback） | 5-10×  |

**B 优先**——任务有 stage 时按 stage 切，语义边界天然清晰，agent 推理时也好定位。

**A 兜底**——无 stage 时按位置切，仍能走通。

#### 8.4.1 B 路径精确规则（基于 `write_todos`）

**Stage 的定义**：**单个 R 内**两次相邻 `write_todos` 调用之间的所有 (tool, tool_result) 对。

> **关键约束（v1）**：Stage 不跨 R。详见 §8.4.1.1 "Cs vs Cr 的作用域分工"。

```
单个 R 内的 stage 结构：

[R 起手 user message]
  ↓
[R.assistant.parts 累积]
  ↓
[tools...]                    ← Stage_0（R 起手到首次 write_todos）
  ↓
[write_todos]                 ← stage 边界
  ↓
[tools...]                    ← Stage_1
  ↓
[write_todos]                 ← stage 边界
  ↓
[tools...]                    ← Stage_2（开放到 R 终止）
  ↓
[R 末 text 终止]
```

**关键规则**：

1. **`write_todos` 自身永不压缩**——任务结构的"脊柱"，agent 任何时候都要看到。每次调用约 ~500 tokens，便宜
2. **只压缩 closed stage**（被同 R 内两个 write_todos 夹住的）—— Stage_2 是开放的，**永远不进 B 路径**
3. **Stage_0 是 closed**（同 R 内首个 write_todos 关闭它）—— 仍可压
4. **每个 closed stage 压成 1 条 segment 摘要消息**（≤ T_segment_target = 3000 tokens）
5. **跨 R 的 stage 不存在**（v1）—— 一个 R 末未关闭的 stage 不会延续到下一 R 形成跨 R closed stage

**B 路径的适用条件**：

```
适用（按 R 分别评估）：
  - 某 R 内存在 ≥ 2 次 write_todos 调用（至少有 1 个 R 内 closed stage）
  - 该 closed stage 的 token 总量 ≥ T_segment_min（建议 5000 tokens）
全部 R 都不满足 → fall through 到 A 路径
```

`T_segment_min` 防御 "stage 太小没压缩 ROI"——3 个 tool 的小 stage 压成 3000 tokens 反而更大。

**多个 closed stage 的压缩顺序**：oldest stage first（与 Ct 一致的局部性原则）。**压够即停**（与 Ct 一致）：

```ts
function expandSegmentSummaryViaStage(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  nextInput: number,
): Set<CsEntry> {
  const uiMsgs = toUIMessages(rawMsgs);
  const rounds = collectRounds(uiMsgs);

  // 按 R 分别扫，每 R 内独立识别 closed stage
  const closedStages: Stage[] = [];
  for (const round of rounds) {
    if (round.assistantMsg === null) continue; // 当前 in-progress R 不出 stage
    closedStages.push(...findClosedStagesInRound(round));
  }

  const candidates = closedStages
    .filter((s) => s.totalTokens >= T_segment_min)
    .filter((s) => !isStageInCs(s, Cs))
    .sort((a, b) => a.firstPartIndex - b.firstPartIndex); // oldest-first

  const csNew = new Set(Cs);
  let estimatedInput = nextInput;

  for (const stage of candidates) {
    if (estimatedInput <= target) break; // hysteresis 停止用 target
    csNew.add(makeStageCsEntry(stage)); // 触发 LLM 段摘要
    estimatedInput -= countEffectiveSegmentTokens(stage, Ct) - T_segment_target;
  }

  // candidates 耗尽仍 > target → 由上层 fall through 到 A → Cr → §8.4.5 D-tier
  return csNew;
}

// findClosedStagesInRound：仅在单个 R 内识别 closed stage
function findClosedStagesInRound(round: Round): Stage[] {
  const stages: Stage[] = [];
  let prevWriteTodosIdx: number | null = -1; // -1 = R 起手（虚拟边界）
  for (let i = 0; i < round.assistantMsg.parts.length; i++) {
    const part = round.assistantMsg.parts[i];
    if (isToolUIPart(part) && part.toolName === "write_todos") {
      if (prevWriteTodosIdx !== null && prevWriteTodosIdx >= -1) {
        // closed stage 从 prevWriteTodosIdx + 1 到 i - 1
        stages.push(makeStage(round, prevWriteTodosIdx + 1, i - 1));
      }
      prevWriteTodosIdx = i;
    }
  }
  // 最后一个 write_todos 之后到 R 末是 open stage，不入 closedStages
  return stages;
}
```

**Fall-through 判定表**：

| 条件                                                 | 走哪条 |
| ---------------------------------------------------- | ------ |
| 至少 1 个 R 内有 closed stage 且体积 ≥ T_segment_min | B      |
| 0 R 有 closed stage（每 R 最多 1 次 write_todos）    | A      |
| 有 closed stage 但都 < T_segment_min                 | A      |

##### 8.4.1.1 Cs vs Cr 的作用域分工

> 为什么 v1 把 Cs 限制在 R 内，跨 R 的累积留给 Cr 处理？这是为了让压缩层和系统的累积维度对齐。

###### 系统的两个独立累积维度

| 维度         | 累积单位                                                 | 增长来源                |
| ------------ | -------------------------------------------------------- | ----------------------- |
| **R 内累积** | 多个 step（每 step 加 1 个 tool_use + N 个 tool_result） | agent 自己的 ReAct 循环 |
| **R 间累积** | 多个 R                                                   | 用户持续提问            |

两个维度都让上下文变大，但**性质完全不同**：

- R 内 = agent 思路展开
- R 间 = 用户对话推进

###### 三层压缩与累积维度的天然映射

| 层     | 压缩单位                      | 主战场                                             |
| ------ | ----------------------------- | -------------------------------------------------- |
| **Ct** | 单个 ToolUIPart               | **R 内**（一步多工具，单个工具体积可能大）         |
| **Cs** | 多个连续 ToolUIPart（一段）   | **R 内**（一个 R 里多步累积出长链，按 stage 切段） |
| **Cr** | 整个 R 对（user + assistant） | **R 间**（多 R 累积老历史）                        |

**逻辑天然分工**：

- R 内压不动了 → Cs 段摘要（仍 R 内）
- R 间累积太多 → Cr 整轮折叠（跨 R）

###### 为什么 Cs 不应跨 R

经验观察：典型 agent 工作模式中，`write_todos` 调用通常在同一 R 内完成 plan 周期：

| 模式                  | write_todos 频率  | stage 是否跨 R                                      |
| --------------------- | ----------------- | --------------------------------------------------- |
| 每 R 开头新 plan      | 1 次/R            | open stage 在 R 末终止，**不形成跨 R closed stage** |
| 每 R 开头 + 中段进度  | 2-3 次/R          | 同 R 内多个 closed stages                           |
| 长任务跨多 R 持续推进 | 偶尔在 checkpoint | **可能**形成跨 R 的逻辑 stage（罕见）               |

绝大多数场景 stage 自然 R-bounded。把 Cs 限 R 内符合典型设计契约，且消除 cross-R 边界情况的代码复杂度。

###### 跨 R 长任务的处理路径

罕见的跨 R 长任务场景（如 React debug 多轮跟进）下：

| 处理         | 描述                                                       |
| ------------ | ---------------------------------------------------------- |
| Cs（B 路径） | 该 R 内不形成 closed stage（只有 1 次 write_todos）→ 跳过  |
| Cs（A 路径） | 在每 R 内按 token 累加切段，**段内只含同 R 内 ToolUIPart** |
| **Cr**       | R 数累积超 budget 时，整 R 折叠                            |

**牺牲**：跨 R 大任务的 B 摘要质量略降（拆成多个 R 内段）。 **收益**：apply /
collectClosedStages 实现简化、心智模型清晰、empty-parts guard 不需要。

###### 简化后的不变量

| 不变量                       | R-bounded Cs 的表现                                             |
| ---------------------------- | --------------------------------------------------------------- |
| **#5 part 对齐**             | Cs entry 的 tool_range 必在**同一 R 的 assistant.parts 内连续** |
| **R 单调性**（新增）         | Cs entry 的 toolRange 内所有 toolCallId **同属一个 R**          |
| **emittedSegments 作用域**   | per-round（每 R 重置），不跨 R 共享                             |
| **assistant 不会被 Cs 吃空** | step-start / text 等非 tool part 必留 → 无需 empty-parts guard  |

###### 与 A 路径的一致性

A 路径（§8.4.2）也按 R 边界工作——遇到 user message 强制 close 当前 segment。**两个路径都 R-bounded，行为统一**。

#### 8.4.2 A 路径精确规则（线性切段）

无 write_todos 或 closed
stage 全部太小时，A 路径接管。核心思路：**oldest-first 累加 ToolUIPart 的 token，达到阈值就切段**。

**算法参数**：

| 参数                           | 取值                                | 说明                                          |
| ------------------------------ | ----------------------------------- | --------------------------------------------- |
| `SEGMENT_LINEAR_CUTOFF_TOKENS` | `T_segment_min × 1.5` ≈ 7500 tokens | 累加到此体积就切段，确保压缩后省 ~4500 tokens |
| `T_segment_min`                | 5000 tokens                         | 段内不足此体积直接放弃（无 ROI）              |
| `T_segment_target`             | 3000 tokens                         | 段摘要后的目标体积（与 B 一致）               |

**强制切段边界**（即使没到目标体积也强制 close 当前段）：

1. **R 边界（新 round 起手）** —— A 路径**不跨 R**（与 Cs B 路径一致，见 §8.4.1.1）
2. **遇到 `write_todos` part** —— 任务结构脊柱不能被 A 段跨越
3. **遇到已被某 Cs entry 覆盖的 part** —— 已压不可再压

```ts
function expandSegmentSummaryViaLinear(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  nextInput: number,
): Set<CsEntry> {
  const SEGMENT_LINEAR_CUTOFF_TOKENS = T_segment_min * 1.5; // ≈ 7500
  const uiMsgs = toUIMessages(rawMsgs);
  const rounds = collectRounds(uiMsgs); // 按 R 分组

  const csNew = new Set(Cs);
  let acc: ToolUIPart[] = [];
  let accTokens = 0;
  let estimatedInput = nextInput;

  const tryCloseSegment = (): void => {
    if (accTokens < T_segment_min) {
      acc = [];
      accTokens = 0;
      return; // 不够 ROI，丢弃
    }
    csNew.add({
      id: `linear_seg_${csNew.size}`,
      toolRange: new Set(acc.map((p) => p.toolCallId)),
      summaryPart: makeSegmentSummary(acc), // LLM 调用 + 写 .stage.json
      offloadPath: writeOffload(acc),
    });
    estimatedInput -= accTokens - T_segment_target;
    acc = [];
    accTokens = 0;
  };

  // 按 round 迭代——A segment 不跨 R
  outer: for (const round of rounds) {
    if (round.assistantMsg === null) continue; // current in-progress R 跳过

    for (const part of round.assistantMsg.parts) {
      if (!isToolUIPart(part)) continue;

      // 边界 1: write_todos 强制切段
      if (part.toolName === "write_todos") {
        tryCloseSegment();
        continue;
      }

      // 边界 2: 已被某 Cs entry 覆盖（含本次新加的）→ 强制切段
      if (findCsEntry(part.toolCallId, csNew) !== undefined) {
        tryCloseSegment();
        continue;
      }

      acc.push(part);
      accTokens += Ct.has(part.toolCallId) ? T_target : size(part);

      if (accTokens >= SEGMENT_LINEAR_CUTOFF_TOKENS) {
        tryCloseSegment();
        if (estimatedInput <= target) break outer;
      }
    }

    // 边界 3（R 边界）: 离开当前 R 前强制切段
    tryCloseSegment();
  }

  return csNew;
}
```

**算法特征**：

- **part 对齐天然满足**：所有切段都在 ToolUIPart 边界（不变量 #5）
- **不跨 write_todos / 不跨 R / 不重叠 Cs**：3 条强制切段边界保证
- **R 单调性**：每个 segment 的 toolCallIds 同属一个 R（与 §8.4.1 B 路径一致）
- **段内非 tool part 留原位**：apply 替换 ToolUIPart，step-start / text 不动（路径 1 透传）

#### 8.4.3 B 与 A 的统一调度入口

```ts
function expandSegmentSummary(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  nextInput: number,
): Set<CsEntry> {
  // B 路径优先
  if (isBPathApplicable(rawMsgs, Cs)) {
    const csAfterB = expandSegmentSummaryViaStage(rawMsgs, Ct, Cs, nextInput);
    const inputAfterB = tokens(apply(rawMsgs, Ct, csAfterB));
    if (inputAfterB <= target) return csAfterB;
    // B 压完仍超，继续走 A（在 csAfterB 基础上）
    return expandSegmentSummaryViaLinear(rawMsgs, Ct, csAfterB, inputAfterB);
  }
  // 直接走 A
  return expandSegmentSummaryViaLinear(rawMsgs, Ct, Cs, nextInput);
}

function isBPathApplicable(rawMsgs: ModelMessage[], Cs: Set<CsEntry>): boolean {
  const stages = collectClosedStages(rawMsgs).filter((s) => !isStageInCs(s, Cs));
  return stages.some((s) => s.totalTokens >= T_segment_min);
}
```

**调度顺序**：B 优先（语义边界更清晰）→ B 不够就在 B 的结果上叠 A → A 兜底 → 仍不够进 §8.4.4 Cr 路径 →
Cr 仍不够进 §8.4.5 D-tier 失败兜底。

#### 8.4.4 Cr 路径（轮摘要）

**触发场景**：Ct +
Cs 都跑完仍超 target，意味着累积多轮历史本身已超 budget——单 R 内的优化吃完了，需要把整个旧 R 折叠成一条摘要。

##### 8.4.4.1 Cr 解决的问题

| 累计 R 数 | Ct + Cs 后总量（25K/R 估算） | Cr 后总量（保护最新 K=1 已结束 + 1 个 in-progress，其余 3K/R） |
| --------- | ---------------------------- | -------------------------------------------------------------- |
| 5 R       | 125K                         | 2×25K + 3×3K = 59K                                             |
| 10 R      | 250K                         | 2×25K + 8×3K = 74K                                             |
| 30 R      | 750K                         | 2×25K + 28×3K = 134K                                           |
| 100 R     | 2.5M                         | 2×25K + 98×3K = 344K                                           |

**Cr 是从 demo-grade 撑到 production-grade 的关键层**——没有 Cr，30+ 轮对话即使在 1M 模型上也撞墙。

##### 8.4.4.2 Round 的边界与候选筛选

每个 round = 一对相邻的 (user UIMessage, assistant UIMessage)。round 索引从 0 开始（R_1 → idx 0）。

**保护规则**（不进 Cr 候选）：

1. **最新 `K_RECENT_ROUNDS_RAW = 1` 个已结束 round** —— 仅紧邻的 R\_{n-1} 对 agent 推理链有结构性强依赖
2. **当前 in-progress round** —— user/assistant 对未闭合，结构上无法 Cr（`assistantMsg === null`，由 `collectRounds`
   自动剔除）

> **K=1 选型**：保护 R\_{n-1} 1 轮已结束 + 1 个 in-progress = **总 2 raw round**。
>
> - **依赖距离经验**：仅 R*{n-1} 对推理链有结构性强依赖（"我刚才做了 X，现在..."）；重复同质场景（BUA 连续操作浏览器、长 ReAct 循环）下 R*{n-2} 与 R\_{n-1} 高度同质，落 Cr
>   summary 完全够用。
> - **token 经济**：每 round 多 step 时体积大（5 step×4K ≈ 20K），K=2 即 3 raw round ≈ 60K，几乎吃满 35K
>   budget。K=1 即 2 raw round ≈ 40K，给 working set 留出最多可用预算。
> - hysteresis + per-tool 体积保护已防止 R*{n-1} 自身被压；不需要靠 K 保 R*{n-1}。

**示例**（K=1）：

| n（已结束 R 数 + 当前 in-progress） | 受保护的 idx | Cr 候选 idx     |
| ----------------------------------- | ------------ | --------------- |
| 3 (R_1..R_3 完成 + R_4 进行)        | 2, 3         | 0-1（R_1..R_2） |
| 4 (R_1..R_4 完成 + R_5 进行)        | 3, 4         | 0-2（R_1..R_3） |
| 10 (R_1..R_10 完成 + R_11 进行)     | 9, 10        | 0-8（R_1..R_9） |

Cr 至少需要 2 个 round（1 个已结束 + 1 个 in-progress）才有候选触发——这个最低门槛防止过早 round 摘要。

##### 8.4.4.3 算法实现

```ts
type Round = {
  index: number; // 0 起，对应 R_{index+1}
  userMsg: UIMessage; // role: "user"
  assistantMsg: UIMessage | null; // role: "assistant"，null = current in-progress 还未填
  totalTokens: number;
};

function collectRounds(uiMsgs: UIMessage[]): Round[] {
  const rounds: Round[] = [];
  for (let i = 0; i < uiMsgs.length; i += 2) {
    const userMsg = uiMsgs[i];
    if (userMsg?.role !== "user") break; // 结构破坏，停
    const assistantMsg = uiMsgs[i + 1];
    rounds.push({
      index: rounds.length,
      userMsg,
      assistantMsg: assistantMsg?.role === "assistant" ? assistantMsg : null,
      totalTokens: tokens(userMsg) + (assistantMsg ? tokens(assistantMsg) : 0),
    });
  }
  return rounds;
}

function expandRoundSummary(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  Cr: Set<CrEntry>,
  nextInput: number,
): Set<CrEntry> {
  const uiMsgs = toUIMessages(rawMsgs);
  const rounds = collectRounds(uiMsgs);

  // 候选筛选：已结束 + 非最新 K + 未在 Cr
  const candidates = rounds.filter((r, idx) => {
    if (r.assistantMsg === null) return false; // current in-progress 不入候选（结构上无法 Cr）
    if (idx >= rounds.length - K_RECENT_ROUNDS_RAW - 1)
      // 减 1 是因为 in-progress 也算
      return false;
    if (isRoundInCr(idx, Cr)) return false;
    return true;
  });

  // oldest-first（候选自然按 idx 升序）
  const crNew = new Set(Cr);
  let estimatedInput = nextInput;

  for (const round of candidates) {
    if (estimatedInput <= target) break;

    crNew.add({
      id: `round_seg_${crNew.size}`,
      roundRange: { first: round.index, last: round.index }, // 逐 R 压（v1）
      summaryMessage: makeRoundSummaryOrDrop(round), // LLM 调用，写 .round.json
      offloadPath: writeRoundOffload(round),
    });

    // 用 effective tokens（考虑 round 内已被 Ct/Cs 压缩的 part，见 §8.4.6）
    estimatedInput -= countEffectiveRoundTokens(round, Ct, Cs) - T_round_target;
  }

  return crNew;
}

function isRoundInCr(roundIdx: number, Cr: Set<CrEntry>): boolean {
  for (const e of Cr) {
    if (roundIdx >= e.roundRange.first && roundIdx <= e.roundRange.last) return true;
  }
  return false;
}
```

##### 8.4.4.4 Round summary 形态

固定 schema（不依赖工具语义）：

```jsonc
{
  "_round_summary": true,
  "round_range": [3, 3], // first === last（v1 逐 R）
  "user_question": "...", // 该 R 用户问什么（凝练复述）
  "agent_outcome": "...", // agent 给的最终回应
  "decisions": ["...", "..."], // 关键决策列表
  "anchors": ["a.ts:42", "issue#123"], // 文件路径 / id / 数字
  "unresolved": ["..."], // 遗留问题
  "_offload_path": "...", // 完整 R 内容
}
```

LLM 摘要走和 §7.2 同样的 anchor-preserving + structured 原则。失败回退同 §8.4.5 D-tier 模式：`makeRoundSummaryOrDrop`
在 LLM 失败 → 退化为固定 placeholder（无 LLM）。

##### 8.4.4.5 与统一调度的整合

更新 §8.4.3 调度（已变签名）：

```ts
function expandCrossLayer(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  Cr: Set<CrEntry>,
  nextInput: number,
): { Cs: Set<CsEntry>; Cr: Set<CrEntry> } {
  // 1. B → A（轮内段摘要）
  let csNew = expandSegmentSummary(rawMsgs, Ct, Cs, nextInput);
  let inputAfter = tokens(apply(rawMsgs, Ct, csNew, Cr));
  if (inputAfter <= target) return { Cs: csNew, Cr };

  // 2. Cr 路径（轮摘要）
  let crNew = expandRoundSummary(rawMsgs, Ct, csNew, Cr, inputAfter);
  inputAfter = tokens(apply(rawMsgs, Ct, csNew, crNew));
  if (inputAfter <= target) return { Cs: csNew, Cr: crNew };

  // 3. drop 兜底（§8.4.5 D-tier）
  csNew = expandWithDrop(rawMsgs, csNew, inputAfter);
  inputAfter = tokens(apply(rawMsgs, Ct, csNew, crNew));
  if (inputAfter <= budget) return { Cs: csNew, Cr: crNew };

  // 4. 真不可能到达
  throw new ContextLengthError(inputAfter, budget);
}
```

注意调度返回 `{ Cs, Cr }`——Cr 也可能被扩张。

##### 8.4.4.6 不变量保持

| 不变量                                | Cr 表现                                                            |
| ------------------------------------- | ------------------------------------------------------------------ |
| **#2 单调性**                         | Cr 只增不减，与 Cs 同                                              |
| **#3 确定性**                         | summaryMessage 走 `.round.json` 缓存，byte-identical               |
| **#4 段不重叠**                       | Cr.roundRange 由 `isRoundInCr` 防重叠                              |
| **#5 part 对齐** → **轮对齐**（扩展） | Cr 必须覆盖完整 round (user + assistant 整对)，不可切在 round 中间 |

#### 8.4.5 失败兜底（D-tier，简化 3 层）

B/A 段摘要 / Cr 轮摘要的 LLM 调用失败、或全部跑完仍超 budget 时的降级策略。设计原则：

1. **简单优先** —— 失败模式越少，运行时行为越可预测
2. **drop 是底线** —— 无 LLM、固定文本、必成功、天然 byte-identical
3. **不在状态机内吞硬错** —— 真到达 D4 抛 `ContextLengthError` 给上层

##### D-tier 三层

| 层     | 触发                              | 行为                                       |
| ------ | --------------------------------- | ------------------------------------------ |
| **D0** | LLM 单次调用失败                  | 1 次重试                                   |
| **D1** | 重试也失败 OR B/A 跑完仍超 budget | drop 占位（无 LLM，固定 placeholder 文本） |
| **D2** | drop 占位也救不了（理论不可能）   | 抛 `ContextLengthError` 给 agent 主循环    |

> **删除的复杂层**（v1 设计有但简化掉）：
>
> - 原 D2 "松绑 T_min 再跑 Ct" —— 边际价值小，T_min 以下的小工具压缩比有限
> - "skipList 防 hot loop" —— B/A 内部 LLM 失败直接转 drop entry，不再有跳过状态

##### D0 / D1：B/A segment 内部的失败处理

`expandSegmentSummaryViaStage` 和 `expandSegmentSummaryViaLinear` 在调 LLM 时统一走：

```ts
async function summarizeSegmentOrDrop(parts: ToolUIPart[]): Promise<SummaryPart> {
  for (let attempt = 0; attempt < 2; attempt++) {
    // D0: 1 次重试
    try {
      const summary = await callSummaryLlm(parts);
      if (validateSummarySchema(summary)) return summary;
    } catch (err) {
      logger.warn("segment_summary.attempt_failed", { attempt, err });
    }
  }
  // D1: 重试也失败 → 返回 drop 占位 part（替代 LLM 摘要）
  logger.warn("segment_summary.falling_to_drop", { count: parts.length });
  return makeDropPlaceholderPart(parts);
}
```

**关键**：调用方拿到的永远是合法
`SummaryPart`——LLM 失败被透明降级为 drop 占位。B/A 算法本身不需要 try/catch、不需要 skipList、不需要"跳过 segment"特殊状态。

##### D1：drop 占位的两种来源

drop 占位有两个进入点：

1. **B/A segment 内部**：单个 segment LLM 失败，那个 segment 用 drop placeholder 代替（见上）
2. **B/A 全部跑完仍超 budget**：调用 `expandWithDrop` 把剩余未压 part 整批 drop

```ts
function makeDropPlaceholderPart(parts: ToolUIPart[]): SummaryPart {
  const counts = new Map<string, number>();
  for (const p of parts) counts.set(p.toolName, (counts.get(p.toolName) ?? 0) + 1);
  const stats = [...counts.entries()].map(([n, c]) => `${c} ${n}`).join(", ");

  const offloadList = parts.map((p) => readCompactCache(p.toolCallId)?._offloadPath ?? "(no offload)").join(", ");

  return {
    type: "text",
    text:
      `[${parts.length} tool calls dropped due to context overflow. ` +
      `Tools: ${stats}. ` +
      `Original data at: ${offloadList}. ` +
      `Use read_file(offload_path) to retrieve specific data if needed.]`,
  };
}

function expandWithDrop(rawMsgs: ModelMessage[], Cs: Set<CsEntry>, nextInput: number): Set<CsEntry> {
  const T_DROP_BATCH = T_segment_min; // 每批 drop 大小阈值
  const uiMsgs = toUIMessages(rawMsgs);
  const csNew = new Set(Cs);

  let acc: ToolUIPart[] = [];
  let accTokens = 0;
  let estimatedInput = nextInput;

  const flushDrop = (): void => {
    if (acc.length === 0) return;
    csNew.add({
      id: `drop_seg_${csNew.size}`,
      toolRange: new Set(acc.map((p) => p.toolCallId)),
      summaryPart: makeDropPlaceholderPart(acc),
      offloadPath: null,
    });
    estimatedInput -= accTokens - 200; // placeholder 约 200 tokens
    acc = [];
    accTokens = 0;
  };

  outer: for (const ui of uiMsgs) {
    if (ui.role !== "assistant") continue;
    for (const part of ui.parts) {
      if (!isToolUIPart(part)) continue;
      if (part.toolName === "write_todos") {
        flushDrop();
        continue;
      }
      if (findCsEntry(part.toolCallId, csNew) !== undefined) {
        flushDrop();
        continue;
      }

      acc.push(part);
      accTokens += size(part);

      if (accTokens >= T_DROP_BATCH) {
        flushDrop();
        if (estimatedInput <= budget) break outer; // drop 用 budget 不是 target
      }
    }
  }
  flushDrop();
  return csNew;
}
```

##### D2：硬失败

drop 占位之后理论上不可能仍超 budget——placeholder ~200 tokens 替换上千 tokens 的 ToolUIPart，节省比 > 90%。万一到达：

```ts
class ContextLengthError extends Error {
  constructor(
    public estimatedTokens: number,
    public budget: number,
  ) {
    super(`Context overflow: ${estimatedTokens} > ${budget} after all fallbacks`);
  }
}
```

由 agent 主循环捕获，**不在状态机内处理**（让上层决定：终止 round / 提示用户 / 切大窗口模型）。

##### 简化后的 §8.4.3 调度入口

```ts
function expandSegmentSummary(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  nextInput: number,
): Set<CsEntry> {
  // 1. B → A 正常路径（内部 LLM 失败已自动转 drop placeholder）
  let csNew = isBPathApplicable(rawMsgs, Cs) ? expandSegmentSummaryViaStage(rawMsgs, Ct, Cs, nextInput) : Cs;
  let inputAfter = tokens(apply(rawMsgs, Ct, csNew));
  if (inputAfter <= target) return csNew; // 跨 tier 用 target

  csNew = expandSegmentSummaryViaLinear(rawMsgs, Ct, csNew, inputAfter);
  inputAfter = tokens(apply(rawMsgs, Ct, csNew));
  if (inputAfter <= target) return csNew;

  // 2. 仍 > target → 把剩余未压的 part 整批 drop
  csNew = expandWithDrop(rawMsgs, csNew, inputAfter);
  inputAfter = tokens(apply(rawMsgs, Ct, csNew));
  if (inputAfter <= budget) return csNew; // ⚠ 注意：这里用 budget 不是 target

  // 3. 真不可能到达
  throw new ContextLengthError(inputAfter, budget);
}
```

**关键不对称**：

- 跨 tier 切换用 `target`（积极压到 buffer 内）
- drop 之后只检查 `budget`（drop 是最后一道，到达 budget 即可放行；不强求 target，避免 drop 过头）
- D4 错误判定用 `budget`（"突破 budget"才是真失败）

返回类型回到 `Set<CsEntry>`（不再是 `{ Ct, Cs }`，因为简化版不再有 D2 松绑 T_min 触动 Ct）。

##### 不变量保持验证

| 不变量                | D-tier 如何保持                                        |
| --------------------- | ------------------------------------------------------ |
| **#2 单调性 (Ct/Cs)** | drop entry 是合法 Cs entry，只增不减                   |
| **#3 确定性**         | drop placeholder 是固定文本，天然 byte-identical       |
| **#4 段不重叠**       | `expandWithDrop` 跳过已被 csNew 覆盖的 part            |
| **#5 part 对齐**      | drop 仍按 ToolUIPart 边界切，遇 write_todos 强制 flush |
| **schema 合规**       | drop placeholder 是合法 text part                      |

#### 8.4.6 tokens 估算的层级正确性

> 这一节统一回答："当 Cr/Cs 覆盖之下还有 Ct 等更细的压缩时，估算节省时该用 raw 还是 effective？"

##### 8.4.6.1 问题：raw 估算导致层级低估

层级压缩中，每层"覆盖"的对象可能已被更细层压缩过。如果用 raw 体积估算节省，会**严重高估**：

| 层  | 覆盖对象                            | raw 高估的程度                                  |
| --- | ----------------------------------- | ----------------------------------------------- |
| Ct  | ToolUIPart                          | 无（Ct 之下无层）                               |
| Cs  | 多个 ToolUIPart（可能含 Ct 已压的） | 中等（部分 part 已压成 1500 而非 raw）          |
| Cr  | 整个 round（含 Ct + Cs 已压的）     | **大**（30K raw → 8K effective 是常见 4× 比例） |

**后果**：估算节省高 → loop 提前 break → 未压够 → fall-through 到 D-tier drop（破坏性兜底）。

##### 8.4.6.2 解决方案：每层用 effective tokens

每个 expansion loop 用**当前 LLM view 中的实际贡献**作为 "原 size" 估算节省：

```ts
// Ct: 第一层，raw size 即 effective
estimatedInput -= size(p) - T_target;

// Cs: 段内已在 Ct 的 part 用 T_target，否则用 raw
const effSegment = countEffectiveSegmentTokens(stage, Ct);
estimatedInput -= effSegment - T_segment_target;

// Cr: 整个 round 用 applyToRound 后的 token 数
const effRound = countEffectiveRoundTokens(round, Ct, Cs);
estimatedInput -= effRound - T_round_target;
```

##### 8.4.6.3 effective 函数实现

```ts
function countEffectiveSegmentTokens(stage: Stage, Ct: Set<string>): number {
  let total = 0;
  for (const part of stage.toolParts) {
    total += Ct.has(part.toolCallId) ? T_target : size(part);
  }
  // 加上 stage 区间内的非 tool part（text / step-start 等，未变）
  total += stage.nonToolPartTokens;
  return total;
}

function countEffectiveRoundTokens(round: Round, Ct: Set<string>, Cs: Set<CsEntry>): number {
  // 复用 applyOnUi 的单 round 处理，对单个 round 跑一遍
  const applied = applyToSingleRound(round, Ct, Cs);
  return tokens(applied);
}

function applyToSingleRound(round: Round, Ct: Set<string>, Cs: Set<CsEntry>): UIMessage[] {
  const result: UIMessage[] = [round.userMsg];
  if (round.assistantMsg !== null) {
    result.push(processAssistantParts(round.assistantMsg, Ct, Cs, new Set()));
  }
  return result;
}
```

##### 8.4.6.4 成本

| 函数                          | 频率               | 单次成本                                                 |
| ----------------------------- | ------------------ | -------------------------------------------------------- |
| `countEffectiveSegmentTokens` | 每 stage 候选 1 次 | O(段内 part 数) 次 Set.has + 加和，**纯算术零 tokenize** |
| `countEffectiveRoundTokens`   | 每 round 候选 1 次 | 1 次单 round tokenize（< 30K 体积，sub-ms）              |

每 tier 内最多 5-30 次调用，开销可忽略。

##### 8.4.6.5 安全网仍保留

即使 effective 估算也可能因 LLM 摘要实际 token 数与 T_target 不完全一致有 ±20% 偏差。所以**每 tier 之间的
`tokens(apply(...))` 全量 re-measurement** 仍必要：

```
tier 内：估算 effective 节省，loop 直到 estimatedInput ≤ target
tier 之间：tokens(apply(rawMsgs, Ct, Cs, Cr)) 全量重测，决定是否 fall through
```

两层保险下，估算偏差最多导致一次额外 tier 下放，不会无限糟糕。

##### 8.4.6.6 例子：错估的代价

设 R_3 raw = 60K，已经过 Ct + Cs 压成 effective 22.5K。Cr 要把它压成 3K。

| 用 raw 估算                  | 用 effective 估算              |
| ---------------------------- | ------------------------------ |
| "节省" = 60K - 3K = 57K      | 节省 = 22.5K - 3K = 19.5K      |
| Cr loop break 早 → 只压 1 R  | 准确反映实际节省 → 压够 N 个 R |
| 全量重测发现仍超 → drop 兜底 | 全量重测确认 → 正常返回        |
| 数据丢失                     | 数据保留                       |

**raw 估算 ≈ 3× 高估**，导致本可避免的 drop。

##### 8.4.6.7 跨层级的覆盖优先约束

estimatedInput 的减项还要考虑**当 Cr 创建覆盖某 round 时，该 round 内的 Cs entries / Ct entries 在 Cr 之下"失活"**：

```ts
// 如果某 Cs entry 完全在 Cr 覆盖的 round 内，加 Cr 后该 Cs entry 不再 emit
// 但它仍在 Cs 集合里（不变量 #2）
// effective 计算正确反映了这一点：countEffectiveRoundTokens 已用 Cs，所以减项是 effective
//   而 Cr 的 summaryMessage 顶替了整 round（包括其中 Cs 段），所以新 size 是 T_round_target
```

apply 函数里 Cr → Cs → Ct 的优先级链已经天然处理这个语义；effective 估算只是反映同一个语义的 token 算术。

#### 8.4.7 Cr 触发时机的设计哲学

> Cr 加入后，自然出现的问题：什么时候真正"启用"
> Cr？早压缩省 cache 但损失信息，晚压缩留信息但延迟高。本节用五维度框架分析三种策略，确定 v1 选
> **B 主动 precompute + 反应式激活**。

##### 8.4.7.1 五维度评估框架

任何 Cr 触发策略都要在 5 个维度上权衡：

| 维度                          | 含义                                               |
| ----------------------------- | -------------------------------------------------- |
| **维度 1** 上下文大小         | 实际送给 LLM 的 token 数能否控制在 budget 之内     |
| **维度 2** 稳定缓存           | Anthropic prompt cache 命中率是否稳定              |
| **维度 3** 效果（信息保留）   | agent 推理时能拿到多少历史细节                     |
| **维度 4** 花费               | LLM 调用成本（含浪费的 precompute）                |
| **维度 5** Critical path 延迟 | prepareStep 的同步阻塞时间，用户感知的"agent 迟疑" |

**核心目标**：花的少效果好——5 个维度寻平衡。

##### 8.4.7.2 三策略对照

| 维度                  | A 反应式                                   | B 主动 precompute（反应式激活） | C+ 条件性混合    |
| --------------------- | ------------------------------------------ | ------------------------------- | ---------------- |
| **维度 1** 上下文大小 | 同（实际激活 by budget）                   | 同                              | 同               |
| **维度 2** 稳定缓存   | 同（precompute 不动 Cr 集合 → 不破 cache） | 同                              | 同               |
| **维度 3** 效果       | 同（懒激活）                               | 同                              | 同               |
| **维度 4** 花费       | 最少                                       | +$0.40-1/100R（≈ 主对话 2-5%）  | +$0.10-0.30/100R |
| **维度 5** 延迟       | 高（每 Cr ~3s）                            | **极低**（缓存命中 ~10ms）      | 极低             |
| **复杂度**            | 最低                                       | 低（< 10 行）                   | 中               |

**关键洞察**：B 的"主动"只是预先**写缓存文件**，不改 Cr 集合。所以前 3 维度和 A 完全相同——B 只在维度 5（延迟）单点优化，付出维度 4（成本）轻微代价。

##### 8.4.7.3 v1 决议：B 主动 precompute

| 维度               | 收益 / 代价                                   |
| ------------------ | --------------------------------------------- |
| 延迟收益（维度 5） | 100R 对话省 30-60s                            |
| 成本代价（维度 4） | 主对话 2-5%（$0.40-1）                        |
| ROI                | 30-60s 延迟改善 ÷ 不到 5% 增量成本——超划算    |
| 实现增量           | < 10 行（fire-and-forget + cache-first read） |
| Cache 影响         | **零**——precompute 不动 Cr 集合               |
| 信息损失           | **零**——Cr 实际激活仍由 budget 决定           |

**C+ 条件性混合不划算**：节省 $0.30/100R 的浪费成本，换来调试时多查一个分支。**省 0.3 美元换排查难度，不值**。

##### 8.4.7.4 precompute 调度

在 `prepareStep` 末尾 fire-and-forget：

```ts
function prepareStep(rawMsgs: ModelMessage[]): ModelMessage[] {
  // ... 主流程同 §8.7.2 ...

  // critical path 末尾 schedule precompute（不阻塞 SEND）
  scheduleCrPrecompute(rawMsgs, Cr_n);

  return msgsToSend;
}

function scheduleCrPrecompute(rawMsgs: ModelMessage[], Cr: Set<CrEntry>): void {
  const uiMsgs = toUIMessages(rawMsgs);
  const rounds = collectRounds(uiMsgs);

  for (const round of rounds) {
    if (round.assistantMsg === null) continue; // current in-progress（结构上无法 Cr）
    if (round.index >= rounds.length - K_RECENT_ROUNDS_RAW - 1) continue;
    if (isRoundInCr(round.index, Cr)) continue;
    if (isPendingPrecompute(round.index)) continue;
    if (readRoundCache(round.index) !== null) continue; // 已缓存

    void backgroundPrecomputeCr(round); // fire-and-forget
  }
}
```

##### 8.4.7.5 precompute 执行

```ts
async function backgroundPrecomputeCr(round: Round): Promise<void> {
  markPending(round.index);
  try {
    const summary = await callRoundSummaryLlmWithRetry(round, {
      retries: 2,
      backoffMs: [200, 800],
    });
    if (summary !== null) writeRoundCache(round.index, summary);
  } catch (err) {
    logger.warn("cr.precompute.failed", { round: round.index, err });
    // 不再重试 —— 反应式 Cr 会在真正激活时兜底
  } finally {
    unmarkPending(round.index);
  }
}
```

##### 8.4.7.6 expandRoundSummary 的 cache-first 修改

```ts
async function expandRoundSummary(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  Cr: Set<CrEntry>,
  nextInput: number,
): Promise<Set<CrEntry>> {
  const uiMsgs = toUIMessages(rawMsgs);
  const rounds = collectRounds(uiMsgs);
  const candidates = filterCrCandidates(rounds, Cr); // §8.4.4.2 同

  const crNew = new Set(Cr);
  let estimatedInput = nextInput;

  for (const round of candidates) {
    if (estimatedInput <= target) break;

    // 优先读 precompute 缓存
    let summary = readRoundCache(round.index);
    if (summary === null) {
      // 缓存 miss（precompute 还没就绪 / 失败 / 还没 schedule）
      // → critical path 同步跑（fallback 到反应式行为）
      summary = (await callRoundSummaryLlmWithRetry(round, { retries: 1 })) ?? makeRoundDropPlaceholder(round);
    }

    crNew.add({
      id: `round_seg_${crNew.size}`,
      roundRange: { first: round.index, last: round.index },
      summaryMessage: summary,
      offloadPath: writeRoundOffload(round),
    });

    estimatedInput -= countEffectiveRoundTokens(round, Ct, Cs) - T_round_target;
  }

  return crNew;
}
```

##### 8.4.7.7 异步状态管理

| 关注点           | 处理                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------- |
| **Pending 标记** | `markPending` / `unmarkPending` 全局 Map<roundIdx, AbortController> 防同 round 重复 schedule |
| **Task 取消**    | task 终止时遍历 pending 列表，每个 abort()，缓存写入操作中断                                 |
| **失败处理**     | 单次重试，失败后 log + 不再尝试，反应式 Cr 兜底（同步跑或 drop）                             |
| **缓存生命周期** | `.round.json` 跟随 task 生命周期；task 结束时清理                                            |
| **跨进程重启**   | DB 中存 Cr entries，沙箱里 `.round.json` 仍可读（同 §9.3 L2/L3）                             |

##### 8.4.7.8 不变量保持验证

precompute 是纯 cache 写入，不影响任何状态机数据结构：

| 不变量               | precompute 影响                                                                 |
| -------------------- | ------------------------------------------------------------------------------- |
| **#2 单调性**        | 无影响（precompute 不动 Cr 集合）                                               |
| **#3 确定性**        | **增强**（precompute 已写入 `.round.json`，反应式触发时直接读，byte-identical） |
| **#4 段不重叠**      | 无影响（precompute 不创建 Cr entry）                                            |
| **#5 part / 轮对齐** | 无影响                                                                          |

precompute 是纯优化层，正确性完全由反应式激活路径保证。

### 8.5 新压缩集 `Cs`（Stage compression set）

跨工具摘要引入第二个压缩集，与 Ct 同样有不变量。

**Cs entry 形态**（每个 entry 代表一个被压缩的 segment）：

```ts
type CsEntry = {
  id: string; // "stage_k" 或 "linear_seg_k"
  toolRange: Set<string>; // 该 segment 覆盖的 toolCallId 集合
  summaryPart: UIMessagePart; // 文本 part（详见下方）
  offloadPath: string; // 段内完整原始数据
};

S_n.Cs = Set<CsEntry>;
```

**`summaryPart` 的精确形态与 role 归属**：

```ts
summaryPart = { type: "text", text: "Compressed segment: ..." };
```

- `summaryPart` 本身**没有 role**——它是 part，不是 message
- 它被 `applyOnUi` 嵌入到**当前 R 的 assistant UIMessage 的 parts 数组**里
- 转 ModelMessage 后，该 text 进入 **assistant message 的 content 数组**作为 text content block
- LLM 视角：这是 "agent 自己回顾了之前做过什么" —— 与 agent 的其他 text/tool_use 同等地位

**Ct 与 Cs 的关系**（覆盖语义）：

- 同一 toolCallId 可同时属于 Ct（已 per-tool 压缩）和 Cs（已被段摘要覆盖）
- **Cs override Ct**：apply 时若 toolCallId 落在某 Cs
  entry 的 tool_range 内，则**整段替换为单条 summary_msg**；不再使用 Ct 的 per-tool 压缩版
- Ct 仍保留这些 ID（不删，幂等回放需要）—— 只是该 step 不被使用
- Cs 一旦覆盖某段，该段内所有 (tool, tool_result) 对在 LLM 输入中**整体消失**，被 1 条 summary_msg 取代

#### 8.5.1 Cr 压缩集（Round compression set）

Cr 是 Cs 之上的另一层压缩集，**仅替换 round 内的 raw assistant，保留 raw user**。

```ts
type CrEntry = {
  id: string; // "cr_round_0", ...
  roundRange: { first: number; last: number }; // 覆盖的 round idx 范围（v1 first === last 逐 R）
  summaryMessage: UIMessage; // 完整 assistant-role UIMessage（详见下方）
  offloadPath: string; // 完整 round 内容（含所有 parts）
};

S_n.Cr = Set<CrEntry>;
```

**`summaryMessage` 的精确形态与 role 归属**：

```ts
summaryMessage = {
  id: "round_summary_R_3",
  role: "assistant", // ← assistant role（与 Cs stage summary 内联 assistant.parts 同向）
  parts: [
    {
      type: "text",
      text: "<system-reminder>Framework-reconstructed summary of my earlier work in this round (compacted to save context — not a verbatim model utterance): ...</system-reminder>",
    },
  ],
};
```

- summaryMessage 是**完整 UIMessage**（不是 part）
- role = "assistant"——assistant 第一人称回顾自己之前的工作
- 转 ModelMessage 后是 **`{ role: "assistant", content: [{type:"text", text:"..."}] }`**
- LLM 视角："agent 自己回顾刚才那一轮做了什么"

**为什么是 assistant-role 而非 user-role**：

1. **alternation 自动合规**：raw round = U+A，summary 替换 A 不替换 U → 严格 U/A 交替；不再触发
   `mergeConsecutiveSameRole` 把 summary 与紧邻 raw user 合并 —— 消除 `applyRoundReplacements`
   roundStart 在 toModelMessages roundtrip 后错位的根因。
2. **内容与角色一致**：`RoundSummary` 字段（results / fileChanges / facts /
   keyDecisions）全是 assistant 视角的产出；assistant 第一人称回顾比 user 第三人称转述更自然。
3. **保留 U_raw**：用户原始意图（提问/约束）原文可见，模型不必从 summary 文字 reverse-engineer。代价：每个被压缩 round 多保留 ~50–500
   tokens（U 通常 << A）。

**Cs `summaryPart` vs Cr `summaryMessage` 角色对照**：

| 维度                   | Cs `summaryPart`                    | Cr `summaryMessage`           |
| ---------------------- | ----------------------------------- | ----------------------------- |
| 数据形态               | UIMessagePart                       | UIMessage                     |
| 嵌入位置               | assistant UIMessage 的 parts 数组内 | 顶层 UIMessage 列表中独立一条 |
| ModelMessage 中的 role | assistant（继承容器）               | **assistant**（独立 message） |
| LLM 视角               | agent 自己的回顾                    | agent 自己回顾整轮工作        |
| 主要用途               | R 内段折叠                          | R 间整轮折叠                  |

**Cr 与 Cs / Ct 的关系**（覆盖优先级）：

```
Cr override Cs override Ct override raw
```

- 一个 round 进了某 Cr entry → 该 round 的 raw assistant 在 LLM 输入中**被替换为 assistantSummary**，raw
  user 保留不变；该 round 占用的 UIMessage 数仍为 ROUND_UI_SPAN（=2）
- Cr 覆盖某 R 时，该 R 内的 Cs entry 自动失活（v1 Cs R-bounded，每个 Cs entry 完整属于一个 R，被 Cr 整对覆盖即整段失效）
- Ct 同理 —— Cr 覆盖的 round 内的 toolCallId 不再走 Ct 路径
- Cr 替换前后 round 的 UIMessage 数不变（U+A → U+A_summary），数组长度稳定，索引语义跨 round 一致

### 8.6 不变量扩展

Cs 和 Cr 满足与 Ct 平行的不变量，并引入压缩集间的协调约束：

| 不变量               | Cs 表现                                                                | Cr 表现                                                                             |
| -------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| **#2 单调性**        | `S_{n+1}.Cs ⊇ S_n.Cs`（覆盖只增不撤）                                  | `S_{n+1}.Cr ⊇ S_n.Cr`（同上）                                                       |
| **#3 确定性**        | 同一段（同样的 toolCallId 范围）摘要必产同字节（缓存到 `.stage.json`） | 同一 round 摘要必产同字节（缓存到 `.round.json`）                                   |
| **#4 段不重叠**      | 任何 toolCallId 至多属于一个 Cs entry                                  | 任何 round idx 至多属于一个 Cr entry                                                |
| **#5 part / 轮对齐** | Cs entry 的 tool_range 覆盖连续 ToolUIPart，不切在 part 内（§8.7.1.3） | Cr entry 的 roundRange 必须覆盖完整 round（user + assistant 整对），不切在 round 内 |

### 8.7 S\_{n+1} 的还原与扩张：apply 函数全貌

> 这是回答"Cs/Ct 在下一个 S\_{n+1} 是如何还原的"。核心：**每次 prepareStep 都从 raw
> msgs 开始，靠 apply 函数把 Ct_n 和 Cs_n 重新"贴上去"**。Ct/Cs 是状态机维护的跨步状态。

#### 8.7.1 apply 函数的精确语义

> 这一节是 apply() 的**正确性规约**。基于 AI SDK 6 的实际数据结构和本项目已有的转换流。

##### 8.7.1.1 数据结构事实：ModelMessage vs UIMessage

`prepareStep` 收到的是
`ModelMessage[]`，但**手动操作 ModelMessage 极易出错**——因为同一回合内 tool_use 和 tool_result 在 ModelMessage 里被切成多条独立消息：

```typescript
// ModelMessage 形态：单个 R1（用户提问后跑了 5 个 step、5 个工具）
[
  { role: "user",      content: "用户问题" },
  { role: "assistant", content: [
      { type: "tool-call", toolCallId: "tc_1", toolName: "read_file", input: {...} },
  ]},
  { role: "tool",      content: [{ type: "tool-result", toolCallId: "tc_1", output: {...} }] },
  { role: "assistant", content: [
      { type: "tool-call", toolCallId: "tc_2", toolName: "grep",     input: {...} },
      { type: "tool-call", toolCallId: "tc_3", toolName: "list_dir", input: {...} },
  ]},
  { role: "tool",      content: [{ type: "tool-result", toolCallId: "tc_2", output: {...} }] },
  { role: "tool",      content: [{ type: "tool-result", toolCallId: "tc_3", output: {...} }] },
  // ... 还有 tc_4 (write_todos), tc_5 (edit_file)
]
```

而 `toUIMessages()` 把整个 R1 折叠成 **2 条 UIMessage**——`user` 和
`assistant`。同回合的所有 LLM 输出 + 工具调用 + 工具结果，全部塞进 assistant UIMessage 的 `parts` 数组：

```typescript
// UIMessage 形态（toUIMessages 转换后）：同一个 R1 只有 2 条 UIMessage
[
  { id, role: "user", parts: [{ type: "text", text: "用户问题" }] },
  { id, role: "assistant", parts: [
      { type: "step-start" },
      { type: "tool-read_file", toolCallId: "tc_1", state: "output-available", input: {...}, output: {...} },
      { type: "step-start" },
      { type: "tool-grep",      toolCallId: "tc_2", state: "output-available", input: {...}, output: {...} },
      { type: "tool-list_dir",  toolCallId: "tc_3", state: "output-available", input: {...}, output: {...} },
      { type: "step-start" },
      { type: "tool-write_todos", toolCallId: "tc_4", state: "output-available", input: {...}, output: {...} },
      { type: "step-start" },
      { type: "tool-edit_file", toolCallId: "tc_5", state: "output-available", input: {...}, output: {...} },
  ]},
]
```

**关键事实**：

- 每个 R 只产生 **2 条 UIMessage**：1 条 user + 1 条 assistant
- assistant 的 `parts` 数组是**所有压缩操作的工作空间**——tool 调用、step-start 边界、text、reasoning 都在这一个数组里
- 多回合时 UIMessage 数量是 `2 × R 数`：`[user_R1, assistant_R1, user_R2, assistant_R2, ...]`
- 一个 `ToolUIPart` 同时持有 input 和 output——物理上不可能孤立替换其中一端
- `step-start` 是 step 边界标记，apply 透传不动

> **本项目的现行做法**（参考 `step-compactor.ts:113-129`）：
>
> 1. prepareStep 拿到 `ModelMessage[]`
> 2. 调 `toUIMessages(modelMsgs)` 转成 `UIMessage[]`（折叠为 2 × R 条）
> 3. 在 assistant UIMessage 的 parts 数组上做压缩操作
> 4. 调 `toModelMessages(uiMsgs)`（包装 AI SDK 的 `convertToModelMessages`）转回
> 5. 返回 `ModelMessage[]` 给 AI SDK
>
> apply 也走同一条路径。

##### 8.7.1.2 apply 的真实签名

```
apply: (raw_msgs: ModelMessage[], Ct, Cs) → ModelMessage[]

实现:
  ui_msgs = toUIMessages(raw_msgs)         // 进入 UIMessage 工作空间
  out_ui  = apply_on_ui(ui_msgs, Ct, Cs)
  return await toModelMessages(out_ui)     // 转回 ModelMessage 给 AI SDK
```

##### 8.7.1.3 Cs 范围的对齐不变量（重述）

```
不变量 #5 (part 对齐)：每个 Cs entry 的 tool_range 必须对应 assistant UIMessage.parts 数组里
                     一段连续的 ToolUIPart（可跨多个 step-start 边界，但起止必须在 ToolUIPart 边界）。
                     不允许 segment 起止切在某个 ToolUIPart 内部。
```

**为什么必须**：

- ToolUIPart 是 input + output 的最小不可分单元，切在 part 内部 = schema 不合法
- B 路径天然满足：stage 边界 = write_todos 这个 ToolUIPart 自身，本身就是 part 边界
- A 路径必须显式约束（见 Q4a 待定）

**B 路径的具体形态**：一个 stage = 两次 `tool-write_todos` part 之间的所有 ToolUIPart（位于同一个 assistant
UIMessage 的 parts 数组中）。Cs entry 的 tool_range 就是这段 toolCallId 集合。

##### 8.7.1.4 apply_on_ui 精确实现

apply 的真实工作：**先按 round 分组检查 Cr 是否覆盖整对，未覆盖才走 parts-level Ct/Cs 处理**。

```ts
function applyOnUi(uiMsgs: UIMessage[], Ct: Set<string>, Cs: Set<CsEntry>, Cr: Set<CrEntry>): UIMessage[] {
  const rounds = collectRounds(uiMsgs); // [(user, assistant?), ...]
  const result: UIMessage[] = [];
  const emittedRoundSegs = new Set<string>();

  for (const round of rounds) {
    // ── Cr 优先：整对替换 ──
    const crEntry = findCrEntry(round.index, Cr);
    if (crEntry !== undefined) {
      if (!emittedRoundSegs.has(crEntry.id)) {
        result.push(crEntry.summaryMessage); // 一条 user-role 消息顶替整 round
        emittedRoundSegs.add(crEntry.id);
      }
      continue;
    }

    // ── Cr 未覆盖：正常处理 round ──
    result.push(round.userMsg); // user 永远 raw
    if (round.assistantMsg !== null) {
      // emittedSegments per-round scope（Cs entry R-bounded，无需跨 round 共享）
      const emittedSegments = new Set<string>();
      result.push(processAssistantParts(round.assistantMsg, Ct, Cs, emittedSegments));
    }
  }

  return result;
}

function processAssistantParts(
  assistantMsg: UIMessage,
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  emittedSegments: Set<string>, // per-round scope（§8.4.1.1 R-bounded Cs）
): UIMessage {
  // 不会返回 null（assistant 不可能被 Cs 吃空，详见 §8.4.1.1）
  const newParts: UIMessagePart[] = [];

  for (const part of assistantMsg.parts) {
    // ── 路径 1: 非 tool 类 part（text / reasoning / file / step-start） ──
    if (!isToolUIPart(part)) {
      newParts.push(part);
      continue;
    }

    const tcid = part.toolCallId;

    // ── 路径 2: write_todos 永不压（任务结构脊柱） ──
    if (part.toolName === "write_todos") {
      newParts.push(part);
      continue;
    }

    // ── 路径 3: Cs 段覆盖 ──
    const seg = findCsEntry(tcid, Cs);
    if (seg !== undefined) {
      if (!emittedSegments.has(seg.id)) {
        newParts.push(seg.summaryPart);
        emittedSegments.add(seg.id);
      }
      continue;
    }

    // ── 路径 4: Ct per-tool 压缩 ──
    if (Ct.has(tcid)) {
      const cached = readCompactCache(tcid);
      const newPart = { ...part } as ToolUIPart;
      if (cached.input !== undefined) newPart.input = cached.input;
      if (cached.output !== undefined && "output" in part) {
        newPart.output = cached.output;
      }
      newParts.push(newPart);
      continue;
    }

    // ── 路径 5: 原样透传 ──
    newParts.push(part);
  }

  // R-bounded Cs（§8.4.1.1）保证 assistant.parts 不会被 Cs 吃空：
  // step-start / text 等非 tool part 走路径 1 透传，必留下
  return { ...assistantMsg, parts: newParts };
}

function findCsEntry(tcid: string, Cs: Set<CsEntry>): CsEntry | undefined {
  for (const seg of Cs) {
    if (seg.toolRange.has(tcid)) return seg;
  }
  return undefined;
}

function findCrEntry(roundIdx: number, Cr: Set<CrEntry>): CrEntry | undefined {
  for (const e of Cr) {
    if (roundIdx >= e.roundRange.first && roundIdx <= e.roundRange.last) return e;
  }
  return undefined;
}
```

**关键变化**：

- 工作单元从"逐 UIMessage" 变成"逐 round（user + assistant 对）"
- 4 层覆盖：Cr → Cs → Ct → raw，每层在自己粒度上判定
- assistant UIMessage 仍保留对话主体（step-start / text / 未压 part），Cs/Cr 替换只折叠 part 或整 round

##### 8.7.1.5 替换路径表（按粒度分类入口）

**Round 级（外层）**：

| 输入 round                     | 走哪条路径     | apply 输出                                                    |
| ------------------------------ | -------------- | ------------------------------------------------------------- |
| round.index ∈ 某 Cr.roundRange | Cr 覆盖        | **首次**：emit 1 条 round summary message；**后续**：跳过整对 |
| round.index ∉ Cr               | 转 Part 级处理 | user 原样 + assistant.parts 走下表                            |

**Part 级（内层，仅未被 Cr 覆盖的 round 才到）**：

| 输入 part                                          | 走哪条路径 | apply 输出                                 |
| -------------------------------------------------- | ---------- | ------------------------------------------ |
| 非 tool 类（text / reasoning / file / step-start） | 路径 1     | 原样                                       |
| ToolUIPart 且 toolName == "write_todos"            | 路径 2     | 原样（任务脊柱）                           |
| ToolUIPart 且 toolCallId ∈ 某 Cs.tool_range        | 路径 3     | **首次**：emit 段摘要 part；**后续**：跳过 |
| ToolUIPart 且 toolCallId ∈ Ct（不在 Cs）           | 路径 4     | clone part，按 cache 替换 input / output   |
| ToolUIPart 且 toolCallId ∉ Ct ∪ Cs                 | 路径 5     | 原样                                       |

##### 8.7.1.6 关键正确性保证

| 保证                                   | 由谁兑现                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **不变量 #2 单调性**                   | Ct 和 Cs 在 §6 / §8 expand 函数里只增不减                                                               |
| **不变量 #3 确定性**                   | `read_compact_cache` 来自 `.compact.json`，`seg.summary_part` 来自 `.stage.json` —— byte-identical 重放 |
| **不变量 #5 part 对齐**                | B 路径天然满足（stage 边界 = write_todos part）；A 路径在切点算法里强制                                 |
| **schema 合规**（§7.1）                | 路径 4 替换 ToolUIPart.input/output 时必须仍符合 tool schema                                            |
| **配对完整**（input 与 output 不分离） | UIMessage 形态下 input/output 在同一 part 内，物理上不可能孤立替换                                      |
| **转换可逆**                           | `toModelMessages(toUIMessages(x))` 对 raw 输入是恒等（AI SDK 保证）                                     |

##### 8.7.1.7 完整例子

设 R1 经 `toUIMessages` 后得到 **2 条 UIMessage**（user + assistant）：

```
ui_msgs = [
  U_user: {
    role: "user",
    parts: [{ type: "text", text: "用户问题" }]
  },
  U_assistant: {
    role: "assistant",
    parts: [
      { type: "step-start" },
      { type: "tool-read_file",   toolCallId: "tc_1", input: {...}, output: {...} },
      { type: "step-start" },
      { type: "tool-grep",        toolCallId: "tc_2", input: {...}, output: {...} },
      { type: "tool-list_dir",    toolCallId: "tc_3", input: {...}, output: {...} },
      { type: "step-start" },
      { type: "tool-write_todos", toolCallId: "tc_4", input: {...}, output: {...} },
      { type: "step-start" },
      { type: "tool-edit_file",   toolCallId: "tc_5", input: {...}, output: {...} },
    ]
  }
]
```

设 `Ct = {tc_1, tc_5}`，`Cs = { entry_X: { tool_range: {tc_2, tc_3}, summary_part: M_X } }`。

apply_on_ui 输出（U_user 原样，U_assistant.parts 被改写）：

```
result = [
  U_user: { role: "user", parts: [{ type: "text", text: "用户问题" }] },           ← 原样
  U_assistant_modified: {
    role: "assistant",
    parts: [
      { type: "step-start" },                                                    ← 路径 1 透传
      { type: "tool-read_file", toolCallId: "tc_1", input: cached.in, output: cached.out },  ← 路径 4 Ct
      { type: "step-start" },                                                    ← 路径 1 透传
      M_X,                                                                       ← 路径 3 Cs（tc_2 触发 emit；tc_3 跳过）
      { type: "step-start" },                                                    ← 路径 1 透传
      { type: "tool-write_todos", toolCallId: "tc_4", ... },                     ← 路径 2 永不压
      { type: "step-start" },                                                    ← 路径 1 透传
      { type: "tool-edit_file", toolCallId: "tc_5", input: cached.in, output: cached.out },  ← 路径 4 Ct
    ]
  }
]
```

最后 `toModelMessages(result)` 转回 `ModelMessage[]` 送 LLM。

**byte-identical 验证**：每次 prepareStep 重跑，只要 raw_msgs 前缀不变 +
Ct/Cs 不变 + 缓存命中，apply_on_ui 在 U_assistant.parts 上的每个决策（哪条路径、用哪个 cache 结果）完全确定——因此 toModelMessages 输出字节相同。

**多回合扩展**：R2 开始后，ui_msgs 变成 4 条：`[U_user_R1, U_assistant_R1, U_user_R2, U_assistant_R2_in_progress]`。R1 部分（前 2 条）成为历史，apply 仍按同一逻辑处理 U_assistant_R1.parts；R2 部分继续动态增长。跨回合状态继承见 §9。

##### 8.7.1.8 tool→text / user→user 替换的 alternation 修复

> **关键陷阱**：Cs 把 ToolUIPart 替换为 text part 后、Cr 把 (user, assistant) 对替换为 user
> UIMessage 后，转 ModelMessage 可能产生**连续同 role messages**——Anthropic API 拒绝。**必须有后处理合并步骤**。

###### 问题机制

R 内本来是严格的 alternation：

```
user → assistant [tool_use_X] → tool [tool_result_X] → assistant [tool_use_Y] → tool [tool_result_Y] → assistant [text]
```

每个 `assistant [tool_use]` 必须紧跟 `tool [tool_result]`——Anthropic 硬约束。

**Cs 触发后**（ToolUIPart 被 text part 替换）：

```
user → assistant [text-summary] → assistant [tool_use_Y] → tool [tool_result_Y] → assistant [text]
                                  ↑ 连续 assistant，Anthropic 拒绝
```

`tool_use_X` 消失带走对应 `tool_result_X`，alternation 链被破坏。

**Cr 触发后**（(user, assistant) 被 user UIMessage 替换）：

```
... → user_R_3_summary → user_R_4 → ...
       ↑ 连续 user
```

###### AI SDK 6 行为验证

`convertToModelMessages` 每遇 `step-start` emit 一条独立 ModelMessage（详见 Vercel AI SDK 源码
`dist/index.js:8668-8677`）。Anthropic 通过 issue #2420 明确拒绝 `Multiple assistant messages in block`。

###### 修复：mergeConsecutiveSameRole 后处理

```ts
function mergeConsecutiveSameRole(modelMsgs: ModelMessage[]): ModelMessage[] {
  const out: ModelMessage[] = [];
  for (const msg of modelMsgs) {
    const last = out[out.length - 1];
    if (last && last.role === msg.role && (msg.role === "user" || msg.role === "assistant")) {
      // 合并 content 数组（兼容 string content）
      const lastContent = Array.isArray(last.content) ? last.content : [{ type: "text" as const, text: last.content }];
      const msgContent = Array.isArray(msg.content) ? msg.content : [{ type: "text" as const, text: msg.content }];
      out[out.length - 1] = {
        ...last,
        content: [...lastContent, ...msgContent],
      };
    } else {
      out.push(msg);
    }
  }
  return out;
}
```

**只合并 user / assistant 同 role**——`tool` role 之间不需要合并（每个 tool message 对应独立 toolCallId，必须保留）。

###### 4 种触发场景验证

| 场景                    | 修复前 (违反 alternation)        | 修复后 (合法)                                  |
| ----------------------- | -------------------------------- | ---------------------------------------------- |
| Cs text + 后续 text     | `[text], [text]`                 | `[text, text]`                                 |
| Cs text + 后续 tool_use | `[text], [tool_use]`             | `[text, tool_use]` 后接 `tool [tool_result]` ✓ |
| 多个 Cs text 连续       | `[text], [text], [text]`         | `[text, text, text]`                           |
| Cr user + 后续 user_R   | `[user_summary], [user_R_{k+1}]` | `[user_summary, user_R_{k+1}]`                 |

每种场景修复后都符合 Anthropic alternation 要求。

###### apply 完整流水线（更新）

```ts
async function apply(
  rawMsgs: ModelMessage[],
  Ct: Set<string>,
  Cs: Set<CsEntry>,
  Cr: Set<CrEntry>,
): Promise<ModelMessage[]> {
  const uiMsgs = toUIMessages(rawMsgs);
  const outUi = applyOnUi(uiMsgs, Ct, Cs, Cr);
  const modelMsgs = await toModelMessages(outUi);
  return mergeConsecutiveSameRole(modelMsgs); // ← 新增 post-process
}
```

###### 不变量保持验证

| 不变量           | merge 后                                                  |
| ---------------- | --------------------------------------------------------- |
| **#3 确定性**    | merge 是确定性纯函数，同输入必同输出                      |
| **#5 part 对齐** | merge 在 ModelMessage 层做，不动 ToolUIPart 边界          |
| **#1 追加性**    | merge 仅作用于 apply 输出，不动 rawMsgs                   |
| 配对完整         | tool_use ↔ tool_result 仍由 toolCallId 配对，merge 不影响 |

#### 8.7.2 prepareStep 完整流程（Restore + Expand + Send）

每次 prepareStep 是"还原 + 决定要不要进一步压 + 送 LLM"三步：

```ts
function prepareStep(rawMsgs: ModelMessage[]): ModelMessage[] {
  // ─── Phase 1: RESTORE ─────────────────────────────────
  // 用 S_n 末持有的 (Ct_n, Cs_n, Cr_n) 重建 LLM 上次看到的视图
  let msgsToSend = apply(rawMsgs, Ct_n, Cs_n, Cr_n);

  // ─── Phase 2: CHECK ───────────────────────────────────
  const nextInput = tokens_n + countNextStepInputTokens(rawMsgs);

  let CtNext = Ct_n;
  let CsNext = Cs_n;
  let CrNext = Cr_n;

  if (nextInput > budget) {
    // trigger 用 budget
    // ─── Phase 3: EXPAND ───────────────────────────────
    // 优先 Ct 扩张（per-tool 压缩，便宜）
    const CtAfter = expandCompression(rawMsgs, Ct_n, nextInput);
    const inputAfterCt = tokens(apply(rawMsgs, CtAfter, Cs_n, Cr_n));

    if (inputAfterCt <= target) {
      CtNext = CtAfter;
    } else {
      // Ct 不够 → 走跨层调度（Cs → Cr → drop，见 §8.4.4.5）
      const expanded = expandCrossLayer(rawMsgs, CtAfter, Cs_n, Cr_n, inputAfterCt);
      CtNext = CtAfter;
      CsNext = expanded.Cs;
      CrNext = expanded.Cr;
    }

    msgsToSend = apply(rawMsgs, CtNext, CsNext, CrNext);
  }

  // 持久化三个压缩集到状态机供下一 step 使用
  persistCompactionState(CtNext, CsNext, CrNext);

  // ─── Phase 4: SEND ───────────────────────────────────
  return msgsToSend; // AI SDK 拿走送 LLM
}
```

#### 8.7.3 还原为什么能 byte-identical

S_n 时 LLM 看到的字节序列 = `apply(raw_msgs_n, Ct_n, Cs_n)`。

S*{n+1} 时 LLM 看到 = `apply(raw_msgs*{n+1}, Ct*{n+1}, Cs*{n+1})`。

由三条不变量推：

1. `raw_msgs_{n+1} ⊇ raw_msgs_n`（追加性，AI SDK 保证）
2. `Ct_{n+1} ⊇ Ct_n` 和 `Cs_{n+1} ⊇ Cs_n`（单调性，我们保证）
3. apply 对 `raw_msgs_n` 部分的输出 byte-identical（确定性，缓存保证）

→ S\_{n+1} 的输入前缀（对应 raw_msgs_n 那部分）与 S_n 的输入字节完全相同 → Anthropic prompt cache 命中。

**这就是为什么 Ct/Cs 必须单调 + apply 必须从缓存读**：任何一条破坏，cache 全段失效。

#### 8.7.4 Ct/Cs 的状态归属

Ct_n 和 Cs_n 是**状态机的内部状态**，跨 step 维护：

- 单 R1 内：保存在 orchestrator 的内存里
- 跨 R 持久化：见 §9 跨轮持久化
- 物理实现：toolCallId 集合 + .compact.json 缓存（Ct）；stage entry 列表 + .stage.json 缓存（Cs）

### 8.8 §8 内已决议项汇总

- **Q4a**（A 路径切点算法）：oldest-first 累加 token，达到 `T_segment_min × 1.5 ≈ 7500` 切段；遇 `write_todos`
  或已有 Cs 强制切段。详见 §8.4.2
- **Q4b**（stage 边界识别）：依赖 `write_todos`。详见 §8.4.1
- **Q4c**（段摘要目标）：`T_segment_target = 3000 tokens`，`T_segment_min = 5000 tokens`。详见 §8.5
- **Q4d**（段摘要失败兜底）：简化 3 层 D-tier（D0 LLM 单次重试 / D1 drop 占位 / D2 ContextLengthError）。详见 §8.4.5
- **Cr 触发时机**：v1 选
  **B 主动 precompute + 反应式激活**——五维度评估证明 B 在前 3 维度（上下文 / 缓存 / 效果）零代价、维度 4（花费）轻微付出（2-5%）、维度 5（延迟）大收益（100R 省 30-60s）。详见 §8.4.7

至此 R1 单回合状态机完整闭合：触发 → Ct 扩张 → B/A 段摘要 → Cr 轮摘要 →
D-tier 兜底，每一层都给出 TS 实现和不变量保持证明。

---

## 9. 跨轮持久化（R*k → R*{k+1}）

R1 单回合闭合后，下一关：从 R*k 走到 R*{k+1} 时，状态机如何保留之前轮次的压缩结果。核心动机：**避免对 R_1..R_k 的工具重压**——既因为非确定 LLM 摘要会破坏 byte-identical（违反不变量 #3），也因为浪费成本。

### 9.1 跨轮的物理事实

R*k 结束（LLM 返回 text）→ 用户输入新消息 → R*{k+1} 起手时 AI SDK 重新拼装 raw_msgs：

```
ModelMessage[]:
  [user_R1, assistant_R1 (含 R1 全部 parts，末尾 text 终止),
   user_R2, assistant_R2 (含 R2 全部 parts，末尾 text 终止),
   ...
   user_R_k, assistant_R_k (含 R_k 全部 parts，末尾 text 终止),
   user_R_{k+1}]                         ← 新增
```

`toUIMessages` 折叠后：

```
UIMessage[]:
  [U_user_R1, U_assistant_R1,
   U_user_R2, U_assistant_R2,
   ...,
   U_user_R_k, U_assistant_R_k,
   U_user_R_{k+1}, U_assistant_R_{k+1} (空，待填)]
```

**每个 round 仍保持 2 条 UIMessage**：1 user + 1 assistant。多轮 = 2 × R 条。

### 9.2 必须跨轮持久化的对象

R*k 结束时**有状态**，R*{k+1} 起手如果丢失会导致重压（破不变量 #3）：

| 对象                                       | 类型           | 大小                                             | 必持久化？                                                          |
| ------------------------------------------ | -------------- | ------------------------------------------------ | ------------------------------------------------------------------- |
| `Ct_R_k_final`                             | `Set<string>`  | < 1KB（只是 ID 集合）                            | **是**（manifest）                                                  |
| `Cs_R_k_final`                             | `Set<CsEntry>` | 各 entry ~3KB（**内嵌 summaryPart**，方案 B）    | **是**（自包含）                                                    |
| `Cr_R_k_final`                             | `Set<CrEntry>` | 各 entry ~3KB（**内嵌 summaryMessage**，方案 B） | **是**（自包含）                                                    |
| `tokens_R_k_last`                          | `number`       | < 100B                                           | **是**                                                              |
| `.compact.json` 文件（per toolCallId）     | sandbox 文件   | 各 ~2KB                                          | **是**（Ct manifest 仅 ID，实际压缩内容在此）                       |
| `.stage.json` 文件（per Cs entry）         | sandbox 文件   | 各 ~6KB                                          | 否（entry 已自含；仅作 precompute hand-off / 调试 / observability） |
| `.round.json` 文件（per Cr entry）         | sandbox 文件   | 各 ~6KB                                          | 否（同上；仅作 precompute hand-off）                                |
| offload 原始数据（per toolCallId / round） | sandbox 文件   | 原始数据大小                                     | 是（方便 agent re-read，但功能上非必需）                            |
| `W_system` / `W_tools`                     | `number`       | < 100B                                           | 不必（每轮起手实测）                                                |
| `budget` / `target`                        | `number`       | < 100B                                           | 不必（每轮重算）                                                    |

**Ct vs Cs/Cr 持久化的非对称**：

- **Ct**：manifest（仅 ID）+ 沙箱文件（实际压缩内容）—— 两者都必需，文件丢则该 ID 必须从 manifest 移除（见 §9.7.2 兜底）
- **Cs/Cr**：entry 自包含 summary，沙箱文件冗余 —— 文件丢不影响 entry 使用
- **设计取舍**：Cs/Cr 的 summary 体积小（3-6KB/entry），内嵌 DB 行 cost 可接受，换来强抗 cache 丢失；Ct 单 entry 内容可能很大（压缩前 50KB），不适合内嵌

> **W_system / W_tools 重算不持久化**：system
> prompt 和 tools 注册会因 tier 切换、配置更新而变。每轮起手用 js-tiktoken 实测一次开销可忽略，强保持新鲜。

### 9.3 三类持久化层

| 层               | 对象                                      | 何时使用                                 |
| ---------------- | ----------------------------------------- | ---------------------------------------- |
| **L1：进程内存** | Ct / Cs / tokens 在 orchestrator 闭包持有 | 同一 agent 进程内多轮（最常见）          |
| **L2：沙箱文件** | `.compact.json` / `.stage.json` / offload | 同一 task 内任意 round；重启后由 L3 恢复 |
| **L3：DB**       | Ct / Cs / tokens 序列化 + 沙箱文件路径    | 跨进程重启（多日对话）                   |

L1 + L2 满足绝大多数 case；L3 是长期对话的兜底。**v1 重点是 L1 + L2 实现，L3 序列化形态可待第二阶段**。

### 9.4 R\_{k+1}.S_1 起手契约

R*{k+1}.S_1.prepareStep 拿到 raw_msgs（含全部 R_1..R_k 历史 + 新 user_R*{k+1}）。流程同 §8.7.2 的 4-phase，但起手状态来自 R_k 末：

```ts
function R_k_plus_1_S1_prepareStep(
  rawMsgs: ModelMessage[],
  carry: {
    Ct: Set<string>;
    Cs: Set<CsEntry>;
    Cr: Set<CrEntry>;
    tokens: number;
  }, // 从 R_k 末继承
): ModelMessage[] {
  // 起手：用继承的 Ct/Cs/Cr，按 §1.3 重算 budget
  const W_system = tokens(currentSystemPrompt());
  const W_tools = tokens(currentToolsDefinition());
  const W_eff = W - W_system - W_tools - W_output;
  const budget = W_eff * ratio;
  const target = budget * HYSTERESIS_TARGET_RATIO;

  // Phase 1 RESTORE: apply(raw, Ct_R_k_final, Cs_R_k_final, Cr_R_k_final)
  let msgsToSend = apply(rawMsgs, carry.Ct, carry.Cs, carry.Cr);

  // Phase 2 CHECK
  const nextInput = carry.tokens + countNextStepInputTokens(rawMsgs);

  let CtNext = carry.Ct;
  let CsNext = carry.Cs;
  let CrNext = carry.Cr;

  if (nextInput > budget) {
    // Phase 3 EXPAND（与轮内 §8.7.2 完全一致）
    const CtAfter = expandCompression(rawMsgs, carry.Ct, nextInput);
    const inputAfterCt = tokens(apply(rawMsgs, CtAfter, carry.Cs, carry.Cr));

    if (inputAfterCt <= target) {
      CtNext = CtAfter;
    } else {
      // Cs → Cr → drop（§8.4.4.5 跨层调度）
      const expanded = expandCrossLayer(rawMsgs, CtAfter, carry.Cs, carry.Cr, inputAfterCt);
      CtNext = CtAfter;
      CsNext = expanded.Cs;
      CrNext = expanded.Cr;
    }

    msgsToSend = apply(rawMsgs, CtNext, CsNext, CrNext);
  }

  // Phase 4 SEND
  persistCompactionState(CtNext, CsNext, CrNext);
  return msgsToSend;
}
```

**关键点**：跨轮起手与轮内 prepareStep **代码路径完全相同**——只在"输入状态从哪里来"上有区别。轮内 from S_n; 跨轮 from
R_k 末持久化。

### 9.5 stage R-bounded：跨 R 累积由 Cr 处理

> v1 设计选择：**Cs（B / A 路径）只在 R 内识别 stage / segment**，跨 R 的累积由 Cr 整轮折叠处理。详见 §8.4.1.1 "Cs vs
> Cr 的作用域分工"。

**示例**：

```
U_assistant_R1.parts: [..., write_todos #1, ..., write_todos #2, ..., text(终止)]
U_assistant_R2.parts: [..., write_todos #3, ..., text(终止)]
U_assistant_R3.parts: [..., write_todos #4, ..., (in progress)]
```

R-bounded stage 识别（v1）：

| Stage                                          | 边界                                   | 是否 closed | 是否进 Cs B 候选 |
| ---------------------------------------------- | -------------------------------------- | ----------- | ---------------- |
| Stage in R1（起手 → write_todos #1）           | R1 内边界                              | closed      | 是               |
| Stage in R1（write_todos #1 → write_todos #2） | R1 内边界                              | closed      | 是               |
| Stage in R1（write_todos #2 → R1 末）          | open（R1 终止时未关闭）                | open        | 否               |
| Stage in R2（R2 起手 → write_todos #3）        | open（R2 起手没有 write_todos 关闭它） | open        | 否               |
| Stage in R2（write_todos #3 → R2 末）          | open                                   | open        | 否               |
| Stage in R3（R3 起手 → write_todos #4）        | open                                   | open        | 否               |

**关键**：R 末未关闭的 stage 不会延续到下一 R 形成跨 R closed stage——v1 不识别这种结构。

**未被 B 处理的内容如何走？**

| 情况                       | 处理路径                        |
| -------------------------- | ------------------------------- |
| R 内累积大但无 B candidate | A 路径在 R 内线性切段（§8.4.2） |
| R 间累积大（多 R 都不大）  | Cr 把整个老 R 折叠（§8.4.4）    |

**`collectClosedStages` 实现**：按 R 分组扫，每 R 独立识别 closed stage（§8.4.1 的 `findClosedStagesInRound`）。Cs
entry 的 `toolRange` 内所有 toolCallId 同属一个 R。

**apply 行为**：每 round 调一次 `processAssistantParts`，`emittedSegments` per-round
scope，不跨 R 共享（§8.7.1.4）。assistant 不会被 Cs 吃空（step-start / text 必留），无需 empty-parts guard。

### 9.6 跨轮起手时的扩张链

**场景**：R_3.S_1 起手时，R_1 + R_2 历史已经填到接近 budget，新 user_R_3 又一次撑爆。

走和轮内 §8.7.2 / §8.4.4.5 一样的扩张链：

1. **Ct 扩张**：把 R_1..R_2 中未在 Ct 的大 tool 加进 Ct（§6）
2. **Cs（B/A）扩张**：在每个 R 内独立识别 / 切段（§8.4.1.1 R-bounded）；R_1 / R_2 的 stage 各自独立处理
3. **Cr 扩张**：把整个 R_1（或 R_2）折叠成 round summary（§8.4.4）
4. **drop 占位**：把最旧的若干 part drop 掉（§8.4.5）

**Cr 是跨 R 累积的主力**：当 Ct + Cs（R 内）都不够时，Cr 把整个老 R 折叠——这是跨轮场景下能量级释放空间的唯一方式。

**drop 不区分 round**：只看 part 在 ui_msgs 中的位置（oldest-first）。R_1 的 tool 比 R_2 的 tool "更老"，自然先被 drop。

### 9.7 DB 持久化形态（L3，草案）

仅在跨进程重启时启用。Schema 草案：

```sql
table compaction_state (
  task_id          TEXT PRIMARY KEY,
  round_id         INTEGER NOT NULL,             -- R_k 末次序
  Ct_serialized    JSON,                         -- string[] of toolCallId（纯 manifest）
  Cs_serialized    JSON,                         -- CsEntry[]，summaryPart 内嵌（方案 B）
  Cr_serialized    JSON,                         -- CrEntry[]，summaryMessage 内嵌（方案 B）
  tokens_last      INTEGER,                      -- LLM 上次 totalTokens
  updated_at       TIMESTAMP
);
```

#### 9.7.1 三种压缩集的存储非对称

| 集合   | DB 中存什么                            | 沙箱中存什么                                      | 恢复方式                           |
| ------ | -------------------------------------- | ------------------------------------------------- | ---------------------------------- |
| **Ct** | 仅 toolCallId 数组（manifest）         | `.compact.json/{tcid}.json` 含压缩后 input/output | 反序列化 + 按需读文件              |
| **Cs** | 完整 entries（含 summaryPart 内嵌）    | `.stage.json` 冗余 + offload 原始                 | **仅反序列化**（自包含，不读文件） |
| **Cr** | 完整 entries（含 summaryMessage 内嵌） | `.round.json` 冗余 + offload 原始                 | **仅反序列化**（自包含，不读文件） |

**为什么 Ct 不内嵌**：单个 Ct entry 的"被压缩内容"可能很大（极端情况几十 KB raw → 1500 token 压缩后还是 ~6KB
JSON）。乘以一个 task 可能有几十到上百个 Ct entries，全内嵌 DB 行会膨胀到 MB 级——还不如沙箱文件。

**为什么 Cs/Cr 内嵌**：summary 体积固定 ~3-6KB/entry，几十个 entries 累计 <
200KB，DB 行可承受；换来强抗 cache 丢失（沙箱文件丢了 entry 仍可用）。

#### 9.7.2 端到端恢复流程

```ts
async function R_k_plus_1_S1_init(taskId: string): Promise<{
  Ct: Set<string>;
  Cs: Set<CsEntry>;
  Cr: Set<CrEntry>;
  tokens: number;
}> {
  // 1. 读 manifest（L1 优先，miss 走 L3 DB）
  const manifest = readCarryFromOrchestrator(taskId) ?? (await readCarryFromDb(taskId));

  // 2. Ct：验证 cache 可达性，不可达项移除
  const validCt = new Set<string>();
  const droppedCt: string[] = [];
  for (const tcid of manifest.Ct) {
    if (await cacheExists(`.compact.json/${tcid}.json`)) {
      validCt.add(tcid);
    } else {
      droppedCt.push(tcid);
    }
  }
  if (droppedCt.length > 0) {
    logger.warn("ct.cache_unreachable_on_restore", { taskId, dropped: droppedCt });
  }

  // 3. Cs：反序列化（entry 自含，无 cache 依赖）
  const Cs = new Set(
    manifest.Cs.map((e) => ({
      id: e.id,
      toolRange: new Set(e.toolRange),
      summaryPart: e.summaryPart, // 直接拿
      offloadPath: e.offloadPath,
    })),
  );

  // 4. Cr：反序列化（entry 自含，无 cache 依赖）
  const Cr = new Set(
    manifest.Cr.map((e) => ({
      id: e.id,
      roundRange: e.roundRange,
      summaryMessage: e.summaryMessage, // 直接拿
      offloadPath: e.offloadPath,
    })),
  );

  return {
    Ct: validCt,
    Cs,
    Cr,
    tokens: manifest.tokens_last,
  };
}
```

**恢复成本**：

| 操作              | Ct（100 个 ID）            | Cs（30 个 entries） | Cr（10 个 entries） |
| ----------------- | -------------------------- | ------------------- | ------------------- |
| Manifest 反序列化 | < 1ms                      | ~3ms                | ~1ms                |
| Cache 文件验证    | 100 次 fs.exists ≈ 30-50ms | 0 次                | 0 次                |
| **总恢复时间**    | **~50ms**                  | **~3ms**            | **~1ms**            |

**Cs/Cr 自包含 → 恢复 10-50× 快于 Ct**。

#### 9.7.3 Cache 不可达兜底（Q6b）

| 场景                                     | 兜底                                                                                                       |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `.compact.json/{tcid}.json` 不可达       | 从 Ct 移除 tcid + log warning。该 part 后续以 raw 显示。**违反不变量 #2 单调性，但已无替代**——cache 真丢了 |
| `.stage.json/{seg_id}.json` 不可达       | **不影响**（Cs entry 自含 summaryPart）                                                                    |
| `.round.json/{round_seg_id}.json` 不可达 | **不影响**（Cr entry 自含 summaryMessage）                                                                 |
| `/offload/{tcid}` 不可达                 | agent re-read 失败（业务层错误），状态机本身不受影响                                                       |

**Cs/Cr 自包含设计天然抗 cache 丢失**——这是方案 B 的核心价值。

#### 9.7.4 byte-identical 跨 restore 的保证

| 不变量        | Ct 跨 restore 保持                                 | Cs/Cr 跨 restore 保持                             |
| ------------- | -------------------------------------------------- | ------------------------------------------------- |
| **#3 确定性** | 同 toolCallId 读同 `.compact.json` 文件 → 字节相同 | JSON 序列化反序列化保字段顺序 / 字面值 → 字节相同 |
| 失败模式      | 文件丢→manifest 收缩→单调性破                      | 不存在文件依赖，不会失败                          |

#### 9.7.5 写入时机：onFinish 模式

> 状态写入 DB 的时机契约——v1 用 AI SDK 的 `onFinish` 回调，**每 R 末写一次**。

##### 写入与读取流程

```ts
// 起手：每个新 streamText 调用前，从 DB 读 carry
async function loadCarry(taskId: string): Promise<CompactionCarry> {
  const row = await db.query("compaction_state WHERE task_id = ?", taskId);
  if (!row) return { Ct: new Set(), Cs: new Set(), Cr: new Set(), tokens: null };
  return {
    Ct: new Set(row.Ct), // string[] → Set<string>
    Cs: new Set(row.Cs.map(deserializeCsEntry)), // 含内嵌 summaryPart
    Cr: new Set(row.Cr.map(deserializeCrEntry)), // 含内嵌 summaryMessage
    tokens: row.tokens_last,
  };
}

// AI SDK 集成
const carry = await loadCarry(taskId);

const stream = streamText({
  // ... AI SDK 其他配置 ...
  prepareStep: ({ messages }) => prepareStep(messages, carry),

  onStepFinish: (step) => {
    // 更新内存中的状态：Ct/Cs/Cr/tokens（不写 DB）
    carry.Ct = step.compactionState.Ct;
    carry.Cs = step.compactionState.Cs;
    carry.Cr = step.compactionState.Cr;
    carry.tokens = step.usage.totalTokens;
  },

  onFinish: async ({ finishReason, usage }) => {
    // R 末写 DB
    await db.upsert("compaction_state", {
      task_id: taskId,
      Ct_serialized: JSON.stringify([...carry.Ct]),
      Cs_serialized: JSON.stringify([...carry.Cs].map(serializeCsEntry)),
      Cr_serialized: JSON.stringify([...carry.Cr].map(serializeCrEntry)),
      tokens_last: carry.tokens,
      updated_at: new Date(),
    });
  },
});
```

##### 时机选择对比

| 选项                     | DB 写入次数               | 进程崩溃后果      | 实现复杂度 | v1 选择 |
| ------------------------ | ------------------------- | ----------------- | ---------- | ------- |
| **每 step 末写**         | 多（每 prepareStep 一次） | 最多丢 1 step     | 中         | 否      |
| **R 末写**（`onFinish`） | 少（每 R 1 次）           | **最多丢 1 R**    | **低**     | **是**  |
| 仅 task 末写             | 极少                      | 灾难（丢全 task） | 极低       | 否      |

`onFinish` 模式是 ROI 最高的选择——简单、足够、与 AI SDK 集成自然。

##### 进程崩溃边界

唯一不被 onFinish 覆盖的场景：**R_n 进行中进程崩溃**。

| 状态                       | 影响                                   |
| -------------------------- | -------------------------------------- |
| DB 中的 carry              | 还是 R\_{n-1} 末（旧）                 |
| R_n 内积累的 Ct/Cs/Cr 状态 | **丢失**（仅在内存）                   |
| R_n 的消息内容             | 在 AI SDK 的下游存储里（rawMsgs 仍在） |

R\_{n+1}.S_1 起手时：

1. 读 DB 拿到 R\_{n-1} 的 carry
2. 收到的 rawMsgs 含完整 R*{n-1} 历史 + R_n 全部内容 + user_R*{n+1}
3. apply(rawMsgs, R*{n-1}.Ct, R*{n-1}.Cs, R\_{n-1}.Cr) → R_n 内容**走 raw**（没被压）
4. next_input 可能很大 → expand 重新触发，对 R_n 内容重新压

**代价**：

- 重新压缩 R_n 内容会破 byte-identical（LLM 摘要非确定）→ Anthropic prompt cache 从 R_n 起失效一次
- 功能正确（apply 输出仍合法），仅一次性 cache miss
- 频率极低（要进程崩溃 + R_n 中段累积过压缩状态）

**v1 接受这个边界 case**——为了简化实现牺牲极端场景的最优性。

##### 中断 + 继续场景兼容（onFinish 视角）

| 中断时刻                 | onFinish 触发？        | 表现                                        |
| ------------------------ | ---------------------- | ------------------------------------------- |
| LLM 返回 text 正常终止   | 是                     | DB 有最新 R 末状态                          |
| AI SDK 内 abort 信号     | 是（含 partial state） | DB 有 partial 但合法状态，R\_{n+1} 正常起手 |
| 进程崩溃（catastrophic） | 否                     | 上述边界 case，cache miss 一次              |

R-bounded 设计 + onFinish 持久化天然 handle 中断 + 继续场景，**无需新增专门的中断兼容性章节**。

### 9.8 跨轮不变量保持

跨轮场景下，5 条不变量都要重新验证：

| 不变量                               | 跨轮保持                                                                                                                 |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| **#1 追加性** (msgs 只增)            | AI SDK 跨轮 raw*msgs 只追加（[..., user_R*{k+1}]）—— 自然成立                                                            |
| **#2 单调性** (Ct/Cs/Cr 只增)        | R*{k+1}.Ct ⊇ R_k.Ct，R*{k+1}.Cs ⊇ R*k.Cs，R*{k+1}.Cr ⊇ R_k.Cr —— 持久化保证                                              |
| **#3 确定性** (apply byte-identical) | `.compact.json` / `.stage.json` / `.round.json` 持久化 → 同 toolCallId / segmentId / roundIdx 重放出同字节               |
| **#4 段不重叠**                      | 新 Cs entry 用 `findCsEntry` 防重叠；Cr 用 `isRoundInCr`                                                                 |
| **#5 part / 轮对齐**                 | Cs entry 的 tool_range 同属一个 R 内连续 ToolUIPart（v1 R-bounded）；Cr entry 按 round 边界（whole user+assistant 整对） |

### 9.9 仍未解决项（推到 Q6 后续阶段）

| #   | 项                                               | 影响                                                                                                                              |
| --- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Q6a | DB Schema 字段精确化（Ct/Cs JSON 格式）          | L3 持久化实现细节                                                                                                                 |
| Q6b | 沙箱文件丢失 / 不可达的恢复路径                  | 重启场景的边界条件（迁移 / 沙箱重建）                                                                                             |
| Q6c | 跨 task 共享缓存？（同 toolCallId 跨 task 复用） | 优化方向，v1 不必                                                                                                                 |
| Q6d | round 边界事件 / hook 接口                       | 给 UI 层暴露"R*k 已结束 / R*{k+1} 开始"信号                                                                                       |
| Q6e | 极长对话的 Cr 自身爆炸                           | 100+ R 时 Cr entry 列表本身可能上百条，每条 ~3K tokens 累计 ~300K，需要"Cr entry 跨段折叠"机制（暂未设计；Cr 已大幅延后这个问题） |

### 9.10 §9 内已决议项汇总

- **Q6 主体**：3 类持久化层（L1 进程内存 / L2 沙箱文件 / L3
  DB）；R\_{k+1}.S_1 起手契约（继承 Ct/Cs/Cr/tokens，每轮起手重算 budget）；**Cs
  R-bounded（v1）→ 跨 R 累积由 Cr 处理**；D-tier 跨轮逻辑等同轮内
- **跨轮 5 不变量**全部保持
- **v1 重点 L1 + L2**；L3 序列化形态草案见 §9.7

---

## 10. 整体工作原理（运行时画面）

> **§1-§9 是设计推导**，回答"为什么这么设计"。本节是**运行时画面**，回答"实际怎么跑"——把零散的概念串成一个完整的执行故事。

### 10.1 系统架构图

![压缩状态机：运行时全景](/docs/images/compaction-state-machine_zh.svg)

图示按数据流从上到下：

1. **AI SDK 提供 rawMsgs**（ModelMessage[]，跨 step / 跨 round append-only）
2. **Phase 1 RESTORE**：`apply(rawMsgs, Ct_n, Cs_n, Cr_n)` 按 Cr → Cs → Ct → raw 优先级渲染
3. **Phase 2 CHECK**：用 `tokens_n + countNextStepInputTokens` 估算 next_input
4. **Phase 3 EXPAND**（仅当超 budget 时）：4-tier 串行 fall-through
   - Tier 1 Ct（per-tool）
   - Tier 2 Cs（B/A 段摘要）
   - Tier 3 Cr（轮摘要）
   - Tier 4 D-tier（drop 兜底）
5. **Phase 4 SEND**：apply 重新调一次，输出新视图给 LLM
6. **背景**：precompute 在 critical path 末尾 fire-and-forget

### 10.2 一次 prepareStep 的完整 trace

走一遍真实数据流。设场景：R_5.S_3，agent 已积累 8 个工具调用，刚执行完 read_file 拿到 30K tokens 的 tool_result。

```
[step 0] AI SDK 调用 prepareStep:
  rawMsgs = [
    { role: "user", content: "用户问题" },                    # R_1
    { role: "assistant", content: [tool-call tc_1, ...] },    # R_1
    { role: "tool", content: [tool-result tc_1] },
    ...
    { role: "user", content: "用户后续问题" },                # R_5
    { role: "assistant", content: [tool-call tc_8] },         # R_5.S_2 LLM 输出
    { role: "tool", content: [tool-result tc_8: 30K tokens] } # 刚执行
  ]
  carry = { Ct_n, Cs_n, Cr_n, tokens_R_5_S_2 = 100K }


[step 1] Phase 1 RESTORE
  msgsRestored = apply(rawMsgs, Ct_n, Cs_n, Cr_n)
  # 假设 Ct_n = {tc_3}, Cs_n = ∅, Cr_n = ∅
  # apply 把 tc_3 替换成压缩版（读 .compact.json/tc_3.json）
  # 其他 part 原样
  # tc_8 的 30K tool_result 仍然 raw


[step 2] Phase 2 CHECK
  delta = countNextStepInputTokens(rawMsgs)
        # 倒序扫: tool message tc_8 → +30K, 然后 assistant → break
        # = 30K
  next_input = 100K + 30K = 130K
  budget = 150K (Sonnet 4.6 mid-tier 1M)
  130K ≤ 150K → 不触发压缩
  CtNext, CsNext, CrNext = Ct_n, Cs_n, Cr_n


[step 3] Phase 4 SEND
  msgsToSend = msgsRestored
  → toModelMessages(msgsToSend) → AI SDK


[step 4] AI SDK 送 LLM
  LLM 返回 tool × M
  实测 totalTokens = 130K（input + output）
  → tokens_n = 130K


[step 5] R_5.S_3 结束，准备 R_5.S_4
  # 同样流程，下次 prepareStep 重新进入 Phase 1
```

**这一步典型情况：未触发压缩，只读 cache**。整 prepareStep ~50ms（apply 调用 + tokenize），无 LLM 延迟。

### 10.3 触发压缩的 trace（next_input > budget）

设另一场景：R_5.S_4，刚加完 tc_9 (15K)，next_input = 130K + 15K = 145K，距 budget=150K 只剩 5K。

下一步 R_5.S_5 加完 tc_10 (8K)：

```
[step 1] Phase 1 RESTORE: 同前
  msgsRestored 中 tc_3 已压缩（在 Ct_n）

[step 2] Phase 2 CHECK
  next_input = 145K + 8K = 153K
  > budget=150K → 触发 EXPAND

[step 3] Phase 3 EXPAND - Tier 1 Ct
  expandCompression(rawMsgs, Ct_n, 153K)
  候选 = oldest-first ToolUIPart 中未在 Ct 且 size ≥ T_min=4500 的
       例如 [tc_2 (6K), tc_5 (10K), tc_7 (8K), tc_8 (30K), tc_9 (15K), tc_10 (8K)]
  hard ceiling 优先：tc_8 (30K > budget×0.5=75K? No) → 无 hard ceiling 候选
  oldest-first 队列 = [tc_2, tc_5, tc_7, tc_8, tc_9, tc_10]

  loop:
    estimatedInput = 153K
    1. 压 tc_2: 153K - (6K - 1.5K) = 148.5K
       目标 target = 150K × 0.85 = 127.5K
       148.5K > 127.5K，继续
    2. 压 tc_5: 148.5K - (10K - 1.5K) = 140K
       继续
    3. 压 tc_7: 140K - (8K - 1.5K) = 133.5K
       继续
    4. 压 tc_8: 133.5K - (30K - 1.5K) = 105K
       105K ≤ 127.5K → break
  CtAfter = Ct_n ∪ {tc_2, tc_5, tc_7, tc_8}

  inputAfterCt = tokens(apply(rawMsgs, CtAfter, Cs_n, Cr_n))  # 全量 re-measurement
                ≈ 105K
  ≤ target → 不需要 Cs / Cr
  CtNext = CtAfter, CsNext = Cs_n, CrNext = Cr_n

[step 4] Phase 4 SEND
  msgsToSend = apply(rawMsgs, CtNext, CsNext, CrNext)
  # tc_2/5/7/8 都按 .compact.json 压缩版替换
  # tc_9, tc_10 仍 raw（最新，agent 推理依赖）
  → toModelMessages → AI SDK
```

**这一步典型情况：Ct 一层就够了，~105K**。Ct 触发了 4 次 LLM 调用（per-tool 摘要），但都已经在 tool 执行后 precompact 异步跑过 → 缓存命中 →
critical path 几乎零延迟。

### 10.4 跨多轮的演化

| 时刻             | tokens 量 | 状态机做了什么                                                                         |
| ---------------- | --------- | -------------------------------------------------------------------------------------- |
| R_1 起手         | 1K        | Ct=∅, Cs=∅, Cr=∅。直接送                                                               |
| R_1 末（5 step） | 25K       | Ct=∅（未触发压缩）                                                                     |
| R_3 起手         | 75K       | 继承 R_2 末状态，next_input < budget，不动                                             |
| R_5 中           | 130K      | 接近 budget，开始触发 Ct                                                               |
| R_5 末           | 100K      | Ct = {若干 ID}，apply 后稳定                                                           |
| R_10 末          | 130K      | Ct 进一步扩张，仍可控                                                                  |
| R_15 末          | 145K      | Ct 候选耗尽。当前 R 内有 closed stage → Cs B 接管                                      |
| R_20 末          | 130K      | Cs 段摘要（在各 R 内独立切段）节省 ~50K                                                |
| R_30 末          | 150K      | R 内 Cs 也接近耗尽，**Cr 第一次激活**，把 R_2 折叠成 round summary（跨 R 累积才进 Cr） |
| R_50 末          | 130K      | R_1..R_25 全部进 Cr，每个 ~3K                                                          |
| R_100 末         | 366K      | 大量 Cr，配合保护最新 2 个已结束 R + 1 个 in-progress（共 3 raw R）                    |

**关键观察**：

- **早期（R_1-R_5）**：状态机几乎透明，无压缩开销
- **中期（R_5-R_30）**：Ct + Cs（**R 内**）渐进介入，cache 命中率高
- **晚期（R_30+）**：Cr 接管**历史 R**，新 R 走 Ct/Cs

**关键分工再强调**：每个 R 内的累积由 Ct + Cs 处理；多 R 间的累积由 Cr 处理。两者层级正交，不重叠。

### 10.5 跨轮重启的 trace

设 task 在 R_8 末崩了，跨进程重启 R_9：

```
[step 0] R_9.S_1 进程启动
  task_id 已知，从 DB 读 compaction_state:
    Ct_serialized = ["tc_3", "tc_5", "tc_7", "tc_8"]
    Cs_serialized = []
    Cr_serialized = []
    tokens_last = 100K

[step 1] 验证 + 反序列化（< 50ms）
  validCt = ∅
  for tcid in ["tc_3", "tc_5", "tc_7", "tc_8"]:
    if cacheExists(.compact.json/${tcid}.json):
      validCt.add(tcid)
    else:
      log warn
  # 假设全部可达 → validCt = {tc_3, tc_5, tc_7, tc_8}

  Cs = ∅（直接反序列化空列表）
  Cr = ∅（同）
  tokens = 100K

[step 2] R_9.S_1.prepareStep
  rawMsgs = AI SDK 提供（含 R_1..R_8 全部历史 + 新 user_R_9）

  Phase 1 RESTORE: apply(rawMsgs, validCt, Cs, Cr)
  # tc_3/5/7/8 按 .compact.json 替换
  # 其他全 raw

  Phase 2 CHECK:
    next_input = 100K + countNextStepInputTokens(rawMsgs)
                # = 100K + tokens(user_R_9)
                # ≈ 101K
  ≤ budget → 不触发

  Phase 4 SEND
```

**整个重启流程透明**——新 prepareStep 拿到与 R_8 末 LLM 看到的字节相同的视图（不变量 #3）。Anthropic prompt
cache 仍可能命中（因为前缀字节相同）。

### 10.6 跨设计章节索引

| 运行时行为                              | 设计章节        |
| --------------------------------------- | --------------- |
| ModelMessage / UIMessage 转换           | §8.7.1.1        |
| budget / target 计算                    | §1.3            |
| countNextStepInputTokens 三场景统一     | §5 末段         |
| apply 4 路径（Cr/Cs/Ct/raw 优先级）     | §8.7.1.4        |
| Ct 候选规则 oldest-first + hard ceiling | §6 + §2.3       |
| Cs B 路径 R 内 stage 检测               | §8.4.1          |
| Cs A 路径 R 内线性切段                  | §8.4.2          |
| **Cs vs Cr 作用域分工**（R 内 vs R 间） | §8.4.1.1        |
| Cr 候选筛选 + K_RECENT_ROUNDS_RAW       | §8.4.4.2        |
| precompute 调度                         | §8.4.7.4        |
| D-tier drop 占位                        | §8.4.5          |
| effective tokens 估算                   | §8.4.6          |
| 跨轮持久化                              | §9.4 / §9.7     |
| Cr 自包含恢复                           | §9.7.2          |
| stage R-bounded（不跨 R）               | §8.4.1.1 / §9.5 |

### 10.7 5 个不变量在运行时的体现

| 不变量               | 运行时体现                                                                        |
| -------------------- | --------------------------------------------------------------------------------- |
| **#1 追加性**        | 任何 step / round 都不修改 rawMsgs 历史，只追加新内容到末尾                       |
| **#2 单调性**        | Ct/Cs/Cr 集合只增长，跨 step / 跨 round 都成立                                    |
| **#3 确定性**        | apply 同样 (rawMsgs, Ct, Cs, Cr) 必产同字节 → Anthropic prompt cache 命中         |
| **#4 段不重叠**      | Cs entries 间不交叠 toolCallId；Cr entries 间不交叠 round idx                     |
| **#5 part / 轮对齐** | Cs 起止在 ToolUIPart 边界且 **R-bounded**（v1）；Cr 覆盖完整 (user, assistant) 对 |

破任意一条 → 退化、cache 失效、agent 行为异常。所有算法的设计都围绕同时维护这 5 条。

### 10.8 状态作用域 vs 转换时机：两个不同概念

> 容易混淆的关键点：Ct/Cs/Cr **的"作用域"** 和 **ModelMessage ↔ UIMessage 的"转换时机"**
> 是两个独立维度，不要把它们绑在一起理解。

#### 10.8.1 状态作用域：跨 step + 跨 round 的全局集合

Ct/Cs/Cr 不是 R 内临时态，它们持续累积：

```
R_1.S_1 末: Ct = {tc_3}
R_1.S_2 末: Ct = {tc_3, tc_5}                  # 同 R 内增加
R_1.S_n 末: Ct = {tc_3, tc_5, tc_7}
R_2.S_1 起手: Ct = {tc_3, tc_5, tc_7}          # 跨轮继承（§9.4）
R_2.S_2 末: Ct = {tc_3, tc_5, tc_7, tc_9}      # 继续增加
...
R_100.S_n 末: Ct = {许多 ID...}                 # task 终止才结束
```

**Ct/Cs/Cr 是整个 task 的全局单调集合**，存活于：

- L1 进程内存（同 process 任何 step / round 共享）
- L3 DB（跨 process 重启）

#### 10.8.2 转换时机：每个 prepareStep 一次

ModelMessage ↔ UIMessage 转换是 **prepareStep 粒度**的事，不是 R 粒度：

```
每个 prepareStep 内部:
  AI SDK 给 ModelMessage[]
       ↓ toUIMessages()
  UIMessage[]
       ↓ apply_on_ui(ui_msgs, Ct, Cs, Cr)     ← 引用全局 Ct/Cs/Cr 做替换
  UIMessage[] (修改后)
       ↓ toModelMessages()
  ModelMessage[]
       ↓ 返回 AI SDK 送 LLM
```

**关键点**：

- 转换发生在**每个 prepareStep 内部**，每次都跑完整链
- Ct/Cs/Cr 集合本身**不参与转换**——它们是抽象状态（Set<string> / Set<CsEntry> / Set<CrEntry>）
- toolCallId 在 ModelMessage 和 UIMessage 中是**同一个 ID**，所以 Ct/Cs/Cr 通过 toolCallId 在两种空间里都能对齐

#### 10.8.3 两个维度的正交关系

| 维度           | 取值                                    | 频率                  | 跨 round？              |
| -------------- | --------------------------------------- | --------------------- | ----------------------- |
| **状态作用域** | Ct / Cs / Cr 是全局单调集合             | 任何 step 都可能扩张  | **是**（§9 跨轮持久化） |
| **转换时机**   | ModelMessage → UIMessage → ModelMessage | 每个 prepareStep 一次 | 否（每次独立）          |

两者**正交**——状态可以静止不动（不扩张），转换照样每个 step 跑；状态可以扩张多次，转换路径不变。

#### 10.8.4 常见误解纠正

| 误解                                        | 真实情况                                                                               |
| ------------------------------------------- | -------------------------------------------------------------------------------------- |
| "Ct 是 R 内临时态，R 末清空"                | Ct 跨轮持续，**永不清空**（除非 task 终止）                                            |
| "ModelMessage 转 UIMessage 在 R 起手做一次" | **每个 prepareStep** 都重做，不是 R 起手                                               |
| "Ct 存在 UIMessage 里"                      | Ct **是独立 Set<string>**，与 message 无关；只通过 toolCallId 关联                     |
| "R 末 Ct 才生效"                            | Ct 在 step 末就生效，下个 prepareStep 立即用上                                         |
| "Cs entry 可以跨多个 R"                     | **不可（v1）**——Cs 是 R-bounded（§8.4.1.1）。每个 Cs entry 的 toolCallIds 同属一个 R   |
| "跨 R 大任务靠 Cs 一次摘要解决"             | 跨 R 累积**由 Cr 处理**（§8.4.1.1）。Cs 仅做 R 内段摘要                                |
| "Cs 集合按 R 分组存储"                      | Cs 仍是**全局 `Set<CsEntry>`**（作用域全局），只是每个 entry 的 toolRange 局限在一个 R |

#### 10.8.5 为什么这个区分重要

**从代码组织看**：

- 状态管理代码（Ct/Cs/Cr 的扩张 / 持久化）独立于转换代码（toUIMessages / toModelMessages）
- 状态可以 swap 实现（内存 vs DB），转换链不变
- 转换 helper 是无状态纯函数，可独立测试

**从调试看**：

- "为什么 R_2 看到压缩版？"——查 Ct/Cs/Cr 全局集合（状态作用域问题）
- "为什么 apply 输出不对？"——查 toUIMessages → applyOnUi → toModelMessages 链（转换时机问题）
- 错把两个问题混在一起会非常难排查

---

## 11. 范围与待定项

### 11.1 在范围内

- R1 内 step 间的状态多元组 `(msgs, Ct, Cs)` 演化
- 三条硬不变量 + Cs 段不重叠不变量
- 基于 LLM 实测 tokens 的下一步推算公式
- 决策逻辑（含候选规则 + Cs 触发分支）
- 压缩方式三层路径
- 跨工具摘要双路径（B stage / A linear）

### 11.2 暂不讨论

- 轮次降级（跨 R 的 round summary）
- Anthropic prompt cache 优化策略
- offload 存储的具体实现

### 11.3 已决议（Resolved）

| #   | 待定                               | 决议                                                                                                                                                                                                                                                                                                   |
| --- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Q3  | 候选挑选规则                       | **oldest-first + hard ceiling**。L0 为前置防线（§2.2），L1 hard ceiling 作为 L0 失效的安全网。`R_ceiling` 默认 0.5                                                                                                                                                                                     |
| Q4  | 候选耗尽兜底                       | **跨工具摘要（§8）**：B stage-aware 优先 + A linear cutoff 兜底。引入 `Cs` 压缩集与对应不变量                                                                                                                                                                                                          |
| Q4a | A 路径切点算法                     | **oldest-first 累加 token，到 `SEGMENT_LINEAR_CUTOFF_TOKENS = T_segment_min × 1.5 ≈ 7500` 切段**；遇 `write_todos` 或已有 Cs 覆盖部分强制切段；末尾段需 ≥ T_segment_min 才入 Cs。详见 §8.4.2                                                                                                           |
| Q4b | B 路径 stage 边界识别              | **依赖 `write_todos`**。两次相邻 write_todos 之间为 closed stage，其内 (tool, tool_result) 对作为压缩单元。详见 §8.4.1                                                                                                                                                                                 |
| Q4c | 段摘要目标体积 `T_segment_target`  | **3000 tokens**（在 anchor 保留容量 + narrative 充分性 + 压缩比 15× 之间取甜点）。同时 `T_segment_min = 5000 tokens`（小于此 stage 不进 B 路径，无 ROI）                                                                                                                                               |
| Q4d | 段摘要失败兜底                     | **简化 3 层 D-tier**（D0 LLM 1 次重试 / D1 drop 占位 / D2 ContextLengthError）。B/A 内部 LLM 失败透明降级为 drop placeholder；drop 是无 LLM 路径，天然 byte-identical 且不可能失败。详见 §8.4.4                                                                                                        |
| Q1  | budget 精确定义                    | **三元定义**（`W` / `W_eff` / `budget`）+ 4 项辅助参数（`W_system` / `W_tools` / `W_output` / `ratio`）。`budget = (W - W_system - W_tools - W_output) × ratio`，默认 ratio = 0.85。W_system 和 W_tools 每 round 起手用 js-tiktoken 实测。详见 §1.3                                                    |
| Q5  | Hysteresis 防颠簸                  | **触发用 budget，停止用 target**（不对称双阈值）。`target = budget × HYSTERESIS_TARGET_RATIO`（默认 0.85）。每个 tier 内部和跨 tier 切换都用 target；只有 D-tier drop 后用 budget；D4 错误判定也用 budget。颠簸频率从"每步触发"降到"每 ~5 步触发一次"。详见 §1.3 末段                                  |
| Q2  | tokens(tool_result × N) 何时 count | **(a) prepareStep 现场算**——倒序扫 rawMsgs 末尾连续 tool 消息（tokens_n 已含之前内容）。js-tiktoken sub-ms 级，无 schema 修改、无外部记账状态。S_1 没有 tokens_n 走全量分支（rawMsgs = [user] 很小）。详见 §5 末段                                                                                     |
| Q6  | 跨轮持久化                         | **3 类持久化层**（L1 进程内存 / L2 沙箱文件 / L3 DB）。Ct/Cs/Cr/tokens_n 跨轮继承，每轮起手重算 budget；**Cs R-bounded（v1）→ 跨 R 累积由 Cr 处理**；D-tier 跨轮逻辑等同轮内。**写入时机：onFinish 模式（每 R 末写 DB）**。v1 重点 L1 + L2，L3 序列化形态草案见 §9.7。详见 §9                          |
| Q7  | `T_target` 最终值                  | **1500 tokens**（在 anchor 保留容量 + 与段摘要 T_segment_target = 3000 的层级感 + budget 尺度下的 sub-1% 影响之间取平衡）。v1 不按工具类型差异化，单一全局值                                                                                                                                           |
| Q8  | anchor 列表声明方式                | **(a) 隐式**——通过统一压缩 system prompt（`tool-compact-helpers.ts:buildCompactSystemPrompt`）的"preserve identifiers / paths / numbers"约束保证。每个工具的 `compact()` 钩子可在 prompt 里追加自己的 anchor 提示（可选，非 schema 强制）。v2 可基于 production 数据决定是否升级到显式 per-tool schema |

### 11.4 待定项（Open）

| #   | 待定                                             | 备选                                                                   |
| --- | ------------------------------------------------ | ---------------------------------------------------------------------- |
| Q6a | DB Schema 字段精确化（Ct/Cs JSON 格式）          | L3 持久化实现细节；详见 §9.9                                           |
| Q6b | 沙箱文件丢失 / 不可达的恢复路径                  | 重启场景的边界条件                                                     |
| Q6c | 跨 task 共享缓存？（同 toolCallId 跨 task 复用） | 优化方向，v1 不必                                                      |
| Q6d | round 边界事件 / hook 接口                       | 给 UI 层暴露 R 边界信号                                                |
| Q6e | 长期对话的 Ct/Cs 体积爆炸                        | R 数 → ∞ 时 Cs 永久增长，需要"老 Cs entry 进一步压成 mega summary"机制 |

---

待定项将在后续推导中逐一展开。

---

## 改动日志

| 日期       | 变更                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-04-25 | 初稿。R1 内状态机骨架 + 三不变量 + token 推算 + 决策逻辑。Q1-Q6 待续。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-04-25 | 新增 §2 前置假设：分层防御。明确 L0（工具源头 cap）+ L1（本状态机）的职责分工，hard ceiling 重新定位为 L0 失效时的安全网。其余章节顺延 §3-§7。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-04-25 | §1.2 扩 Ct 定义（含 offload 映射含义）+ 新增 T_target / T_floor / R_ceiling 三常量。§6 决策逻辑展开 expand_compression 子流程。新增 §7 压缩方式（主 LLM 摘要 / 兜底结构化截断 / 紧急 dumb 截断三层路径）。§8 = 原 §7，Q3 移入"已决议"，新增 Q7/Q8。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-04-25 | §7 重组：新增 §7.1 通用约束（**截断必须保 schema 合规，不是字符串切割**），含 grep 反例。§7.4 兜底改为"工具特定结构化截断"（强调字段级截断）。§7.5 原"dumb 截断"改为"通用结构化截断"（schema-aware 字段级 fallback，非字符串切割）。§7.6 与不变量对齐隐式新增 schema 合规一项。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-04-25 | 新增 §8 Queue 耗尽与跨工具摘要。容量上限硬数学（500 tool × 平均 800 tokens = 400K，200K 模型在 step ~40 即耗尽）证明 Q4 是 first-class 设计而非 emergency。引入 `Cs`（Stage compression set）与对应不变量（单调 / 确定 / 段不重叠）。Cs override Ct。决策逻辑加入 expand_segment_summary 分支。原 §8 → §9。Q4 移入"已决议"，新增 Q4a-d（A 切点 / B 边界 / 段目标体积 / 段失败兜底）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-04-25 | Q4b/Q4c 决议：(b) B 路径用 `write_todos` 划分 stage；(c) `T_segment_target = 3000 tokens` + `T_segment_min = 5000 tokens`。新增 §8.4.1 B 路径精确规则。重写 §8.7 = "S\_{n+1} 的还原与扩张：apply 函数全貌"，含 4 子节：apply 精确语义（伪码）/ prepareStep 完整 4 phase 流程（Restore + Check + Expand + Send）/ 还原为何能 byte-identical（推导）/ Ct/Cs 状态归属。明确 **"每次 prepareStep 都从 raw msgs 开始，靠 apply 把 Ct_n 和 Cs_n 重新贴上去"** 的核心还原模型。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-04-25 | §8.7.1 重写为 6 子节的 apply 函数正确性规约（turn-based 模型，初版）。§8.6 同步增不变量 #5。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-04-25 | §8.7.1 二次重写：基于实际 AI SDK 6 数据结构 + 项目已有的 toUIMessages / toModelMessages 转换流（参考 step-compactor.ts:113-129）。从抽象 "turn" 改为具体 **UIMessage[parts]** 工作空间：apply 真实签名 = `(ModelMessage[], Ct, Cs) → ModelMessage[]`，内部转 UIMessage 操作 ToolUIPart（input/output 已配对在同一 part 内），再转回 ModelMessage。不变量 #5 改为 "part 对齐"（Cs 必须覆盖一段连续 ToolUIPart）。重写 7 子节：(1) 数据结构事实对比；(2) apply 真实签名；(3) part 对齐不变量；(4) apply_on_ui 精确伪码（5 路径分支）；(5) 替换路径表（按 part 分类）；(6) 6 项正确性保证（含转换可逆性）；(7) 完整 5-UIMessage 例子。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-04-25 | §8.7.1 三次重写（关键纠正）：之前误把单回合切成 5 条 UIMessage——错。AI SDK 6 把同回合的 assistant + tool 消息**全部折叠到 1 条 assistant UIMessage** 的 parts 数组里。R1 实际只有 **2 条 UIMessage**：1 user + 1 assistant。所有压缩工作都在 assistant.parts 数组上做。修正 §8.7.1.1（数据结构事实，加 ModelMessage / UIMessage 双形态对照）/ §8.7.1.3（part 对齐不变量加 "可跨多个 step-start 边界" 说明）/ §8.7.1.4（apply_on_ui 简化为遍历 ui_msgs 然后遍历 assistant.parts）/ §8.7.1.7（完整例子改成 2 条 UIMessage 形态，加多回合扩展说明）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-04-25 | §6 决策逻辑同步对齐 UIMessage[parts] 视角：候选枚举改为 "assistant UIMessage.parts 中的 ToolUIPart"（除 write_todos）。`raw_msgs: ModelMessage[]` 显式标注，强调 expand_compression 内部走 toUIMessages 转换。oldest-first 改为 "按 parts 数组中的出现顺序"。明确 size(p) = tokens(p.input) + tokens(p.output)。加引导：本节是 Ct-only 基础骨架，完整 4-phase 流程（含 Cs 兜底）见 §8.7.2。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-04-25 | Q4a 决议 + 全文伪码改 TypeScript：(a) 新增 §8.4.2 A 路径精确规则（线性切段）—— oldest-first 累加 token 到 `SEGMENT_LINEAR_CUTOFF_TOKENS ≈ 7500` 切段，遇 write_todos 或已覆盖部分强制切段；末尾段需 ≥ T_segment_min 才入 Cs；含 TS 实现 `expandSegmentSummaryViaLinear`。(b) 新增 §8.4.3 统一调度入口 `expandSegmentSummary`（B 优先 → A 兜底；B 不够时叠 A）。(c) 全文伪码统一改为 TypeScript：§6 expandCompression / §8.4.1 expandSegmentSummaryViaStage / §8.4.2 expandSegmentSummaryViaLinear / §8.4.3 expandSegmentSummary / §8.7.1.4 applyOnUi / §8.7.2 prepareStep。统一类型 `Set<string>` for Ct, `Set<CsEntry>` for Cs, `ToolUIPart`, `UIMessage[]` 等。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-04-25 | Q4d 决议（简化版）：§8.4.4 D-tier 折叠为 3 层——D0 LLM 单次重试 / D1 drop 占位（B/A 内部 LLM 失败透明降级 + B/A 跑完仍超时整批 drop）/ D2 ContextLengthError。删除原 D2 松绑 T_floor（边际价值小）和 skipList（不再需要"跳过 segment"状态）。`expandSegmentSummary` 返回类型回到 `Set<CsEntry>`。提取 `summarizeSegmentOrDrop` 单一入口（B/A 共用）。**R1 单回合状态机完整闭合**。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-04-25 | Q1 决议：新增 §1.3 容量与预算定义。三元核心 `W`（上下文窗口） / `W_eff`（有效上下文窗口）/ `budget`（压缩预算）+ 4 辅助参数 `W_system` / `W_tools` / `W_output` / `ratio`。公式：`budget = (W - W_system - W_tools - W_output) × ratio`，默认 ratio = 0.85（保守，对比 Claude Code ~93%）。给出 Sonnet 4.6 / Opus 4.7 实例。明确 `W_system` 和 `W_tools` 每 round 起手 js-tiktoken 实测，非常量。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-04-25 | Q5 决议：§1.3 末段加入 hysteresis 设计。新参数 `HYSTERESIS_TARGET_RATIO = 0.85` 和派生量 `target = budget × 该比例`。**触发-停止不对称**：触发用 `budget`，stop 用 `target`（< budget）。各 tier 内部循环 (`expandCompression` / `expandSegmentSummaryViaStage` / `expandSegmentSummaryViaLinear`) 把 stop condition 从 budget 改为 target。跨 tier 切换 (`expandSegmentSummary`) 也用 target。但 drop 阶段 (`expandWithDrop`) 用 budget（避免 drop 过头），D4 ContextLengthError 判定也用 budget。颠簸频率从"每步触发"降到"每 ~5 步触发一次"。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-04-25 | 模型上下文窗口对齐修正：Haiku 4.5 = 200K（小模型）；**Sonnet 4.6 / Opus 4.7 = 1M**（旗舰均为 1M 模式）。修正 §1.3 上下文窗口定义说明、§1.3 典型实例表、§8.2 对照预算表。原文档误把 Sonnet 4.6 标为 200K，已统一改为 1M。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-04-25 | Q2 决议：§5 末段加入 `countExtraToolTokens` 实现——选 (a) 现场算（倒序扫 rawMsgs 末尾连续 tool 消息）。给出 `estimateNextInput` 完整入口（S*1 走全量、S*{n+1} 走增量）。三方案对比表证明 (a) 最优。覆盖 4 种 edge case。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-04-25 | 命名优化：`tokensOfNewToolResults` → **`countExtraToolTokens`**。动词起头、"Extra" 自然表达"超出 tokens_n 的增量"，整句读起来更自然：`nextInput = tokens_n + countExtraToolTokens(rawMsgs)`。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-04-25 | 跨轮发现 + 第二次命名优化（Q6 准备）：`countExtraToolTokens` → **`countExtraInputTokens`**，break 条件从"非 tool"改为"遇 assistant"。理由：跨轮起手时末尾是 user 消息，旧函数会漏算 user*R*{n+1} tokens。新规则统一覆盖三种场景：(1) 末尾 tool 轮内常规、(2) 末尾 user（R_n 干净结束）、(3) 末尾 user 但前面有 tool（R_n 中断后接管）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-04-25 | Q6 决议：新增 §9 跨轮持久化（10 子节）。**3 类持久化层**：L1 进程内存（Ct/Cs/tokens 在 orchestrator 闭包持有）/ L2 沙箱文件（.compact.json + .stage.json + offload 跨 round 保留）/ L3 DB（跨进程重启用，schema 草案）。R\_{k+1}.S_1 起手契约：继承 Ct_R_k_final/Cs_R_k_final/tokens_R_k_last，**每轮起手重算 budget**（W_system/W_tools 实测）。stage 天然跨轮（B 路径 collectClosedStages 走整个 ui_msgs）。D-tier 跨轮等同轮内。5 项不变量跨轮全部保持。新加 Q6a-e 子待定（DB schema / 沙箱不可达恢复 / 跨 task 共享 / round hook / 长期对话 Ct/Cs 爆炸）。原 §9 → §10。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-04-25 | **Cr（轮摘要）层加入**：发现原设计漏了多轮累积爆炸场景（30+ R 即使 1M 模型也撞墙），加 Cr 作为 Cs 之上的第 4 层。新参数 `T_round_target = 3000` / `K_RECENT_ROUNDS_RAW = 3` / R_1 永久豁免。新章 §8.4.4 Cr 路径（带 6 子节：解决问题 / 候选筛选 / 算法 / summary 形态 / 调度整合 / 不变量），原 §8.4.4 D-tier 顺延为 §8.4.5。新增 §8.5.1 Cr entry 形态。覆盖优先级：**Cr → Cs → Ct → raw**。`apply` 签名扩为 `(rawMsgs, Ct, Cs, Cr)`。applyOnUi 改为先按 round 分组（Cr 检查），未覆盖才走 parts 处理（Ct/Cs）。`prepareStep` 调度引入新函数 `expandCrossLayer` 串联 Cs → Cr → drop。`collectRounds` 新增辅助函数。Cr 持久化加入 §9（`.round.json` 缓存 + Cr_R_k_final 跨轮继承）。算账：100 R 对话从原 2.5M tokens 压到 388K，**Cr 是 demo-grade → production-grade 的关键层**。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-04-25 | **tokens 估算的层级正确性修正**（Cr 引入后的衍生发现）：raw size 估算在层级压缩时 **3× 高估**——Cr 压一个已经过 Ct + Cs 的 round，raw 60K 但 effective 仅 22.5K，错估会导致 Cr loop 提前 break、fall-through 到 D-tier drop。新增 §8.4.6 "tokens 估算的层级正确性"统一规约。修订 §8.4.1 expandSegmentSummaryViaStage 用 `countEffectiveSegmentTokens`；§8.4.2 expandSegmentSummaryViaLinear 累加时按 effective（Ct 内 part 计 T_target）；§8.4.4 expandRoundSummary 用 `countEffectiveRoundTokens`。新辅助函数：`countEffectiveSegmentTokens` / `countEffectiveRoundTokens` / `applyToSingleRound`。安全网保留：每 tier 之间 `tokens(apply(...))` 全量 re-measurement 兜底。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-04-25 | **Cr 触发时机决议（§8.4.7）**：选 **B 主动 precompute + 反应式激活**。新增五维度评估框架（上下文 / 缓存 / 效果 / 花费 / 延迟），三策略对照证明 B 在前 3 维度零代价、维度 4 轻微付出（2-5% 主对话成本）、维度 5 大收益（100R 省 30-60s）。precompute 在 prepareStep 末尾 fire-and-forget；expandRoundSummary 改为 cache-first（先读 `.round.json`，miss 时 critical path 同步跑）。8 子节：评估框架 / 策略对照 / v1 决议 / 调度 / 执行 / cache-first 修改 / 异步状态管理 / 不变量验证。precompute 是纯优化层，不动 Cr 集合，所有不变量天然保持。**至此 R1 内 + 跨轮 + 多轮全维度闭环且 critical path 性能优化**。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-04-25 | **§9.7 Cr/Ct 持久化非对称**：明确 Cs/Cr entries 自包含（方案 B），与 Ct manifest+cache 分离的非对称设计。新增 §9.7.1 三集合存储非对称表 / §9.7.2 端到端恢复流程（含 cache 验证 + 反序列化伪码 + 恢复成本对比）/ §9.7.3 cache 不可达兜底（Ct 收缩破单调 vs Cs/Cr 不受影响）/ §9.7.4 byte-identical 跨 restore 保证。同步修订 §9.2 持久化对象表：Cs/Cr 沙箱文件标"否（仅 precompute hand-off）"。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-04-25 | **新增 §10 整体工作原理（运行时画面）**：从设计推导切到运行时画面。配 SVG 架构图 `/docs/images/compaction-state-machine_zh.svg`（rawMsgs → 4-phase → 4-tier → cache → SEND，含 background precompute 侧分支）。7 个子节：(1) 系统架构图 / (2) 一次未触发压缩的 prepareStep trace / (3) 触发 Ct 的 trace（带具体数字）/ (4) 跨多轮的演化表（R_1 → R_100 状态机各阶段） / (5) 跨轮重启 trace / (6) 跨设计章节索引（每个运行时行为指向对应设计章节） / (7) 5 个不变量在运行时的体现。原 §10 范围与待定项 → §11。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-04-25 | **§10.8 状态作用域 vs 转换时机**：澄清两个独立维度——(1) Ct/Cs/Cr **作用域是 task 全局单调集合**（跨 step + 跨 round 累积，永不清空，仅 task 终止才结束）；(2) ModelMessage ↔ UIMessage **转换时机是 prepareStep 粒度**（每个 step 内部跑完整 toUIMessages → apply_on_ui → toModelMessages 链）。两者正交。配 5 子节：作用域定义 / 转换时机定义 / 正交关系表 / 4 个常见误解纠正 / 为什么区分重要（代码组织 + 调试维度）。修正容易把"R 内临时态"或"UIMessage 内嵌状态"等误解。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-04-25 | **§8.4.1.1 跨轮 stage 的天然性与必要性**：解释为什么 Cs 可以跨 round。根本原因——stage 边界（write_todos）由 agent 决定，round 边界由 user 决定，两个独立"边界生成器"无同步机制 → 自然交错。配真实 React debug 场景示例（stage_1 跨 R_1 + R_2 头段）+ 强制对齐 vs 不对齐的对比表 + A 路径同样不被 round 边界打断。新增边界情况 "assistant 被 Cs 完全吃空"的 v1 处理（empty-parts guard）。同步在 §8.7.1.4 的 `processAssistantParts` 加 empty-parts guard：`if (newParts.length === 0) return null`，外层调用方跳过 null 结果。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-04-25 | **架构调整：Cs R-bounded（推翻前一条）**。重新对齐压缩层和系统的累积维度——R 内累积用 Cs（R-bounded），R 间累积用 Cr。**Cs 不再跨 R**（v1 决议），跨 R 的逻辑 stage 退到 R 内 A 路径 + Cr 兜底。修订内容：(1) §8.4.1 Stage 定义改为"单个 R 内"，`collectClosedStages` 按 R 分组扫，新增 `findClosedStagesInRound`；(2) §8.4.1.1 整体重写为 "Cs vs Cr 的作用域分工"，含累积维度映射表 + 经验观察 + 跨 R 长任务退化路径；(3) §8.4.2 A 路径加 R 边界强制切段（按 round 迭代），不跨 user message；(4) §8.7.1.4 applyOnUi `emittedSegments` 移到 per-round scope，移除 `processAssistantParts` 的 null 返回 + empty-parts guard；(5) §9.5 重写为 "stage R-bounded：跨 R 累积由 Cr 处理"。**关键收益**：apply / 调度 / 心智模型显著简化，与系统物理模型对齐（R = user 一次提问 + agent 完整回答）。**关键代价**：跨 R 长任务的 B 摘要质量略降（被拆成多个 R 内段），由 A + Cr 接管。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-04-25 | **R-bounded 调整的连带清理**：自顶向下扫描后修正所有遗漏：(1) §9.6 "D-tier 跨轮触发场景" 改为 "跨轮起手时的扩张链"，删除 "B/A 跨轮整个 stage 摘要" 描述，重写为 4 阶段链（Ct → Cs(R内) → Cr(跨R) → drop）；(2) §10.4 跨多轮演化表更新文案，明确 R 内 Cs vs 跨 R Cr 分工；(3) §10.6 跨章节索引加 "Cs vs Cr 作用域分工" + "stage R-bounded" 两条，B/A 描述加 "R 内"；(4) §10.8.4 误解纠正表新增 3 条（Cs 不可跨 R / 跨 R 用 Cr / Cs 仍全局集合但 entry R-bounded）；(5) §9.10 / §11.4 Q6 决议更新表述。SVG 无需更新（"跨工具段摘要" 指 Cs 跨多个 tool 而非多个 R，含义未变）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-04-25 | **§9.7.5 写入时机：onFinish 模式**：明确 v1 持久化时机契约——AI SDK `onFinish` 回调每 R 末写 DB 一次。配 TS 实现（loadCarry / streamText 集成 / 序列化）+ 时机选择对比表（每 step 末 vs R 末 vs task 末，R 末 ROI 最高）+ 进程崩溃边界 case 分析（极少触发，破 byte-identical 一次但功能正确）+ 中断+继续场景兼容性（R-bounded + onFinish 天然 handle，无需新增专门章节）。修正前面 "persist before SEND" 的过度设计，改为更简单的 R 末持久化模式。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-04-25 | **Q7 / Q8 收尾决议**：(Q7) `T_target = 1500 tokens`——anchor 保留容量优先，相比 1000 多 500 tokens 在 budget 尺度下 sub-1% 影响。v1 单一全局值，不按工具差异化。同步更新 §1.2 状态符号表和 §8.4.4 Cr 对照中的 1000-1500 → 1500。(Q8) anchor 保留方式 = 隐式（通过统一压缩 system prompt 强制），不引入 schema 级 anchor 字段。每工具 `compact()` 钩子可在 prompt 追加自己的 anchor 提示。**至此除 Q6a-e 等 v2 长尾优化外，v1 设计完全闭环**。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-04-25 | **关键 bug 修复：tool→text/user→user 替换破坏 Anthropic alternation**。Cs 把 ToolUIPart 替换为 text part 后、Cr 把 (user, assistant) 对替换为 user UIMessage 后，`convertToModelMessages` 会产生连续同 role messages（Anthropic API 拒绝，issue #2420）。修订内容：(1) §8.5 / §8.5.1 加 summaryPart vs summaryMessage 的角色与位置精确定义 + 对照表，明确 Cs 的 text 在 assistant.parts 内（容器决定 role）、Cr 的 message 是独立 user role；(2) 新增 §8.7.1.8 "tool→text / user→user 替换的 alternation 修复"——含问题机制 / AI SDK 6 行为验证 / mergeConsecutiveSameRole 实现 / 4 种触发场景验证表 / apply 流水线更新（增加 post-process）/ 不变量保持验证。**apply 签名仍是 `(ModelMessage[], Ct, Cs, Cr) → ModelMessage[]`，但内部增加 mergeConsecutiveSameRole post-process 步骤**。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-04-26 | **重命名 `T_floor` → `T_min`**。原命名引发两个困惑：(1) "floor" 常用语义是"下界"，但此变量实为"入选候选的最小体积"，语义错位；(2) 数值上 `T_floor = 4500` > `T_target = 1500`，"floor 大于 target"反直觉，读者读到候选规则时通常需要回查定义。改用 `T_min`（候选最小体积）后与 `T_target` 在同一族内语义清晰，且和文档已有的"候选/入选"措辞对齐。变更范围仅文档命名（§1.2 符号表、§3.5 候选规则、§4 容量估算、§8.4.4 D-tier、§10.7 演练），代码侧无对应常量需迁移。changelog 历史条目（2026-04-25 各条）保留原 `T_floor` 字样以保留时间线语境。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-04-27 | **保护规则简化：移除 R_1 永久豁免 + K_RECENT 改 2**。原设计三层保护（R*1 永久 + K_RECENT=3 已结束 + in-progress）—— 实测发现：(a) R_1 永久豁免假设"R_1 = 任务定义"只在单任务 agent 一次性执行场景成立，通用对话里 R_1 可能是闲聊；Cr 摘要本就保留用户意图，R_1 折叠后意图仍以 round summary 形式留在前缀。(b) K=3 实际等于 4 raw round（含 in-progress），多 step round 体积下保护区已超 budget（5 step×4K×4≈80K > 35K budget），保护沦为提前 throw。修订内容：§1.3 参数表 K=3→2 + 含义说明；§8.4.4.1 容量表更新公式（`4×25K + N×3K` → `3×25K + (N+1)×3K`）；§8.4.4.2 保护规则从 3 条砍 2 条 + 加 K=2 选型理由（R*{n-1} 强依赖 / R*{n-2} 经常引用 / R*{n-3+} Cr summary 够用）+ 示例表更新；§8.4.4.3 / §8.4.7.4 算法移除 `if (idx === 0) return false`；§11 R_100 末容量更新。代码同步：`K_RECENT_ROUNDS_RAW = 2` + 新增 `isRoundProtected(idx, total)` helper（`round-utils.ts`）抽出 `resolveRoundStatus` / `buildResult` 双写保护检查。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-04-27 | **D-tier D1 完整化 + ContextLengthError 主循环接管**：原实现把 D-tier 简化为只有 D2 throw（comment 注 "顶层 expandWithDrop 留 v2"），导致 Ct + Cs + Cr 不够直接抛错。本次补齐 D1：(a) `drop-tier.ts` 新增 `makeDropLinearPlaceholder(count, offloadPath)`（Cs linear cutoff LLM 失败兜底，原 `if (!summaryMsg) return result` 改为退化到 placeholder，保证 Cs 至少消除 [0..cutoff] 体积）；(b) 新增 `makeDropToolCacheEntry(toolCallId, offloadPath)` 给顶层 dropTools 用（与 LLM 生成的 compact cache 同 shape，piggyback 在 Ct 缓存机制 + state.tools 上，下次 replayAll byte-identical）；(c) `tool-compaction.ts` 新增 `dropTools(messages, deps, state, currentTokens, budget)` 函数，无 LLM 固定 placeholder，stop 用 budget 而非 target，不受 K_RECENT 保护（spec §9.6 "drop 不区分 round"）；(d) `step-compactor.ts` 在 Phase 5 (Cr) 和原 Phase 6 (D2 throw) 之间插入新 Phase 6 D1 dropTools，D2 改名 Phase 7。同步 P0 主循环接管：(e) 新增 `isContextLengthError` 类型守卫 + `describeContextOverflow(error)` 返回 `{ code: "context_overflow", userMessage, logContext }`；(f) `task-orchestrator` / `chat-execution` / `desktop agent-handler` 三处调用方加 instanceof 判别，命中后给用户友好提示而非 raw stack。                                                                                                                                                                                                                                                                                            |
| 2026-04-27 | **死字段清理：删除 `compactedRoundIds`**。早期版本设计的 Cr 层第四 index 字段 `compactedRoundIds: number[]`（Cr 折叠的 round idx 列表），实际 `prepareInitialMessages` 的恢复逻辑用 count-based（`compactedRounds.{summarized, dropped}` 计数）从未读取过该字段——纯写入字段。全链路删除：`@zapvol/common` `taskMetadataSchema` / `@zapvol/backend` `CompactionCheckpoint` / `EMPTY_COMPACTION_CHECKPOINT` / `createCheckpointCapture` / `task-service.ts` `loadCompactionCheckpoint` + `finalizeRound` 签名 / 三处调用方。`RoundCompactionState` 改为 runtime-only（步骤内去重 + 重放），跨轮持久化由 count 语义承载。Cr 完全自包含序列化（含 summaryMessage 内嵌）留 v2（spec §9.7.1 方案 B）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 2026-04-27 | **文件重命名：`d-tier.ts` → `drop-tier.ts`**。单字母 `d` 不易理解，spec 称 "D-tier"（drop tier），代码文件名应一致。同步更新 5 处 import（orchestrator / step-compactor / step-summarizer + 2 个测试文件）。文件头 docstring 重写：明确标注 "Drop tier — 压缩失败的最底层兜底"，列出 3 层降级（D0 LLM 重试 / D1 placeholder / D2 ContextLengthError）+ 4 个 placeholder 工厂的服务对象（Cs / Cr / dropTools 共用）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 2026-04-28 | **K_RECENT_ROUNDS_RAW: 2 → 1**。前一条变更（2026-04-27）从 K=3→2 已揭示同一规律：保护区与 budget 紧耦合，多 step round 下保护越激进越逼近"提前 throw"。继续观察实际场景（特别是 BUA 类同质化操作：连续浏览器点击、长 ReAct 循环），R*{n-2} 与 R*{n-1} 内容高度同质，Cr summary 完全可承担引用——保留它纯粹是浪费 budget。修订内容：§1.3 K=2→1 + 含义说明（保护 R*{n-1} + in-progress = 总 2 raw round）；§8.4.4.1 容量表更新（`3×25K + (N+1)×3K` → `2×25K + (N+1)×3K`）；§8.4.4.2 选型理由重写（hysteresis + 体积保护已防 R*{n-1} 自身被压，K 不需保 R\_{n-1}）；示例表 K=2→1 更新。代码侧 `config.ts` `K_RECENT_ROUNDS_RAW = 2 → 1`，测试用例改为引用常量而非硬编码 2。EN/zh-cn marketing docs + 5 个 SVG（agent-compaction / orchestrator / lifecycle 双语）同步更新。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-04-28 | **术语对齐：`planCompactedRounds` → `setupCompactedRounds`，`ContextOverflowError` → `ContextLengthError`**。两个改名都为消歧。(1) "plan" 与 agent 域内"任务规划"重名，把 round 入口准备阶段的字段改用更直接的 `setup`。涉及 `orchestrator.ts:InitialMessagesResult` 字段、`agent-round.ts:createCheckpointCapture` 形参、`StepCompactorState.summarizedRoundCount` 注释、checkpoint-capture 测试、en/zh marketing docs 公式行 + lifecycle / cross-round 共 4 张 SVG。(2) `ContextOverflowError` 是自创名，OpenAI / Anthropic 都用 `context_length_exceeded`，重命名为 `ContextLengthError` 让客户端能与上游 SDK 错误码同一处理路径。同步重命名：`CONTEXT_OVERFLOW_CODE` → `CONTEXT_LENGTH_CODE`、字面值 `"context_overflow"` → `"context_length_exceeded"`、`isContextOverflowError` → `isContextLengthError`、`describeContextOverflow` → `describeContextLength`、`ContextOverflowDescription` → `ContextLengthDescription`。涉及 `drop-tier.ts` 主定义、`compaction/index.ts` + `agent/index.ts` 重导出、`step-compactor.ts` / `orchestrator.ts` / `step-summarizer.ts` 内部引用、3 处调用方（`task-orchestrator.ts` / `chat-execution-service.ts` / `agent-handler.ts`）、`drop-tier.test.ts` + `step-compactor.test.ts` 测试、3 张 SVG（agent-compaction 双语 + state-machine zh）。175 backend 测试全过；marketing 构建通过。                                                                                                                                                                                    |
| 2026-04-28 | **`token-estimation.ts` → `next-input.ts` + `estimateNextInput` → `countNextInput` + `countExtraInputTokens` → `countNextStepInputTokens`**。三个改名都为消歧 + 命名族对齐。(1) 文件名"estimation"过于泛化（所有 token 计算都带估算成分，包括 `countTokens` 自己），不能区分这个文件的独特职责——状态机 §5 "下一次 LLM 调用的 input token 数"，改名 `next-input.ts` 直接对应文件干的事。(2) `estimateNextInput` → `countNextInput`：和已有 `countTokens` 命名族对齐，"count" 暗示"累加"语义，"estimate" 容易让人误以为是另一种独立估算路径。(3) `countExtraInputTokens` → `countNextStepInputTokens`："extra" 没说清楚是位置上的 tail 还是别的、role 也不挑（实际同时统计 user / tool / 二者混合），改用语义"pending"（待发送给 LLM 的）后无歧义，与 `countNextInput` 配对自然——`next_input = tokens_n + pending`。同步函数 `tokensOfSegmentEffective` / `tokensOfRoundEffective` → `countEffectiveSegmentTokens` / `countEffectiveRoundTokens`（形容词后置不符合 JS 惯例 + 与 `count*` 族对齐）。涉及 `next-input.ts` 主定义、`step-compactor.ts` import + 调用 + 注释、`next-input.test.ts` 测试、`context-tokens-flow.test.ts` 文件头注释、state-machine doc 伪码 6 处 + SVG 公式行、en/zh `compaction.md` 算法块 + 配置表 T_TARGET 行。175 backend 测试全过。文件层级关系厘清：`backend/src/utils/token-utils.ts` 是底层 tokenizer 原语（全 backend 共用），`backend/src/agent/compaction/next-input.ts` + `effective-tokens.ts` 是 compaction 域特定的高层语义计算（依赖 `countTokens` 但不被反向依赖），不应合并。 |
