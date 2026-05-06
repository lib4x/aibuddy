# Compaction Cache Strategy

> **文档定位**：聚焦 Anthropic prompt
> cache 的**物理约束**与**经济学**——状态机不变量层管不到、但落地实施时反复回查的硬事实。
>
> **不是**：状态机语义（见 `apps/marketing/src/content/docs/zh-cn/architecture/compaction-state-machine.md`）
>
> **不是**：实施差异分析（见 `.claude/design/compaction-implementation-gap.md`）
>
> **是**：cache 物理约束事实表 + cache 命中率经济学 + budget 渐进迁移策略 + cache 监控待办
>
> **来源**：抽离自原 `compaction-redesign.md`（2026-04-23）的 §4 / §6.4 / §6.5 / §7 /
> N1-N3，剔除已被 state-machine 和 gap 文档覆盖的部分。

---

## 1. Anthropic Prompt Cache 物理约束

> 参考：https://platform.claude.com/docs/en/build-with-claude/prompt-caching

### 1.1 五条核心机制（verbatim）

**(a) Backward lookback 20 blocks**

> "On each request the system computes the prefix hash at your breakpoint and checks for a matching cache entry. If none
> exists, it walks backward one block at a time, checking whether the prefix hash at each earlier position matches
> something already in the cache. The lookback window is **20 blocks**."

**(b) Reads refresh TTL for free**

> "The cache is refreshed for no additional cost each time the cached content is used."

**(c) Minimum cacheable size**（**silent failure** —— 没有报错）

| Model                                  | Minimum Tokens |
| -------------------------------------- | -------------- |
| Opus 4.7 / 4.6                         | 4096           |
| Sonnet 4.6                             | 2048           |
| Sonnet 4.5 / Opus 4.1 / Sonnet 4 / 3.7 | 1024           |
| Haiku 4.5                              | 4096           |
| Haiku 3.5                              | 2048           |

> "Shorter prompts cannot be cached, even if marked with `cache_control`. Any requests to cache fewer than this number
> of tokens will be processed without caching, and **no error is returned**."

**(d) Hierarchy invalidation**

> "The cache follows the hierarchy: `tools` → `system` → `messages`. Changes at each level invalidate that level and all
> subsequent levels."

**(e) 4 breakpoint 上限**

> "If 4 explicit block-level breakpoints already exist, the API returns a 400 error. With automatic caching enabled, you
> can have at most 3 explicit breakpoints."

### 1.2 关键澄清：block 是什么

文档没直接定义，从示例反推：**block = 单个 content block（content element），不是 message，不是 token 单位**。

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

一次 agent step 的 block 数估算：

| Step 产物                              | Block 数      |
| -------------------------------------- | ------------- |
| Assistant message: text + tool_use × 2 | 3             |
| Tool result message × 2                | 2             |
| **每步合计**                           | **~5 blocks** |

**20-block lookback 窗口 ≈ 4 步**。

### 1.3 Block 数 vs Token 数（独立约束）

| 概念                  | 单位                        | 含义                                    |
| --------------------- | --------------------------- | --------------------------------------- |
| Block                 | 结构单位（content element） | lookback 窗口计数（20 blocks）          |
| 最小 cacheable tokens | Token 数量                  | 整段 prefix 总 token 数，达不到不 cache |

两个独立约束，**都要满足**才有 cache。

**巨型 block 不切分**：50K token 的 text 仍然是 **1 个 block**，占 20-block 窗口的 1 个 slot。`cache_control`
只能放在 content block 边界，不支持 intra-block 切分。

含义：

| 压缩方式                                    | 省 tokens | 省 blocks                     |
| ------------------------------------------- | --------- | ----------------------------- |
| 工具截断（压缩 tool_result 内容）           | 是        | 否 —— 还是 1 个 block         |
| Stage summary（插入摘要 part）              | 是        | 否（+1 block）                |
| Round summary（U+A → 1 条 summary message） | 双倍      | **是** —— 从 ~5 blocks 压到 1 |

