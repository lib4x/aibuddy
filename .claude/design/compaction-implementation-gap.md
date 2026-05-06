# Compaction 实现差异分析（v1 设计 vs 现状）— **已归档**

> **状态**：**ARCHIVED** —— 本文档原本作为 spec → 实现的 gap 清单（PR 1-9 的 todo list），当时所有 P0 /
> P1 项均已完成。其后实现进一步演进（Cr 形态从 user-role 改为 assistant-role；大量类型/函数/常量重命名），spec 与实现都已偏离本 gap 文档参照系，本文档不再准确。
>
> **当前权威源**：
>
> - **架构文档**：`apps/marketing/src/content/docs/{en,zh-cn}/architecture/compaction.md`（描述当前实现）
> - **形式化 spec**：`apps/marketing/src/content/docs/zh-cn/architecture/compaction-state-machine.md`（已同步更新到当前实现）
>
> 本文件保留作为 PR 1-9 的工程化历史记录；新读者请直接看上述权威源。

---

## 1. 总览

> **校验日期**：2026-04-26（每条经实测，详见 §3 / §4 file:line 锚点）

---

## 1. 总览

> **校验日期**：2026-04-26（每条经实测，详见 §3 / §4 file:line 锚点）

| 维度                  | 现状                                                                               | v1 设计                                            | 差距                                                         |
| --------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------ |
| 压缩集层数            | Ct ✓ + Cs ✓（stage-aware）+ RoundFallback（≠ 设计 Cr）                             | **3（Ct + Cs + 动态 Cr）**                         | **动态反应式 Cr 缺失**；现有 RoundFallback 实质是 precompute |
| Cs R-bounded          | **隐式 R-bounded**（按 assistant 逐个处理，未形式化）+ **缺 `T_segment_min` 阈值** | 强制 R-bounded + 阈值过滤                          | 需显式约束 + 加阈值                                          |
| Cs A 路径形态         | **整体 prefix-cutoff**（非分段累加）                                               | oldest-first 累加切段，3 条强制边界                | 算法形态不同，需重写                                         |
| budget 模型           | 固定 ratio = 0.2（无 W_eff / target / hysteresis）                                 | 三元 + hysteresis（W_eff × 0.85, target 0.85）     | 需重构                                                       |
| alternation 修复      | 无（Cr 上线即触发 Anthropic 拒绝）                                                 | mergeConsecutiveSameRole 后处理                    | **P0 阻塞**                                                  |
| 持久化                | onFinish + createCheckpointCapture（task.metadata jsonb）                          | onFinish 模式 + Cr_serialized 字段                 | 已对齐时机，需扩 Cr 字段                                     |
| precompute            | Ct ✓（PRECOMPACT_TRIGGER_TOKENS）+ Cr ✓（RoundFallback，但写 DB 而非 sandbox）     | Ct + Cr precompute（设计写 sandbox `.round.json`） | 已对齐，落盘位置可议                                         |
| D-tier 兜底           | 无 drop placeholder；失败退 truncated 原样                                         | D0 重试 / D1 drop / D2 抛错                        | 完全缺失                                                     |
| effective tokens 估算 | 全 raw（因 Cr 未叠加暂未触发）                                                     | 每层 effective                                     | 上 Cr 即触发，需先做                                         |
| 不变量                | 隐式                                                                               | 5 条显式                                           | 需校验 #4 段不重叠 / #5 part&轮对齐                          |

---

## 2. 文件清单（现状）

| 文件                                 | 现状职责                                                            | 设计章节           |
| ------------------------------------ | ------------------------------------------------------------------- | ------------------ |
| `compaction/config.ts`               | 压缩参数常量（BUDGET / TOOL / SUMMARY / TAIL / ROUND_TOOL）         | §1.3 / §7 / §8.4.x |
| `compaction/types.ts`                | CompactionDeps / ToolCompactionState / StageState / RoundFallback   | §6 / §8.4.x / §8.5 |
| `compaction/step-compactor.ts`       | 三阶段 compact()：fallback 消费 → 工具截断 → LLM 摘要               | §6 + §8            |
| `compaction/tool-compaction.ts`      | 体积保护 + hard ceiling + LLM/兜底压缩                              | §6 + §7            |
| `compaction/orchestrator.ts`         | prepareInitialMessages（round 决策 + raw round 内 tool/stage 还原） | §8.7.2             |
| `compaction/round-summarizer.ts`     | 轮摘要 LLM 调用 + 格式化                                            | §8.4.4 Cr          |
| `compaction/step-summarizer.ts`      | 段摘要 LLM 调用（B/A 路径）                                         | §8.4.1 / §8.4.2    |
| `compaction/compaction-restorer.ts`  | tool/stage 还原缓存回放                                             | §8.7.1 apply       |
| `compaction/precompact.ts`           | onToolCallFinish 工具层预压                                         | §8.4.7             |
| `agent-round.ts`                     | 轮起点初始化 + prepareStep 钩子 + cache 控制                        | §8.7.2 / §9.4      |
| `apps/server/src/db/schemas/task.ts` | DB schema（metadata 含 compactedRounds/toolIds/stageIds）           | §9.7               |

---

## 3. 常量对照（`config.ts`）

> **校验日期**：2026-04-26。所有"现值"列均经实测，附 file:line。

| 常量                                    | 现值（file:line）                                                                         | v1 设计值                         | 操作                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------- |
| `BUDGET_RATIO`                          | 0.2（`config.ts:15`）                                                                     | **0.85**                          | 调整（v1 是 `W_eff × ratio`，不是 `W × ratio`）                   |
| `T_target`                              | **无显式常量**（`step-summarizer.ts:103` 的 `budget × 0.5` 是冷却值，与 target 语义无关） | **1500**                          | **新增**                                                          |
| `T_min`                                 | 无                                                                                        | **4500**（= 3 × T_target）        | **新增**                                                          |
| `T_segment_target`                      | 无                                                                                        | **3000**                          | **新增**                                                          |
| `T_segment_min`                         | 无                                                                                        | **5000**                          | **新增**                                                          |
| `T_LINEAR_SEG_TARGET`                   | 无                                                                                        | **7500**（= T_segment_min × 1.5） | **新增**                                                          |
| `T_round_target`                        | 无                                                                                        | **3000**                          | **新增**                                                          |
| `R_ceiling` (`TOOL_HARD_CEILING_RATIO`) | 0.5（`config.ts:40`）                                                                     | 0.5                               | 已对齐                                                            |
| `TOOL_KEEP_BUDGET_RATIO`                | 0.3（`config.ts:32`）                                                                     | 同                                | 已对齐                                                            |
| `K_RECENT_ROUNDS_RAW`                   | 无                                                                                        | **3**                             | **新增**                                                          |
| `HYSTERESIS_TARGET_RATIO`               | 无                                                                                        | **0.85**（target = budget × 此）  | **新增**                                                          |
| `W_output`                              | 无                                                                                        | **8K**（输出预留）                | **新增**                                                          |
| `PRECOMPACT_TRIGGER_TOKENS`             | 2500（`config.ts:53`）                                                                    | 保留                              | 已对齐（Ct 用）                                                   |
| `TOOL_TRUNCATE_CHARS`                   | 1000 chars（`config.ts:24`）                                                              | 移除（用 token 而非 char）        | 调整                                                              |
| `SUMMARY_KEEP_BUDGET_RATIO`             | 0.4（`config.ts:65`）                                                                     | —                                 | 现有但设计未提；linear cutoff 用                                  |
| `SUMMARY_COOLDOWN_RATIO`                | 0.1（`config.ts:68`）                                                                     | —                                 | 现有但设计未提；摘要冷却用                                        |
| `TAIL_CEILING_RATIO`                    | 0.5（`config.ts:82`）                                                                     | —                                 | 现有但设计未提；尾部超大输入兜底                                  |
| `ROUND_TOOL_OUTPUT_CHARS`               | 2000（`config.ts:91`）                                                                    | —                                 | 现有但设计未提；round-summarizer 给压缩 LLM 前的 tool output 截断 |
| `ROUND_TOOL_ARG_CHARS`                  | 100（`config.ts:94`）                                                                     | —                                 | 现有但设计未提；round-summarizer 给压缩 LLM 前的 tool arg 截断    |

---

## 4. 行为对照（按设计章节）

### 4.1 budget / target / hysteresis（§1.3）

**现状**（`agent-round.ts:138` + `step-compactor.ts:61` + `orchestrator.ts:98`）：

```ts
const budget = Math.floor(contextWindow * BUDGET_RATIO); // 三处独立算
```

- 单 budget，**无 target / hysteresis 概念**
- 停止条件均直接用 `budget`（`step-compactor.ts:78` `if (currentTokens < budget) return`）
- 无 `W_system` / `W_tools` / `W_output` 拆解；不实测固定开销
- 无 `target = budget × HYSTERESIS_TARGET_RATIO` 派生量

**v1 设计**：

```ts
const W_eff = W - W_system - W_tools - W_output; // 三层缓冲
const budget = W_eff * 0.85; // 触发阈值
const target = budget * HYSTERESIS_TARGET_RATIO; // 0.85 → 停止条件
```

**改动**：

- [ ] 加 `W_system` / `W_tools` 实测（每 R 起手 js-tiktoken 算）
- [ ] 加 `W_output` 常量 = 8000
- [ ] 加 `target` 派生量
- [ ] **改动文件**：`agent-round.ts`（W 计算）、`config.ts`（常量）、`step-compactor.ts`（停止条件 budget → target）

### 4.2 Ct（§6 + §2.3）

**现状**（`tool-compaction.ts:59-100`）：

- 候选筛选：`refs` 收集所有未压 ToolUIPart（`:67-77`），**无 size 阈值过滤**——不论体积大小都进候选
- 保护规则：`selectCandidatesByBudget`（`:82`）用 `TOOL_KEEP_BUDGET_RATIO=0.3` 体积保护
- hard ceiling：`TOOL_HARD_CEILING_RATIO=0.5` 优先（`:46`-`:50` 注释说明）
- 停止条件：`if (tokens <= budget) break`（`:99`）—— **用 budget，无 target**
- 与 v1 设计差距：缺 `T_min` 候选过滤（小工具进候选浪费 LLM）+ 停止用 budget 而非 target（无 hysteresis）

**v1 设计**：

```ts
candidates = parts.filter(p => !Ct.has(p.toolCallId) && size(p) >= T_min)
priority   = candidates.filter(p => size(p) > budget * R_ceiling)   // hard ceiling 优先
queue      = [...priority, ...rest_oldest_first]

while (estimatedInput > target) { ... }  // hysteresis: 用 target 停止
```

**改动**：

- [ ] 显式引入 `T_floor` 过滤
- [ ] 停止条件 `budget` → `target`
- [ ] **改动文件**：`tool-compaction.ts`（候选筛选 + 循环条件）

### 4.3 Cs B 路径（§8.4.1 / §8.4.1.1）

**现状**（`step-summarizer.ts:136-184` + `stage-grouping.ts`）：

- `runStageCompactionAllRounds`（`:136`）**确实按单个 assistant 处理**——通过 `assistantOrdinal`
  跟踪当前是 result 中第 N 个 assistant，逐个尝试
- `extractStageGroups`（`stage-grouping.ts`）按 `write_todos` part 切分单个 assistant 的 parts
- **隐式 R-bounded**：因为每次只处理 1 个 assistant 的 parts，stage 不可能跨 R——但**未形式化为不变量**，依赖"每 assistant 一个 round"的 AI
  SDK 假设
- 缺 `findClosedStagesInRound` 的显式 R 分组扫
- 缺 v1 设计的 `T_segment_min`（5000）阈值过滤——`tryStageCompactionAt` 不区分 stage 体积，所有 completed stage 都进
- LLM 失败：返回 null fallback，无 retry / drop placeholder（见 §4.6）
- **校正前文**：原文档说"可能允许跨 R"——**实测已 R-bounded（但未显式约束）**，这是更精确表述

**v1 设计**（**R-bounded**）：

```ts
function expandSegmentSummaryViaStage(rawMsgs, Ct, Cs, nextInput) {
  const rounds = collectRounds(toUIMessages(rawMsgs));
  const closedStages = [];
  for (const round of rounds) {
    if (round.assistantMsg === null) continue; // current in-progress 跳过
    closedStages.push(...findClosedStagesInRound(round));
  }
  // ... 按 stage 摘要，每 entry tool_range 必同 R 内 ...
}
```

**改动**：

- [ ] **加入 R 边界**：`collectClosedStages` 改为按 R 分组扫
- [ ] 新增 `findClosedStagesInRound` helper
- [ ] Cs entry 加约束：tool_range 内所有 toolCallId 同属一个 R
- [ ] 停止条件 `budget` → `target`
- [ ] **改动文件**：`step-summarizer.ts`、`types.ts`（CsEntry 类型）

### 4.4 Cs A 路径（§8.4.2）

**现状**（`step-summarizer.ts:267-321`）：

- `calcCutoffIndex`（`:267`）：从尾部倒序按 `SUMMARY_KEEP_BUDGET_RATIO=0.4` 累加体积，超阈值即 cutoff
- 硬约束：`lastUserIdx`（`:269`）+ `lastPlanAnchorIdx`（最后一个 write_todos，`:277`）取最小
- `filterExistingSummaries`（`:313`）：跳过已有的 framework 摘要消息
- **无 R 边界强制切段**——cutoff 是消息级整体切，不按 round 内/外区分
- **无 segment 累加切段**——A 不是设计文档说的"oldest-first 累加 token，达 7500 切段"，而是**整体一刀切**
- 与 v1 设计差距巨大：实质是"prefix summary + suffix preserve"模式，不是分段累积模式

**v1 设计**：3 条强制切段边界：

1. 遇 `write_todos` part
2. 遇已被 Cs 覆盖的 part
3. **遇 user message（新 R 起手）**

```ts
outer: for (const round of rounds) {
  if (round.assistantMsg === null) continue;
  for (const part of round.assistantMsg.parts) {
    // ... 累加 + 切段 ...
  }
  tryCloseSegment(); // ← R 边界强制切段
}
```

**改动**：

- [ ] 加入 R 边界强制切段
- [ ] 段内累加用 effective tokens（Ct 内 part 计 T_target，否则 raw）
- [ ] **改动文件**：`step-summarizer.ts`

### 4.5 Cr（§8.4.4）—— **概念混淆需澄清 + 完整新增动态 Cr**

> **关键澄清**：现有 `round-summarizer.ts` 与设计文档的 Cr **不是同一概念**，两者命名相近易混淆。

**现状**（`round-summarizer.ts` + `orchestrator.ts:resolveRoundStatus` + `step-compactor.ts:applyFallbacks`）：

现有"轮次摘要"机制叫 **RoundFallback**，是**预生成 + 异步备用替换**模型：

- `round-summarizer.ts` 的 `generateRoundSummary` 在每个 round 结束（`onFinish`）异步预压一份 summary 存 DB
- `orchestrator.ts:resolveRoundStatus`（`:233-301`）在 `prepareInitialMessages`
  时按 budget 决定哪些老 round 用 summary 替换、哪些 dropped
- `step-compactor.ts:applyFallbacks`（`:238-255`）在 step 内按 `appliedFallbackCount` 单调消费这些 fallback
- DB 字段：`compactedRounds: { summarized, dropped }`

**与 v1 设计 Cr 的差异**：

| 维度     | 现状 RoundFallback                                              | v1 设计 Cr                                  |
| -------- | --------------------------------------------------------------- | ------------------------------------------- |
| 触发时机 | 每 R 末**预生成**（无条件）                                     | 仅当 Ct + Cs 不够时**反应式触发**           |
| 应用时机 | prepareInitialMessages 起手用，step 内消费                      | prepareStep 内动态扩张                      |
| 数据形态 | DB-stored RoundSummary（先扁平字段后 jsonb）                    | `Set<CrEntry>` with embedded summaryMessage |
| 候选保护 | 无（最旧到最新线性消费）                                        | 保护 R_1 + 最新 K=3 + current in-progress   |
| 摘要形态 | 内嵌 user-role text（`wrapRoundSummary` `orchestrator.ts:312`） | 独立 user-role UIMessage                    |
| 失败兜底 | 无（generateRoundSummary 失败 → 该 round 无 fallback 可用）     | D-tier drop placeholder                     |