**关键**：**round
summary 是唯一真正压缩 block 数的机制**。Token 压缩救 cache 命中的 token 账，但救不了 block 链条——long-running
task 必须靠 round summary 把 block 计数压下来才能让 lookback 窗口接得上。

### 1.4 AI SDK → Anthropic API 的 cacheControl 映射

读 `@ai-sdk/anthropic@1.2.12` 源码 `dist/index.mjs:210-220`：

```javascript
for (let j = 0; j < content.length; j++) {
  const part = content[j];
  const isLastPart = j === content.length - 1;
  const cacheControl =
    getCacheControl(part.providerMetadata) ?? (isLastPart ? getCacheControl(message.providerMetadata) : void 0);
  //              ↑ 仅"最后一个 part"继承 message-level
}
```

**关键事实**：代码里 `providerOptions.anthropic.cacheControl`
设在 message 级别时，SDK 把它**只应用到该 message 的最后一个 content part**。

| 代码层                                    | Anthropic API 层                                                    |
| ----------------------------------------- | ------------------------------------------------------------------- |
| `addCache(msgIndex)`                      | `cache_control` 标在 message[msgIndex] 的**最后一个 content block** |
| Cache prefix end = message[msgIndex] 末尾 | Cache prefix end = 该 message 最后一个 block 结束处                 |
| Message 距离                              | Block 距离，**通常 2-5× 倍放大**                                    |

**含义**：`lastIndex - compactedPrefixEnd = 15` 条 message 看似不远，映射到 Anthropic 的 block 坐标可能 **40-75
blocks**，远超 20-block 窗口。

### 1.5 message ↔ block 距离放大系数（含硬算）

按"每条 message 平均 3-4 content block"估算：

| 任务长度 | 代码层 msg 数 | Anthropic block 数 | Cache 链条状态                       |
| -------- | ------------- | ------------------ | ------------------------------------ |
| 5 步     | ~10           | ~30 blocks         | 需 2 个中继断点                      |
| 15 步    | ~30           | ~90 blocks         | 需 3 个中继断点 + round summary 压缩 |
| 30 步    | ~60           | ~180 blocks        | 必须大量 round summary 压缩          |
| 50+ 步   | 100+          | 300+ blocks        | 压缩深度是关键                       |

断点配额：4 个（automatic 占 1，剩 3 个显式）× 20 blocks = **60 blocks 硬上限**。**即使中等长度任务也会超**。

**两个机制正交互补**：

1. 工具截断负责**压 tokens**（省 cache miss 时的成本）
2. Round summary 负责**压 blocks**（让 20-block 窗口能接上）
3. **"message 距离"和"block 距离"不等比** —— 监控和策略计算必须用 block 距离
4. 长任务的 cache 可用性 ≈ round summary 压缩深度 × 断点中继策略

**Round summary 与 compactedPrefixEnd 映射的特例**：round-summary message 本身是 1 个 block（一条 text-only user
message），所以 `compactedPrefixEnd` 对应的 block 位置 ≈ `summarizedRoundCount`
——这个映射**碰巧 1:1**，不需要放大。大部分 block 放大发生在 `compactedPrefixEnd` **之后**的 pending 区。

---

## 2. Cache 经济学

### 2.1 定价表

| 操作            | 费率（相对 base input） |
| --------------- | ----------------------- |
| 正常输入        | 1×                      |
| 写 5-min cache  | 1.25×                   |
| 写 1-hour cache | 2×                      |
| 读 cache hit    | 0.1×                    |

### 2.2 回本公式

- **5-min TTL**：1 次读回本（k ≥ 0.28）
- **1-hour TTL**：2 次读回本（k ≥ 1.11）

**漂移断点 vs 稳定断点**：

| 断点类型                            | 写入次数 | 期望读次数          | 经济性         |
| ----------------------------------- | -------- | ------------------- | -------------- |
| 漂移（last-msg / last-user）        | 每步重写 | ≈ 1（下一步就移）   | 边际正但回本紧 |
| 稳定（system / compactedPrefixEnd） | 1 次     | N 次（本轮 + 跨轮） | 高一个数量级   |