**两者关系**：v1 设计的 Cr
precompute（§8.4.7）**正好对应现有的 RoundFallback 预生成模式**——但设计还要求一个**反应式动态 Cr 层**叠在上面。所以现状是：**precompute 模式已有（即 RoundFallback），动态 Cr 层缺**。

**改动方向**：不应把 RoundFallback 拆掉重写，而是：

1. RoundFallback → 重命名为 `Cr precompute` 概念（§8.4.7 设计的 fire-and-forget 部分）
2. 加一层**动态 Cr 反应式触发**（§8.4.4 主体），优先读 precompute 缓存，miss 同步跑
3. 加 `CrEntry` 类型 + 候选筛选保护规则 + 不变量校验

**v1 设计**：

- entry 形态：`CrEntry { id, roundRange, summaryMessage: UIMessage(role="user"), offloadPath }`
- 候选筛选：保护 R_1 + 最新 K=3 个完成 round + 当前 in-progress
- 算法：oldest-first，逐 R 压
- summaryMessage 是**独立 user-role UIMessage**（非 part）

**改动**：

- [ ] 新建 `compaction/round-cs-summarizer.ts`（或扩展 `round-summarizer.ts`）
- [ ] `types.ts` 加 `CrEntry` 类型
- [ ] 实现 `expandRoundSummary(rawMsgs, Ct, Cs, Cr, nextInput)`
- [ ] 实现 `collectRounds` / `findCrEntry` helper
- [ ] 实现 round summary 的 LLM prompt + offload 落盘
- [ ] **改动文件**：新建 + `types.ts` + `step-compactor.ts`（调度集成）

### 4.6 D-tier 失败兜底（§8.4.5）

**现状**（`step-summarizer.ts:204-233` + `tool-compaction.ts` + `step-compactor.ts:184`）：

- `createSummaryMessage`（`step-summarizer.ts:204`）：循环 `[compactionModelId, compactionFallbackModelId]`
  一次，单尝试**无重试**；全失败返回 null，调用方退到 truncated 原样
- `batchSummarizeStages`（`step-summarizer.ts:489-553`）：同上，有 fallback model 但单次尝试，失败返回 null
- `tool-compaction.ts` 的 `compactToolPart` 失败：返回原 part 不替换
- `step-compactor.ts:184` 顶层 `compact().catch`：任何 throw 降级到 raw + boundary，不传播
- **完全无 drop placeholder 概念**——失败就退到 truncated 原样，**不会改变 Cs 集合**
- 与 v1 设计差距：缺 D0（单次重试）+ D1（drop placeholder 进 Cs）+ D2（ContextOverflowError）

**v1 设计**（简化 3 层）：

- D0：LLM 单次重试
- D1：drop placeholder（无 LLM 调用，固定文本）
- D2：抛 `ContextOverflowError`

**改动**：

- [ ] 新增 `expandWithDrop(rawMsgs, Cs, nextInput)` —— 把剩余未压 part 整批 drop
- [ ] `summarizeSegmentOrDrop` 包装：失败转 placeholder
- [ ] **改动文件**：`step-summarizer.ts` + 新建 `compaction/drop-placeholder.ts`

### 4.7 effective tokens 估算（§8.4.6）

**现状**（grep 全 compaction/）：

- 无 `tokensOfSegmentEffective` / `tokensOfRoundEffective` 函数
- token 估算统一走 `countTokens(messages)`（`utils.ts`）—— 全量 raw 估算
- `tool-compaction.ts:99` 用 `tokens` 减去 compactResult 的 `tokenReduction` 估算节省
- 现状：**层级未叠加**（因 Cr 缺失），所以"raw 高估"问题暂未触发
- 实施 Cr 后立即触发：raw 估算下 Cr 高估 3-4× → 提前 break → drop 兜底

**v1 设计**：每层用 effective tokens：

```ts
function tokensOfSegmentEffective(stage, Ct) {
  let total = 0;
  for (const part of stage.toolParts) {
    total += Ct.has(part.toolCallId) ? T_target : size(part);
  }
  return total + stage.nonToolPartTokens;
}

function tokensOfRoundEffective(round, Ct, Cs) {
  return tokens(applyToSingleRound(round, Ct, Cs));
}
```

**改动**：

- [ ] 新增两个 helper
- [ ] B/A/Cr 算法的 `estimatedInput -= ...` 都用 effective
- [ ] **改动文件**：`step-summarizer.ts` / round-summarizer / 新建 `compaction/effective-tokens.ts`

### 4.8 precompute（§8.4.7）

**现状**：

- **Ct precompute**（`precompact.ts:34-89`）：`createPrecompactHook` 在 `experimental_onToolCallFinish`
  触发，工具完成后 token 超 `PRECOMPACT_TRIGGER_TOKENS=2500` 立即跑 compact LLM 写 cache。**已对齐 v1 设计**
- **Cr precompute**：现有 `round-summarizer.ts` 的 `generateRoundSummary` 在 `onFinish` 触发——**实质是 Cr
  precompute**（fire-and-forget + 缓存写 DB）—— 但与设计文档的 §8.4.7 规约形态不同（设计写 sandbox `.round.json`
  而非 DB）

**v1 设计**：

**改动**：

- [ ] 新增 `scheduleCrPrecompute(rawMsgs, Cr)` —— fire-and-forget
- [ ] 新增 `backgroundPrecomputeCr(round)` —— 重试 + 写 `.round.json`
- [ ] `expandRoundSummary` 改为 cache-first（先读 `.round.json`，miss 同步跑）
- [ ] **改动文件**：`precompact.ts` / 新建 `compaction/round-precompute.ts`

### 4.9 apply 函数（§8.7.1）

**现状**（`compaction-restorer.ts` + `step-compactor.ts:replayAll`）：

- `replayAll`（`step-compactor.ts:161-184`）：分两阶段——(a) `applyFallbacks` round 层替换；(b)
  tool/stage 缓存还原（仅在 pending 区域）
- `restoreRoundCompactions`（`compaction-restorer.ts`）按 round 调用，per-round 作用域
- `applyToolRestoration` / `applyStageRestorationAllRounds`：从 `.compact.json` / `.stage.json` cache 重放
- **无 Cr 分支**（因 Cr 整层缺失）—— 等价于设计的 applyOnUi 但只覆盖 Ct + Cs +
  RoundFallback 三层（RoundFallback 在外层先消费，进入 Ct/Cs 时已不见老 round）
- `processAssistantParts` 的 `emittedSegments` 是 per-round scope（`step-summarizer.ts:178-180`）已对齐设计

**v1 设计**：

- 工作空间是 UIMessage[parts]
- 5 路径：user/text → write_todos → Cs → Ct → raw
- 外层按 round 分组，先查 Cr，再处理 assistant.parts
- emittedSegments **per-round scope**（Cs R-bounded 后不需跨 round 共享）

**改动**：

- [ ] applyOnUi 加 Cr 分支（外层 round 检查）
- [ ] processAssistantParts emittedSegments 改 per-round scope
- [ ] 移除 empty-parts guard（R-bounded 后不需要）
- [ ] **改动文件**：`compaction-restorer.ts`

### 4.10 mergeConsecutiveSameRole（§8.7.1.8）—— **完全新增**

**现状**：grep 全 codebase 无 `mergeConsecutiveSameRole` / `merge-roles` / 任何同 role 合并逻辑。

- Cs text part 替换 ToolUIPart 后会产生连续 assistant；
- Cr user-role message 与 user_R{k+1} 产生连续 user；
- **Anthropic API 拒绝**（issue #2420）。
- 现状没爆发：因 Cr 缺失 +
  Cs 的 stage 摘要插入位置在 assistant 内（不直接产生连续 user）。**Cr 一上线立即触发 API 拒绝**。

**v1 设计**：

```ts
function mergeConsecutiveSameRole(modelMsgs: ModelMessage[]): ModelMessage[] {
  const out = [];
  for (const msg of modelMsgs) {
    const last = out[out.length - 1];
    if (last && last.role === msg.role && (msg.role === "user" || msg.role === "assistant")) {
      out[out.length - 1] = { ...last, content: [...last.content, ...msg.content] };
    } else {
      out.push(msg);
    }
  }
  return out;
}

// apply 流水线
async function apply(rawMsgs, Ct, Cs, Cr) {
  const uiMsgs = toUIMessages(rawMsgs);
  const outUi = applyOnUi(uiMsgs, Ct, Cs, Cr);
  const modelMsgs = await toModelMessages(outUi);
  return mergeConsecutiveSameRole(modelMsgs);
}
```

**改动**：

- [ ] **新增** `mergeConsecutiveSameRole` 实现
- [ ] **集成到 apply 流水线**末尾（必需，否则 Cs/Cr 触发就报错）
- [ ] **改动文件**：新建 `compaction/merge-roles.ts` + `compaction-restorer.ts` 调用

### 4.11 countExtraInputTokens（§5）

**现状**（`step-compactor.ts:71-76`）：

```ts
let currentTokens = options.deps.getContextTokens?.() ?? countTokens(messages);
```

- **无 `countExtraInputTokens` 函数**——估算策略不同于设计文档
- 优先用 `deps.getContextTokens()`：业务层 `ZapvolContext.contextTokens` 实时快照（`agent-round.ts onStepFinish` 写入）
- 兜底用 `countTokens(messages)` 全量重算
- **设计文档的 `tokens_n + countExtraInputTokens` 增量推算未实现**——但实际等价：`getContextTokens()`
  拿的是上一步 LLM 实测后的精确值（含本步 tool_result），与设计公式同义但口径不同
- 风险：当 `deps.getContextTokens` 未注入（纯单测）或回 null 时，兜底 `countTokens(messages)`
  是 O(N) 全量算；高频调用会慢

**v1 设计**：倒序遇 `assistant` 即停，覆盖 3 场景（tool 末 / user 末 R 干净 / user 末 R 中断）。

```ts
function countExtraInputTokens(rawMsgs: ModelMessage[]): number {
  let total = 0;
  for (let i = rawMsgs.length - 1; i >= 0; i--) {
    if (rawMsgs[i].role === "assistant") break; // 上次 LLM 输出终点
    total += tokens(rawMsgs[i]); // user 或 tool 都计入
  }
  return total;
}
```

**改动**：

- [ ] 验证现有逻辑是否覆盖跨 R 起手的 user 增量
- [ ] 如不覆盖：改 break 条件为 `role === "assistant"`
- [ ] **改动文件**：`step-compactor.ts`

### 4.12 持久化（§9.7.5 onFinish 模式）

**现状**（`agent-round.ts:createCheckpointCapture` + `apps/server/src/db/schemas/task.ts`）：

- `agent-round.ts` 的 `createCheckpointCapture` 在 `onFinish` 累积当 R 末压缩状态写 `task.metadata`
- DB schema：`taskMessage` 表有 `compression` jsonb 字段（`task.ts:50` 区域）；`task.metadata` 存
  `compactedRounds: { summarized, dropped }` / `compactedToolIds[]` / `compactedStageIds[]` / `contextTokens`
- **无独立列字段**（如 `Cr_serialized` / `compactedRoundIds`）—— 全部走 metadata jsonb
- 已对齐 onFinish 模式的写时机
- 与 v1 设计差距：缺 Cr entries 的内嵌持久化结构（设计要求 `Cr_serialized` 含 summaryMessage 内嵌）

**v1 设计**：onFinish 每 R 末写 DB，含 Ct / Cs / Cr / tokens_last。

**改动**：

- [ ] DB schema 加 `compactedRoundIds`（Cr indices）
- [ ] checkpoint 加 Cr 字段持久化
- [ ] DB schema 字段 `Cr_serialized` JSON（含内嵌 summaryMessage，方案 B）
- [ ] **改动文件**：`apps/server/src/db/schemas/task.ts` + `agent-round.ts`

---

## 5. 必做改动优先级

### P0（必须先做，否则无法跑）

> **状态字段说明**：`pending` 待开始 / `in-progress` 进行中（含 PR 链接）/ `done` 已合 / `n/a` 实测发现已对齐或不需要。
>
> **完成判据**：每项实施时再补；列填 `[TBD]` 表示未填。

| #        | 改动                                                                                                                                                              | 文件                                                                                                                   | 估算   | 状态                       | PR            | 完成判据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ | -------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P0-1** | `mergeConsecutiveSameRole` 实现 + 集成 apply 流水线                                                                                                               | 新建 `merge-roles.ts` + `utils.ts` 收口                                                                                | 0.5 天 | **done**                   | PR 2          | ✅ 新建 `merge-roles.ts`；统一收口集成到 `utils.ts:toModelMessages`（8 个 caller 自动受益）；13 个新单测覆盖 §8.7.1.8 4 场景 + 边界（空/单条/规整 alternation/连续 tool 不合并/string↔array content/幂等/system 不合并）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| **P0-2** | budget / target / hysteresis 重构（W_eff / target / 实测 W_system+W_tools）                                                                                       | `config.ts` + 新建 `budget.ts` + `step-compactor.ts` + `step-summarizer.ts` + `tool-compaction.ts` + `orchestrator.ts` | 1 天   | **partial (PR 3)**         | PR 3          | ✅ W_eff 三元 + hysteresis target 落地：新建 `budget.ts` 提供 `computeBudget()` / `targetFromBudget()` helper；trigger 用 budget、stop 用 target 在 4 个文件里贯彻（step-compactor Phase 3/4 stop / tool-compaction loop stop / step-summarizer cooldown+stop+cutoff / orchestrator resolveRoundStatus）；`BUDGET_RATIO = 0.2` 不动（cache-strategy §4 渐进迁移 Phase 1）；W_system / W_tools 用静态默认值（10K / 5K）—— **runtime 实测留 P0-2b**（在 agent-round 起手用 js-tiktoken 测系统 prompt + 工具 schema 后通过 `opts` 传入）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **P0-3** | 新增常量（T_MIN / T_TARGET / T_SEGMENT_MIN / T_SEGMENT_TARGET / T_LINEAR_SEG_TARGET / T_ROUND_TARGET / K_RECENT_ROUNDS_RAW / HYSTERESIS_TARGET_RATIO / W_OUTPUT） | `config.ts`                                                                                                            | 0.2 天 | **done**                   | PR 1          | ✅ 9 常量定义 + JSDoc 引用 state-machine §1.3 / §8.4                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **P0-4** | Ct 候选规则加 `T_MIN` 过滤（停止条件改 target 留到 P0-2）                                                                                                         | `tool-compaction.ts`                                                                                                   | 0.3 天 | **done**                   | PR 1          | ✅ `compactTools` 候选收集时过滤 `size < T_MIN × 4 chars`；2 个新单测覆盖小工具拒绝 + 大工具进候选                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **P0-5** | Cs B 路径形式化 R-bounded（实测已隐式 R-bounded，需显式 + 加 `T_SEGMENT_MIN` 过滤） + Cs A 路径重写为分段累加切段                                                 | `step-summarizer.ts`                                                                                                   | 1.5 天 | **partial (PR 1 + PR 5)**  | PR 1, PR 5    | PR 1：B 路径 gate-mode + T_SEGMENT_MIN gate ✅；PR 5：B 路径"仅压达标 stage" + summary inline 化（state-machine §8.5 spec：summary 是 text part 嵌入 assistant.parts，**不是独立 user-role 消息**）；按 stage 体积过滤 compactable，**仅 compactable 进 LLM**，未达标保留原始 parts inline；rebuilt assistant.parts = `[prefix, ...interleaved(summary text 或 原 parts), suffix, active]`；消除 PR 2 mergeConsecutiveSameRole 在 B 路径上的根因（不再产生连续 user）。**A 路径分段累加重写**留 P0-6（依赖 CsEntry 数据结构 + apply 重写，与 Cr 一起落地）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| **P0-6** | 新增动态 Cr 反应式层（CrEntry / expandRoundSummary / 候选保护 R_1 + K=3 / 调度集成）—— 现有 RoundFallback 转作 precompute 角色                                    | 新建 `round-utils.ts` + `d-tier.ts` 扩 + `types.ts` + `step-compactor.ts` + `orchestrator.ts`                          | 3 天   | **done (PR 6a + 6b + 6c)** | PR 6a, 6b, 6c | PR 6a：foundation 数据结构 + 工具函数。PR 6b：阶段重排（Ct → Cs → Cr → D）+ K*RECENT 保护 + Phase 2 drop 用 budget + CrEntry 创建。PR 6c：(a) **D2 ContextOverflowError 抛错** 替代 PR 6b 的 log-only 兜底；(b) **`makeRoundDropPlaceholder`** 加进 d-tier.ts（user-role UIMessage 含 `[ROUND DROPPED]` 标记 + `R*{idx+1}` 引用 + 有/无 offloadPath 的恢复路径分支）；(c) **`RoundFallback.roundIndex`** 字段加进 types.ts，orchestrator.buildResult 设 `roundIndex: i`，consumeMoreFallbacks 创建 CrEntry 用真实逻辑 round index（替代 PR 6b 的 fallback index 占位）；(d) **`createStepCompactor`错误处理分级** —— ContextOverflowError 透传给 agent 主循环，其他 throw 降级到 raw + log；(e) **8 个新单测**（5 makeRoundDropPlaceholder + 3 ContextOverflowError）。**留 v2**：顶层`expandWithDrop`（Cs 整批 drop，需 CsEntry 数据结构重构）+ apply Cr 分支重写（需 applyOnUi 整合）+ RoundFallback 重命名为 Cr precompute（cosmetic）+ Cs-aware tokensOfRoundEffective（依赖 CsEntry 数据结构）+ DB schema TaskMetadata.compactedRoundIds 持久化字段。 |