### 2.3 缓存命中率决定 BUDGET 模式

**20% 模式（现状）**：

```
每步上下文 ≈ 40K tokens
缓存命中率：中（压缩频繁 → cache invalidation 频繁）
每步成本 ≈ 40K × 0.55× ≈ 22K 相对单位
```

**85% 模式（state-machine 设计目标）**：

```
每步上下文 ≈ 170K tokens
理想（命中率 90%+）：170K × 0.19× ≈ 32K
退化（命中率 50%）：170K × 0.55× ≈ 94K
```

**决定成败的是命中率**：

- 若命中率 > 80% → 85% 模式比 20% 便宜 20-30%
- 若命中率 < 50% → 85% 模式比 20% 贵 3-5×

**直接切 0.2 → 0.85 等于"先上高速再修刹车"**。必须先做 cache 优化基础设施。详见 §4 渐进迁移。

### 2.4 优化四大杠杆

1. **1-hour TTL**：agent 任务常 > 5min，5-min
   TTL 经常冷。1-hour 写成本 2×，但寿命 12×，期望收益碾压。**仅适用于稳定断点**——漂移断点用 1h 反而更亏（理论最多 1 读，break-even 需 2 读）
2. **更激进的 precompact**：降
   `PRECOMPACT_TRIGGER_TOKENS`（现 2500）让小工具在 finish 时压（cache 安全时机），减少 mid-round 压缩 spike
3. **滞后带（hysteresis）**：state-machine §1.3 已设计 `HYSTERESIS_TARGET_RATIO=0.85`，避免 budget 越界 1 token 就触发
4. **Cache breakpoint 额度审计**：4 个断点目前怎么用、是否最优——需 telemetry 驱动

---

## 3. 漂移断点 vs 稳定断点（待数据驱动）

### 3.1 现状

`applyCacheControl` 每步放 3 个显式断点（加 system 自动 1 个 = 4 满额）：

| 断点                       | 位置              | 性质     |
| -------------------------- | ----------------- | -------- |
| compactedPrefixEnd         | 摘要前缀末尾      | **稳定** |
| last user (if last ≠ user) | 最新 user 消息    | 漂移     |
| last message               | 最后一条          | 漂移     |
| (system 占 1 配额)         | tools/system 之后 | 稳定     |

### 3.2 经济学对比

漂移断点（以 last-msg 为例）：

- 每个位置只被"写一次、读一次"
- 写成本 1.25× + 读成本 0.1×（下一步） vs 不标 1×
- 单步节省 = 1 - 0.1 - 0.25 = **0.65× 那段 tokens**
- 数学正向，但**每写入只回本 1 次读**——刚过 5-min 临界（k=0.28），1-hour 不回本（k=1.11 > 1）

稳定断点：

- 写一次，读 N 次（N = 本轮步数 + 跨轮命中次数）
- 摊薄到 N 次读，经济性高一个数量级

### 3.3 优化方向（需观测数据）

四个候选方案，**不要凭推理硬改**——长 step 少 / 高节奏多 turn 场景下 last-msg 仍值得；大 subagent 长等待场景可能真不值得：

| 方案  | 描述                                           | 风险                                                                         |
| ----- | ---------------------------------------------- | ---------------------------------------------------------------------------- |
| A     | 接受现状 + 上 1-hour TTL 救济                  | 漂移断点用 1h 不回本，浪费写成本                                             |
| B     | 移除 last-msg 断点                             | 失去显式声明的"已见过"前缀；待验证 Anthropic 是否做隐式 longest-prefix-match |
| C     | 启发式：本步贡献 > 5K tokens 才标 last-msg     | 阈值难调                                                                     |
| **D** | **差异化 TTL：稳定断点用 1h，漂移断点用 5min** | 实施成本中，预期收益最确定                                                   |

**先做观测**：在 `cache.breakpoints_placed` telemetry 加这 3 个字段，**积累 1-2 周数据**后决策：