**P0 合计**：约 6.5 天

### P1（功能完整必需，可同时进行）

| #        | 改动                                                             | 文件                                                                                           | 估算   | 状态               | PR   | 完成判据                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------ | ------------------ | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P1-1** | effective tokens 估算 helper                                     | 新建 `effective-tokens.ts` + `step-summarizer.ts`                                              | 0.5 天 | **partial (PR 4)** | PR 4 | ✅ `tokensOfSegmentEffective` 落地：Cs 段 effective tokens 估算（Ct 中的 part 计 T_TARGET，否则 countTokens raw）；T_SEGMENT_MIN gate 在 `tryStageCompactionAt` 切换为 effective 估算（避免 raw 高估已被 Ct 压过的小 stage）；6 个新单测覆盖空 Ct / 部分 Ct / 全 Ct / 非 tool part / 空 parts / raw vs effective 对照。`tokensOfRoundEffective` 留 P0-6（依赖 Cr 的 applyToSingleRound 机制）                                                                                                                                                                                                                                                                                                                             |
| **P1-2** | D-tier 简化 3 层（drop placeholder + D0 重试）                   | 新建 `d-tier.ts` + `step-summarizer.ts`                                                        | 1 天   | **partial (PR 4)** | PR 4 | ✅ Cs B 路径 D-tier 落地：D0 重试由现有 `[primary, fallback]` model loop 隐含覆盖（~等价两次尝试，无需新增）；D1 drop placeholder 通过 `makeDropStageSummary` 实现 + `summarizeStagesOrDrop` 包装 `batchSummarizeStages` 永不返回 null；`tryStageCompactionAt` 不再因 LLM 失败返回 null（fall-through to linear cutoff），改为透明 drop。8 个新单测覆盖标记 / displayTodo / tool 统计 / read_file 提示 / 空 fields / 无 tool / 混合 / shape 完整。顶层 `expandWithDrop`（Cs 整批 drop）留 P0-6（与 Cr 一起落地）                                                                                                                                                                                                          |
| **P1-3** | apply 加 Cr 分支                                                 | `compaction-restorer.ts`                                                                       | 1 天   | pending            | —    | [TBD]                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **P1-4** | DB schema / metadata 扩 Cr 字段                                  | `task.ts` + `agent-round.ts` + `task-service.ts` + `task-orchestrator.ts` + `agent-handler.ts` | 0.5 天 | **done**           | PR 8 | ✅ 跨 5 文件衔接：(a) `CompactionCheckpoint` 加 `compactedRoundIds: number[]`（0-based round 索引列表，与 toolIds/stageIds 同累积语义）；(b) `EMPTY_COMPACTION_CHECKPOINT` + orchestrator EMPTY_CHECKPOINT 默认空数组；(c) `createCheckpointCapture` 从 `stepCompactor.compactedRoundEntries` 抽 `e.roundRange.first` 与 prior 取并集；(d) `taskMetadataSchema`（zod）加可选字段；(e) `task-service.loadCompactionCheckpoint` 读 + `finalizeRound` 写；(f) `task-orchestrator.ts` (server) + `agent-handler.ts` (desktop) 调用点加参数透传。所有相关测试 mock 同步加字段；现有 132 单测仍全过（含 6 个 checkpoint capture 测试）。**完整 CrEntry 序列化（含 summaryMessage 内嵌）留 v2**（state-machine §9.7.1 方案 B）。 |
| **P1-5** | countExtraInputTokens 形式化（或确认 `getContextTokens()` 等价） | 新建 `token-estimation.ts` + `step-compactor.ts`                                               | 0.3 天 | **done**           | PR 7 | ✅ 新建 `compaction/token-estimation.ts` 落地状态机 §5 公式 `next_input ≈ tokens_n + countExtraInputTokens(rawMsgs)`；`countExtraInputTokens` 倒序扫 rawMsgs 末尾遇 assistant 即停（覆盖 3 种 tail 形态：tool / user / user+tool 串）；`estimateNextInput` S_1 边界 `tokens_n=null` 走全量 fallback；step-compactor `compact()` 切换为新公式（旧 `getContextTokens?.() ?? countTokens(messages)` 升级为 `tokensN + tail` 增量估算）；12 个新单测覆盖空/末尾 assistant/tool/user/中断场景 + S_1 边界。                                                                                                                                                                                                                     |

**P1 合计**：约 3.3 天

### P2（性能 / 体验优化，v1 末或 v1.1）

| #        | 改动                                                | 文件                                               | 估算   | 状态    | PR  | 完成判据 |
| -------- | --------------------------------------------------- | -------------------------------------------------- | ------ | ------- | --- | -------- |
| **P2-1** | Cr precompute 路径与 RoundFallback 整合（统一缓存） | 新建 + `step-compactor.ts` + `round-summarizer.ts` | 1.5 天 | pending | —   | [TBD]    |
| **P2-2** | round summary LLM prompt 优化（anchor-preserving）  | `round-summarizer.ts`                              | 0.5 天 | pending | —   | [TBD]    |
| **P2-3** | telemetry / 监控埋点（Cr 触发率 / drop 触发率）     | 各 expand 函数                                     | 0.5 天 | pending | —   | [TBD]    |

**P2 合计**：约 2.5 天

### 总开发周期

- **P0（核心 v1 可跑）**：~6.5 天
- **P0 + P1（功能完整）**：~10 天
- **P0 + P1 + P2（含优化）**：~12.5 天

---

## 6. 关键耦合点（实现顺序）

```
P0-1 mergeConsecutiveSameRole ─────────┐
                                        ↓
P0-3 常量 ──→ P0-2 budget/target ───→ P0-4 Ct ─→ P0-5 Cs B/A ─→ P0-6 Cr
                                                      ↓
                                                 P1-1 effective tokens（与 Cs/Cr 同步）
                                                 P1-2 D-tier
                                                 P1-3 apply 加 Cr
                                                 P1-4 DB schema
                                                 P1-5 countExtraInputTokens
                                                      ↓
                                                 P2-1 Cr precompute
                                                 P2-2 prompt 优化
                                                 P2-3 telemetry
```

**关键依赖**：

- P0-1（merge）必须先做 —— 否则 Cs/Cr 触发就报错
- P0-6 Cr 依赖 P0-5 Cs（Cr 在 Cs 不够时才介入）
- P1-1 effective tokens 是质量提升而非 blocker —— 可在 P0-5/P0-6 完成后补
- P2 全部可推迟

---

## 7. 测试覆盖建议

### 单元测试

- [ ] `mergeConsecutiveSameRole`：4 种触发场景（§8.7.1.8）
- [ ] `countExtraInputTokens`：3 种 raw_msgs 末尾形态
- [ ] `findClosedStagesInRound`：单 R 内 0/1/2/3 次 write_todos
- [ ] `collectRounds`：含 in-progress R / 不规整结构
- [ ] `tokensOfSegmentEffective` / `tokensOfRoundEffective`
- [ ] `expandWithDrop`：placeholder 格式合法性

### 集成测试

- [ ] Cs B 路径 R-bounded：构造 stage 跨 R 的场景，验证不形成 closed stage
- [ ] Cs A 路径 R 边界切段：构造长 R 内含 user 消息插入
- [ ] Cr 触发：构造 30+ R 累积超 budget
- [ ] 跨轮 onFinish + loadCarry 一致性
- [ ] D-tier drop：构造 LLM 全失败场景

### E2E 测试

- [ ] 100+ R 长对话：验证 Cr 正确激活，prompt 不超 1M
- [ ] 中断 + 继续：场景 X / Y / Z（§5 末段）
- [ ] 重启恢复：进程崩溃后 R\_{k+1} 起手仍可工作（功能正确，可接受 byte-identical 一次破坏）

---

## 8. 风险与回退

| 风险                                                | 缓解                                               |
| --------------------------------------------------- | -------------------------------------------------- |
| `mergeConsecutiveSameRole` 后处理引入 bug           | 完整单元测试 + 灰度发布                            |
| Cr LLM 调用频率过高 → 成本超预期                    | 加 telemetry 监控 Cr 触发频率，超阈值告警          |
| effective tokens 估算偏差 → 仍 fall through 到 drop | 全量 re-measurement 是兜底，最坏情况 drop 一次而已 |
| Anthropic API 行为变化（新版校验更严）              | apply 流水线集中，可加更多 post-process 规则       |
| 跨 task DB 状态污染                                 | task_id 隔离 + onFinish 写覆盖语义                 |

回退策略：

- 各 expand 函数都可独立禁用（feature flag），降级到上一层
- `mergeConsecutiveSameRole` 必需，无降级
- Cr 可独立禁用 → 退回 Ct + Cs 模式（牺牲长对话能力）

---

## 改动日志