- `prefixTokensApprox`（前缀 token 估算）
- `tokensAddedThisStep`（本步新增 tokens）
- `lastMsgPositionDelta`（last-msg 位置变化量）

---

## 4. BUDGET_RATIO 渐进迁移

state-machine §1.3 目标值 = 0.85，现状 = 0.2。**不要一步切**——成本模型完全变（见 §2.3），需中间观测。

### 4.1 为什么渐进

`budget`
是状态机的**触发阈值**，但实际生效路径（cache 命中率、写入频率、断点位置）依赖完整的 cache 基础设施。直接拉满会暴露未发现的退化路径——成本可能反而升 3-5×（§2.3）。

### 4.2 三阶段

**Phase 1：基础设施（不动 BUDGET_RATIO）**

- 改动：state-machine + gap doc 的 P0/P1 全部，加 §3 cache telemetry 三字段
- 验收：cache hit rate baseline + 告警上线 + 平均每轮 LLM 压缩调用数下降
- 时长：开发 5-7 天 + 观察 1-2 周

**Phase 2：探索性上调 → 0.5**

- 改动：`BUDGET_RATIO = 0.5`（中间阶梯，验证 context 扩 2.5× 后 cache 是否维持）
- 验收：cache hit rate 维持 Phase 1 水平 + 成本下降 20%+ + P99 延迟不劣化
- 时长：1-2 周观察
- 失败回滚：跌回 0.2，回 Phase 1 查原因

**Phase 3：对齐设计目标 → 0.85**

- 改动：`BUDGET_RATIO = 0.85` + state-machine W_eff 三元 + hysteresis 完整落地
- 验收：cache hit rate ≥ 80% + 成本相对 20% 基线下降 40%+ + 413 reactive 触发率 < 0.1%

---

## 5. Cache 相关待办

> 状态机和 gap doc 不覆盖的 cache 专属待办。

### 5.1 N1：最小 cacheable size 保护（紧急）

若 `compactedPrefixEnd` 之前的 token 数 < model 最小门槛（2048-4096），标 `cache_control` 是 **silent failure**。

- [ ] `applyCacheControl` 加前缀 size 检查：< model_minimum 不标 breakpoint（占额度无意义）
- [ ] `cache.breakpoints_placed` telemetry 加 `prefixTokensApprox` 字段
- [ ] 读 response 的 `cache_creation_input_tokens` / `cache_read_input_tokens`，0/0 时告警（silent failure 真实信号）

### 5.2 N2：20-block 窗口监控

`last-msg` 到 `compactedPrefixEnd` 距离 > 20 时 lookback 断链。

- [ ] telemetry 加 **真实 block 距离**字段（不是 message index 差）；实现：对每条 message 的 content 数组累加 length
- [ ] 监控 `lastIndex - compactedPrefixEnd` 的 block 距离分布
- [ ] 若 > 20 比例高：考虑在 `20 × k` 位置（k=1, 2, ...）显式中继断点
- [ ] `length/2` fallback 改成 **block 层 length/2**，不是 message 层（当前在 block 空间位置不稳定）

### 5.3 N3：Hierarchy invalidation 审计

Tool discovery 动态开关工具（MCP）会改 tools 定义 → 整个 cache 链失效。

- [ ] 检查 `activeTools` 在 prepareStep 里是否会频繁改动
- [ ] 若会，权衡：工具池稳定性 vs cache 寿命

---

## 改动日志

| 日期       | 变更                                                                                                                                                                                                                                                                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-04-26 | 抽离自 `compaction-redesign.md`（2026-04-23 三轮迭代）的 §4 cache 经济学、§6.4 Anthropic cache 物理约束、§6.5 漂移断点分析、§7 渐进迁移、N1-N3 待办。剔除已被 state-machine.md / gap.md 覆盖的部分（现状快照 / vs CC 对齐 / 改动清单 / 开放讨论 70%）。文档定位收敛为"cache 物理事实表 + 经济学推理"。原 `compaction-redesign.md` 删除。 |