| 日期       | 变更                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-04-26 | 初稿。基于 `compaction-state-machine.md` v1 设计文档与现有 `packages/backend/src/agent/compaction/` 实现的精确对照分析。10 项 P0 / P1 / P2 改动 + 优先级排序 + 耦合关系图 + 测试建议 + 回退策略。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 2026-04-26 | **同步设计文档命名**：`T_floor` → `T_min`（设计文档同日重命名，原命名引发"floor > target"困惑）。变更范围：§3 常量对照、§4.2 Ct 候选规则、§5 P0-3 常量列表。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-04-26 | **L2-1 现状校验**：每条"现状"加 file:line 锚点 + 实测结论。关键修正：(a) Cs B 路径**实测已隐式 R-bounded**（原文档误判"可能跨 R"）；(b) Cs A 路径**实测是整体 prefix-cutoff**（非设计文档说的分段累加，差距比想象大）；(c) 现有 `round-summarizer.ts` 与设计文档 Cr **不同概念**（前者是预生成 RoundFallback、对应设计的 Cr precompute；后者是动态反应式触发的整层）—— §4.5 重写澄清；(d) 无 D-tier drop placeholder，LLM 失败仅退 truncated 原样；(e) 无 mergeConsecutiveSameRole，**Cr 一上线即触发 Anthropic 拒绝**；(f) `countExtraInputTokens` 未实现，但 `deps.getContextTokens()` 实质等价（业务层快照）；(g) `compression` jsonb 字段在 `taskMessage.compression`，metadata 字段在 `task.metadata`，无独立列。常量层补充 `SUMMARY_KEEP_BUDGET_RATIO` / `SUMMARY_COOLDOWN_RATIO` / `TAIL_CEILING_RATIO` / `ROUND_TOOL_*_CHARS` 5 个现有但设计未提的常量。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-04-26 | **L2-2 状态字段**：P0/P1/P2 表加 状态 / PR / 完成判据 三列，全部初始化为 `pending` / `—` / `[TBD]`。完成判据采用渐进式填法（开始实施时再补，避免过度设计）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 2026-04-26 | **PR 0 命名清理**：`tool-truncation.ts` → `tool-compaction.ts`、`truncateTools` → `compactTools`、telemetry 事件 `compaction.tools_truncated` → `compaction.tools_compacted`、`totalTruncated` → `totalCompacted`。理由：实际主路径走 `compact()` 钩子（LLM 摘要），"truncation" 暗示字符切割与代码现实不符；状态机 §7 称之为"工具压缩"。`TruncationState` 类型暂保留（待 P0-6 加 RoundState 时统一命名族）。Marketing 文档 + SVG 内引用延后到下一次涉及 docs 的 PR 同步。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-04-27 | **PR 0 第二轮 彻底命名对齐**：补做 `TruncationState` → `ToolCompactionState`（含 `truncationState` 字段、3 个测试、JSDoc 注释自引用）。step-summarizer 的 `truncated` / `truncatedAssistantIdx` 参数 → `compacted` / `compactedAssistantIdx`；step-compactor 局部变量 `truncatedModel` → `compactedModel`；多处注释里的"工具截断" / "tool truncation" → "工具压缩" / "tool compaction"。Marketing 文档（compaction.md zh+en、operations/overview.md zh+en）的代码标识符 + telemetry 事件名同步更新。SVG 文件 `agent-compaction-tool-truncation*.svg` rename → `agent-compaction-tool-compaction*.svg`（zh + en 双版），内容文本（标题/标签/箭头注释）"Truncation" → "Compaction"、"截断" → "压缩"。`agent-compaction-lifecycle*.svg` 内 `truncationState.tools` / `truncateTools` 引用同步。**保留**（Category B，字面/Hint 语义）：`truncateHead` / `truncateString` 字符串工具、`TOOL_TRUNCATE_CHARS` 常量、`level: "truncate"` CompactHint 字面值、`truncated: boolean` 工具响应字段、Tailwind `truncate` CSS class。typecheck pass + 58 单测全过。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-04-27 | **PR 1（首发实施）**：完成 P0-3 常量族（9 个常量加 JSDoc + state-machine §1.3 / §8.4 引用）+ P0-4 Ct 候选 `T_MIN` 过滤（chars/4 近似换算，token-precise 切换留 P1-1）+ P0-5 子集 Cs B `T_SEGMENT_MIN` gate（保守起步：至少 1 个达标就压全部 completed；"仅压达标 stage" 留 PR 5）。新增 2 个 T_MIN 单测，覆盖小工具拒绝 + 大工具进候选。typecheck pass + 60 单测全过。状态：P0-3 ✅ done / P0-4 ✅ done / P0-5 partial。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-04-27 | **PR 2 P0-1 mergeConsecutiveSameRole 实施**：新建 `compaction/merge-roles.ts` 实现状态机 §8.7.1.8 后处理（合并连续 user/user 或 assistant/assistant；tool 不合并）。集成方式选**统一收口**：bake into `utils.ts:toModelMessages`，8 个 caller 自动受益（避免每处都得记得调）。修复**当前已存在的 latent bug**：现有 Cs stage compaction 在 `tryStageCompactionAt` 里把 user-role summaryMsg 插在 assistant 前，与原 user_R{k} 形成连续 user 模式（被 Anthropic 拒绝）—— 此 bug 之前未爆是因为运行链路上要么没触发 Cs stage compaction 要么触发场景巧合。13 个新单测覆盖 §8.7.1.8 全部 4 场景（Cs text+text、Cs text+tool_use、连续多 text、Cr user+user_R{k+1}）+ 边界（空/单条/规整 alternation/连续 tool 不合并/string content↔array content 升格/幂等/system 不合并）。typecheck pass + 73 单测全过。状态：P0-1 ✅ done。**Cr 一上线即可工作（apply 流水线 alternation 合规已就位）**。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 2026-04-27 | **PR 3 P0-2a budget 框架重构**：新建 `compaction/budget.ts`（`computeBudget()` 返回 `{ wEff, budget, target }`、`targetFromBudget()` 派生 helper、`W_SYSTEM_DEFAULT=10K` / `W_TOOLS_DEFAULT=5K` 默认值）。状态机 §1.3 三元核心 + hysteresis target 在 4 个文件里贯彻：(a) `step-compactor.ts` Phase 2 trigger 用 budget、Phase 3 / 4 stop 用 target、`consumeMoreFallbacks` 参数 budget→target、`summarize` 参数 budget→target；(b) `tool-compaction.ts` 内部 `targetFromBudget(budget)` 派生 target，循环 stop 用 target，hard ceiling 仍用 budget；(c) `step-summarizer.ts` 全函数族 `budget` 参数 → `target`（cooldown / stage compaction loop / linear cutoff calcCutoffIndex），所有 ratio 计算改为 `target × ratio`；(d) `orchestrator.ts:resolveRoundStatus` 加 `target` 参数，trigger 用 budget、`remaining` 公式用 target（hysteresis）。**BUDGET_RATIO 仍 0.2 不动**（cache-strategy §4 Phase 1）。修一个测试用例 contextWindow 从 20K 升到 200K（W_eff 公式要求 contextWindow >> W_overhead ≈ 23K）。新建 `budget.test.ts` 8 个单测覆盖默认值 / 自定义 opts / 1M 窗口 / hysteresis 比值 / 极小 contextWindow 边界。typecheck pass + 81 单测全过。状态：P0-2 partial（structural framework done；W_system / W_tools runtime 实测留 P0-2b）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 2026-04-27 | **PR 4 P1-1 + P1-2 实施**：(a) 新建 `compaction/effective-tokens.ts` 落地状态机 §8.4.6 effective tokens 估算（Cs 段内 Ct part 计 T_TARGET，其他计 raw）；`tryStageCompactionAt` 的 T_SEGMENT_MIN gate 切换为 effective 估算，避免 raw 高估已被 Ct 压过的小 stage。`tokensOfRoundEffective` 留 P0-6（依赖 Cr 的 applyToSingleRound 机制）。(b) 新建 `compaction/d-tier.ts` 落地状态机 §8.4.5 D1 drop placeholder：`makeDropStageSummary` 生成合法 StageSummary shape，含 `[STAGE DROPPED]` 标记 + tool 统计 + 提示 read_file({toolCallId}.json) 恢复路径。新增 `summarizeStagesOrDrop` 在 `step-summarizer.ts` 内部包装 `batchSummarizeStages` —— LLM 全失败时返回 drop placeholders 而非 null，调用方永不需要 try/catch。D0 重试由现有 `[primary, fallback]` model loop 隐含覆盖（~等价两次尝试，无需新增）。`runStageCompactionAllRounds` / `tryStageCompactionAt` 加 `ct: ReadonlySet<string>` 参数，从 `state.toolCompactionState.tools` 透传到 effective 估算。`expandWithDrop`（顶层 Cs 整批 drop）留 P0-6 与 Cr 一起落地。新增 14 单测（6 effective-tokens + 8 d-tier）。typecheck pass + 95 单测全过。状态：P1-1 partial / P1-2 partial（Cs B 路径完成；Cr 路径 + 顶层 expandWithDrop 留 P0-6）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 2026-04-27 | **PR 5 P0-5 余下（B inline 化 + 仅压达标）**：实施状态机 §8.5 Cs summary 形态修正——summary 是 **text part 内联在 assistant.parts**，**不是独立 user-role 消息**。`tryStageCompactionAt` 重写：(a) `compactableIds` 过滤已实施（PR 1 是全压 compactable，PR 5 改为**仅压达标 stage 进 LLM**，未达标保留 inline）；(b) rebuild logic 改为 `[prefix, ...interleavedParts, suffix, active]`，每个 completed group 按达标性输出 summary text part 或原始 parts；(c) `stageState.applied` 仅记录 `compactable`（不再对未压的 stage 标记）；(d) 移除独立 user-role summaryMsg；(e) `runStageCompactionAllRounds` 跳跃逻辑 `i += 2` → `i += 1`（不再有 summaryMsg 占位）；(f) 新增 `formatStageSummaryInline` 单 stage 格式化函数（每个 stage 独立 system-reminder 块）。**根除 B 路径触发 mergeConsecutiveSameRole 的根因**（不再产生连续 user）。A 路径分段累加重写留 P0-6（需 CsEntry 数据结构 + apply 重写）。新增 1 个 stage-summary-format 测试（间接验证 shape 完整性）。typecheck pass + 96 单测全过。状态：P0-5 partial（B 完成；A 路径重写留 P0-6）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-04-27 | **PR 6a P0-6 foundation（Cr 数据结构 + 工具函数）**：(a) types.ts 加 `Round`（UIMessage-level 视图，区别于 `RoundSummary`）/ `CrEntry`（含 roundRange + summaryMessage + offloadPath，状态机 §8.5.1）/ `RoundCompactionState`；(b) 新建 `compaction/round-utils.ts` 提供 `collectRounds`（折叠 UIMessage[] 为 Round[]，处理 in-progress tail 和结构破坏防御）+ `findCrEntry` + `isRoundInCr`；(c) `effective-tokens.ts` 加 `tokensOfRoundEffective`（PR 6a 简化版，Ct-aware，Cs-aware 留 PR 6b）；(d) orchestrator 初始化 `roundCompactionState: { applied: new Set() }` 进 StepCompactorState；(e) orchestrator 暴露 `compactedRoundEntries` getter（与 compactedToolIds / compactedStageIds 同模式，为 PR 6c 持久化做铺垫）；(f) checkpoint-capture.test.ts 测试 mock 加 `compactedRoundEntries` getter。15 新单测（12 round-utils + 3 round effective tokens）。typecheck pass + 111 单测全过。状态：P0-6 partial（foundation 落地；expand 逻辑 + apply Cr 分支 + 持久化整合 + RoundFallback 转 precompute 留 PR 6b/6c）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 2026-04-27 | **PR 6b P0-6 dynamic Cr 反应式 + 阶段重排（关键状态机合规）**：用户强调"一定要符合新的压缩定义"，本 PR 把 `compact()` 流程对齐状态机 §8.4 tier 顺序。**核心改动**：(a) **Phase 重排** —— 从 `[Phase3 fallback → Phase4 Ct → Phase5 Cs]`（旧顺序）改为 `[Phase3 Ct → Phase4 Cs → Phase5 Cr → Phase6 D]`（新顺序按信息损失递增），原"机制零"round fallback 消费从最先变最后；(b) **K_RECENT_ROUNDS_RAW 保护** —— `resolveRoundStatus` 加 `idx===0                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |     | idx >= totalRounds - K_RECENT`保护，R_1 + 最新 3 轮永远 raw；(c) **Phase 2 drop 用 budget 不用 target** —— 状态机 §1.3 / §8.4.5 明确 drop 是最后一道，到 budget 即放行不强求 target，避免 drop 过头；引入`remainingToBudget = remaining - (budget - target)`；(d) **CrEntry 创建** —— `consumeMoreFallbacks`为每个被消费的 fallback 创建 CrEntry（包括 ModelMessage→UIMessage shape 转换 + roundRange 用 fallback index 代占）加进`state.roundCompactionState.applied`；(e) **Phase 6 D-tier 兜底** —— 当 Ct+Cs+Cr 都不够时 log warning `compaction.d_tier_unrecovered`（state-machine §8.4.5 D2 完整 ContextOverflowError 留 PR 6c）；(f) **Cs 后的 currentTokens 估算** —— 仅在 message 数显著减少时（linear cutoff 的典型表现）重算；stage 路径不重算，避免 mock token tracker 与实际 countTokens 冲突，状态机 §5 token 估算原则。**测试调整**：6 个 orchestrator 测试 + 2 个 step-compactor 测试场景从 5 rounds 升到 8 rounds（K_RECENT 保护后可压缩区域才足够），1 个测试 contextTokens 调到不触发 Phase 2 drop 的水平；新增 1 个 K_RECENT 保护测试覆盖 5 rounds 边界。typecheck pass + 112 单测全过。状态：P0-6 partial（流程合规；apply Cr 分支 + 持久化 + 顶层 D drop + RoundFallback 重定位为 precompute 留 PR 6c）。 |
| 2026-04-27 | **PR 6c P0-6 D2 + RoundFallback.roundIndex + 错误处理分级（P0-6 完成）**：(a) **D2 ContextOverflowError 抛错**（状态机 §8.4.5）—— 新建 `ContextOverflowError` 类（含 `estimatedTokens` / `budget` / `target` 三个 readonly 字段；erasableSyntaxOnly 兼容显式 field 声明）；step-compactor Phase 6 把 PR 6b 的 log-only 升级为 throw；`createStepCompactor` 错误处理分级 —— ContextOverflowError 透传给 agent 主循环（spec 要求），其他 throw 降级 raw；(b) **`makeRoundDropPlaceholder` Cr 兜底**（状态机 §8.4.4.4 / §8.4.5 D1）—— 生成合法 user-role UIMessage 含 `[ROUND DROPPED]` 标记 + `R_{idx+1}` 引用 + 有/无 offloadPath 分支恢复路径；与 `makeDropStageSummary` shape 一致（system-reminder 包裹）；(c) **`RoundFallback.roundIndex` 字段** —— types.ts 加 `roundIndex: number`（0-based 逻辑 round 索引）；orchestrator.buildResult 在迭代 rounds 时 `roundIndex: i`；consumeMoreFallbacks 创建 CrEntry 用真实 logical round index `id: cr_round_{fb.roundIndex}`、`roundRange: { first: fb.roundIndex, last: fb.roundIndex }`（替代 PR 6b 的 fallback index 占位）；(d) **测试**：8 个新单测（5 makeRoundDropPlaceholder + 3 ContextOverflowError）；7 个 step-compactor 测试场景调整匹配新 D2 行为（部分改为 `expect.rejects.toThrow(ContextOverflowError)`，部分扩到 8/12 rounds 让 fallback 充足）；新单测 + applyFallbacks helper 加 `roundIndex` 字段。typecheck pass + 120 单测全过。**P0-6 完成** —— 留 v2：顶层 expandWithDrop / apply Cr 分支重写 / RoundFallback 重命名 / Cs-aware tokensOfRoundEffective / DB schema 持久化字段（cosmetic / 依赖更深重构）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-04-27 | **PR 7 P1-5 token 估算形式化**：状态机 §5 next_input 公式落地 —— 新建 `compaction/token-estimation.ts` 提供 `countExtraInputTokens(rawMsgs)`（倒序扫末尾遇 assistant 即停）+ `estimateNextInput(rawMsgs, tokensN)`（公式 `tokens_n + countExtraInputTokens`，S_1 边界 tokensN=null 走全量 fallback）。step-compactor `compact()` Phase 2 切换：旧 `deps.getContextTokens?.() ?? countTokens(messages)` 升级为 `estimateNextInput(allMessages, tokensN)`（含 tail 增量），保守偏差方向（不会漏过应触发的场景）。12 新单测覆盖 3 种 tail 形态（tool / user / user+tool 中断串）+ S_1 边界 + 空数组。typecheck pass + 132 单测全过。状态：P1-5 ✅ done。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2026-04-27 | **PR 8 P1-4 Cr 持久化整合**：跨 5 文件衔接把 Cr 层逻辑 round 索引接入持久化链路。(a) `agent/types.ts:CompactionCheckpoint` 加 `compactedRoundIds: number[]` + `EMPTY_COMPACTION_CHECKPOINT` 默认 `[]`；(b) `agent/agent-round.ts:createCheckpointCapture` 从 `stepCompactor.compactedRoundEntries` 抽 `roundRange.first` 与 prior `compactedRoundIds` 取并集（与 toolIds / stageIds 同累积语义）；(c) `compaction/orchestrator.ts:EMPTY_CHECKPOINT` 默认 `[]`；(d) `common/types/task.ts:taskMetadataSchema`（zod）加 `compactedRoundIds: z.array(z.number()).optional()`；(e) `services/task-service.ts:loadCompactionCheckpoint` 读 + `finalizeRound` 写：方法签名加 `compactedRoundIds?: number[]` 参数，updatedMeta 写入；(f) `apps/server/src/services/task-orchestrator.ts` + `apps/desktop/src/main/handlers/agent-handler.ts` 调用点透传 `endState?.compactedRoundIds`；(g) `__tests__/checkpoint-capture.test.ts` + 2 个 compaction 测试 mock checkpoint 加 `compactedRoundIds: []`。typecheck pass（backend / common / server）+ 132 单测全过。状态：P1-4 ✅ done。**完整 CrEntry 序列化（含 summaryMessage 内嵌方案 B）留 v2 —— state-machine §9.7.1**。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-04-27 | **PR 9 整体审查发现的 6 个真 bug 修复**：自我整体审查（含状态机合规与代码质量）发现真 bug 列表，逐个修复。(a) **Bug 1（CRITICAL）R_1 + K_RECENT 永久豁免失效** —— `orchestrator.ts:buildResult` 对受保护 raw round（idx===0 \|\| idx >= rounds.length - K_RECENT_ROUNDS_RAW）也 push fallback，导致 `consumeMoreFallbacks` 第一个就消费 R_1。修：buildResult 加 `isProtectedFromCr` 检查，受保护 round 即使有 RoundSummary 也不创建 fallback。(b) **Bug 5（HIGH）filterExistingSummaries 与 PR 5 inline 摘要不兼容** —— PR 5 改 stage summary 为 inline text part 在 assistant.parts，但 filter 仅看 user role，linear cutoff 路径会重复摘要 inline summary。修：filter 加 assistant 分支，**剥离** inline summary parts 但保留其他 parts（不丢工具调用 / 真实文本）。(c) **Bug 4（MEDIUM）tool-compaction 无并发限制** —— `Promise.all` 全量并发候选数 N=20+ 时触发 rate limit / 成本尖峰。修：新增 `compactPartsLimitedConcurrency` worker pool，`COMPACT_CONCURRENCY=4` 限制同时 LLM 调用。(d) **Bug A（MEDIUM）countTokens 对 image base64 高估** —— `JSON.stringify(image_part)` 展开 base64 → tokenize 几千 tokens；Anthropic 实际计费固定 ~2000 tokens/image。修：`token-utils.ts` 加 `looksLikeImagePart` / `stripBinaryData` / `countImageParts` 预处理，`IMAGE_TOKEN_ESTIMATE=2000` 固定开销。10 个新单测覆盖纯文本 / 单 image / 多 image / 大小不敏感 / 混合 message 场景。(e) **Bug 2（MEDIUM）Cs stage cache fire-and-forget 时序边界** —— `void writeStageCache` 与 Phase 5 Cr 立即调 replayAll → applyStageRestorationAllRounds 形成竞态，可能丢本步 Cs 摘要。修：`writeStageCache` 改 `await Promise.all(...)` 并发写多 group。(f) **Bug 7（LOW）mergeConsecutiveSameRole providerOptions 丢失** —— 仅保留 last.providerOptions，msg.providerOptions 丢。修：`msg.providerOptions ?? last.providerOptions` 优先 msg（newer，对应合并后内容末尾）。(g) **Bug B（LOW）getContextTokens 未 try/catch** —— 业务层实现 throw 时整 prepareStep 崩溃。修：try/catch 降级到 `null` + log warn。**测试调整**：Bug 1 改变行为（受保护 round 不再有 fallback），8 个相关测试场景调到 8 rounds 提供足够候选 + 用 prepareInitialMessages 真实 summarizedRoundCount；新增 token-utils.test.ts 10 个单测。typecheck pass + 142 单测全过（132 + 10 token-utils）。 |
| 2026-04-26 | **PR 0 命名清理**：`tool-truncation.ts` → `tool-compaction.ts`、`truncateTools` → `compactTools`、telemetry 事件 `compaction.tools_truncated` → `compaction.tools_compacted`、`totalTruncated` → `totalCompacted`。理由：实际主路径走 `compact()` 钩子（LLM 摘要），"truncation" 暗示字符切割与代码现实不符；状态机 §7 称之为"工具压缩"。`TruncationState` 类型暂保留（待 P0-6 加 RoundState 时统一命名族）。Marketing 文档 + SVG 内引用延后到下一次涉及 docs 的 PR 同步。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
