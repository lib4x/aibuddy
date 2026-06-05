# Compaction V3 设计:Rolling Summary + S\_{n-5} Tool Protection

> ⚠️ **SUPERSEDED**(已废弃,仅作历史 / 演化路径参考)
>
> V3 围绕 "rolling narrative
> summary" 设计,但评估时发现核心 framing 有问题: 它优化的是**信息保留**,不是**下游决策质量**。这两者不等价 —— 信息丰富的 rolling 可能仍让 agent 重蹈失败 / 重复探索 / 误用陈旧事实。
>
> **替代方案**:[`compaction-v4-decision-log.md`](./compaction-v4-decision-log.md) —— 用 typed append-only decision log
> entries 替代 rolling narrative,把 `approach_failure` / `resource_touched` 等决策关键信息提升为 first-class entry
> type, 配 `view_turn` escape hatch + M0 benchmark suite 验收门槛。
>
> V3 中仍有效的部分(已迁移到 V4):
>
> - 三层 LLM fallback chain(primary → fallback → heuristic)
> - Sanitize 预处理(防 JSON.stringify 抛错)
> - S\_{n-5} step-level tool 保护 + Phase 5a/5b drop
> - HITL pause 跟 inFlightTurn 的正交分离
>
> 以下原 V3 内容保留供对比阅读。

---

> 状态:**Design Draft**(待 review,未实施) 范围:替代当前 V2 per-turn TurnReplacement 体系,引入 rolling
> summary + 双层简单保护目标 release:M1-M5,~5 days

---

## 1. 动机

### 1.1 V2 复杂度盘点

当前压缩系统(V2)有 **8 个抽象层**:

- `TurnReplacement` / `protectedStart` / `setupDecisions`
- `prevTurn` / `compact_boundary` / `newBoundary`
- `Phase 4 主释放` / `Phase 4.5 K_RECENT 降级`

**~2,200 LOC**,主因是 turn-level 颗粒压缩 —— 每 turn 独立 Compaction、需要 selective swap、需要 K_RECENT 切片逻辑。

### 1.2 V3 简化目标

- **代码体量减少 50%+**(~1,000 LOC)
- 抽象层 8 → 4
- prefix 中累积 summary 体积 **-80%**(长会话 50K → 8K)
- **跟 Claude Code 压缩哲学对齐**:单一摘要 + 最近 N 个工具保护

### 1.3 核心设计转变

| 维度            | V2 现状                                   | V3 目标                                        |
| --------------- | ----------------------------------------- | ---------------------------------------------- |
| Turn-level 摘要 | 每 turn 一条独立 Compaction               | **单一 rolling summary**,跨 turn 增量 fold     |
| Turn-level 保护 | K_RECENT(可击穿)                          | **R\_{n-1} 结构性 raw**(不可击穿)              |
| Tool-level 保护 | TOOL_PROTECT_RATIO(体积比例)              | **S\_{n-5} 数量保护**(配置化,可击穿)           |
| prefix 构建     | `TurnReplacement[]` 切片 + selective swap | `[rolling, R_{n-1} raw, R_n in-progress]` 直拼 |

---

## 2. 架构总览

### 2.1 Prefix 结构(turn N+1 起手)

```
┌──────────────────────────────────────────────────────────────┐
│                     agentLoopInput                            │
├──────────────────────────────────────────────────────────────┤
│  [System prompt]                                              │
│  [Rolling summary]   ← fold 了 turns 1..(N-1) 的所有内容      │
│  [R_N raw]           ← turn-level 保护(最近完成的 turn)      │
│  [R_{N+1} user msg + in-progress assistant]                   │
└──────────────────────────────────────────────────────────────┘

R_{N+1} 内的 step-level 压缩(working set 管理):
  ┌────────────────────────────────────────────────────────────┐
  │  Tool precompact     onToolCallFinish 写 pending             │
  │  Phase 1.5 promote   预算紧时 pending → applied(sticky)     │
  │  Phase 3 lazy compact 预算更紧时调 compact LLM 补压           │
  │  Phase 5a drop       drop 非保护工具的最远的                  │
  │  Phase 5b breach     击穿 S_{n-5}(last resort,带 WARN log)  │
  │  Phase 6 throw       ContextLengthError                       │
  │                                                                │
  │  S_{n-5} 保护:最近 5 个 tool calls 默认排除 drop / compact   │
  └────────────────────────────────────────────────────────────┘
```

### 2.2 两层保护语义清晰分离

| 层级                          | 对象                          | 实现机制                                                     | 可击穿                          |
| ----------------------------- | ----------------------------- | ------------------------------------------------------------ | ------------------------------- |
| **Turn level: R\_{n-1} 保护** | 最近**完成**的 turn           | 结构性:rolling 只 fold 到 R*{n-2},R*{n-1} 始终 raw 在 prefix | ❌ 不可(rolling 不动 R\_{n-1})  |
| **Step level: S\_{n-5} 保护** | 当前 turn 内最近 5 tool calls | Phase 3/5 候选集合排除最近 N 个                              | ✓ 可(Phase 5b 击穿 last resort) |

---

## 3. 核心概念

### 3.1 Anchor

**Anchor = rolling summary 覆盖范围的"终点" assistant id**。

一个 rolling row 的语义:"本摘要覆盖 messages 流从最早到 anchor(含)为止的所有 turn"。

Anchor 同时承担三个角色:

1. **时序坐标**:rolling 跟 messages 流的对齐点。读端用 `messages.findIndex(m => m.id === anchor) + 1` 切出 rawTail。
2. **Idempotency key**:`UNIQUE (task_id, anchor)` 防止 worker race / 重试重压。
3. **Lag 检测基准**:expected anchor(从当前 messages 推)vs actual anchor(rolling 实际 anchor)对比,差值即为 lag turn 数。

字段名:`last_folded_assistant_id`(直接描述动作 + 状态)。

### 3.2 Rolling Fold

**Fold = 把一个 turn 增量合并进 rolling**。

- 输入:`prev_rolling`(可能为 null,首次)+ `turnToFold`(原始消息 user + assistant)
- 处理:LLM 重写 narrative,保持累积语义
- 输出:新 rolling,anchor = `turnToFold.assistant.id`

**关键时序**:在 turn N 结束时(onFinish),fold 的是 **R\_{N-1}**(不是 R*N 本身)。R_N 留作下一 turn 的"R*{n-1} 保护 raw"。

### 3.3 Two-Tier Protection

跨 turn 边界的保护 + 当前 turn 内的保护,各管一面:

```
跨 turn 时间轴:
  [...rolling 已覆盖...] | R_{n-1} raw(turn 级保护) | R_n in-progress
                          ↑ 结构性,不可击穿            ↑ 工具级保护(可击穿)
                                                       内含 S_{n-5}
```

---

## 4. 数据模型

### 4.1 `task_rolling_summary` 表

**Append-only**,每次 fold 写新行,旧行保留作审计 / 调试 / replay 历史。

```sql
CREATE TABLE task_rolling_summary (
  id                          BIGSERIAL PRIMARY KEY,
  task_id                     TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  last_folded_assistant_id    TEXT NOT NULL,

  -- 状态机
  status                      TEXT NOT NULL
                              CHECK (status IN ('pending','processing','ready','failed')),

  -- ready / failed 时填充
  text                        TEXT,
  original_tokens             INTEGER,
  summary_tokens              INTEGER,
  fallback_tier               TEXT
                              CHECK (fallback_tier IN ('primary','fallback','heuristic')),

  -- 时序链
  enqueued_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  processing_started_at       TIMESTAMPTZ,
  completed_at                TIMESTAMPTZ,
  attempt_count               INTEGER NOT NULL DEFAULT 0,
  error                       TEXT,

  -- Idempotency
  UNIQUE (task_id, last_folded_assistant_id)
);

-- 热路径:buildLoopInput 读 latest ready
CREATE INDEX idx_rolling_ready_latest
  ON task_rolling_summary(task_id, completed_at DESC)
  WHERE status = 'ready';

-- Ops dashboard:监控 stuck processing / failed
CREATE INDEX idx_rolling_audit_status
  ON task_rolling_summary(status, processing_started_at)
  WHERE status IN ('processing','failed');
```

### 4.2 TS 类型

```typescript
export interface RollingSummary {
  id: number; // BIGSERIAL primary key
  taskId: string;
  lastFoldedAssistantId: string; // = anchor
  status: "pending" | "processing" | "ready" | "failed";
  text: string | null; // null if not ready yet
  originalTokens: number | null;
  summaryTokens: number | null;
  fallbackTier: "primary" | "fallback" | "heuristic" | null;
  enqueuedAt: Date;
  processingStartedAt: Date | null;
  completedAt: Date | null;
  attemptCount: number;
  error: string | null;
}
```

### 4.3 状态机

```
                                    ┌──────────┐
turn 结束 onFinish 入队 ─────────► pending  │
                                    └────┬─────┘
                                         │ worker pick
                                         ▼
                                    ┌──────────┐
                                    │processing│  ◄── (attempt_count++)
                                    └────┬─────┘
                                         │
                              ┌──────────┼──────────┐
                              │          │          │
                              ▼          ▼          ▼
                          ┌──────┐  ┌───────┐  ┌──────────────┐
                          │ ready│  │failed │  │ ready        │
                          │primary│ │all 3  │  │ (heuristic)  │
                          │ /    │  │tiers  │  └──────────────┘
                          │fallback│ │exhausted     │
                          └──────┘  └───────┘      │
                              ▲                    │
                              └────────────────────┘
                                 下次 fold 重压清理 heuristic
```

**关键**:Tier 3 heuristic 也算 `ready`(永不返回 null 原则)。`fallback_tier='heuristic'` 标记让下次 fold 触发"先重压 prev
rolling 再 fold 新 turn"。

### 4.4 删除的字段 / 类型

| 删除项                                                            | 替代                                    |
| ----------------------------------------------------------------- | --------------------------------------- |
| `task_message.compaction` 列                                      | `task_rolling_summary` 表               |
| `task.metadata.prevTurn`                                          | 不需要(R\_{n-1} 在 messages 里就是 raw) |
| `task.metadata.compactBoundary` + `compact_boundary` meta message | 不需要(rolling 自带 anchor)             |
| `Compaction` 类型(common/types/message.ts)                        | 删                                      |
| `TurnReplacement` 类型                                            | 删                                      |
| `CompactionCheckpoint.newBoundary`                                | 删                                      |
| `task.metadata.inFlightTurn.activatedExtraTurns`                  | 删(turn-level replacement 不存在)       |

**保留**:

- `task.metadata.inFlightTurn.toolCompactions`(HITL pause 续命 tool 状态)
- `task.metadata.prevStepTotalTokens`(step token 锚点)

---

## 5. Turn-Level Compaction(Rolling Fold)

### 5.1 触发时机与延后语义

```
事件时序:
  T₀  R_{N-1} 结束    → onFinish 入队 fold(anchor = R_{N-2}.id)
  T₁  Worker pick     → 状态 pending → processing
  T₂  LLM 完成         → 写 ready,anchor = R_{N-2}.id,coverage = R_1..R_{N-2}
  T₃  R_N 起手         → buildLoopInput 读 latest ready
                          = rolling covering R_1..R_{N-2}
                          + R_{N-1} raw(R_{n-1} 保护)
                          + R_N in-progress
```

**通则**:turn N 结束时 fold 的是 **R\_{N-1}**(不是 R*N 本身)。R_N 留作 turn N+1 的 R*{n-1} 保护 raw。

**延后一 turn 的根本原因**:让 R\_{n-1} 永远是 raw,跟 rolling 不重叠。

### 5.2 `foldTurnIntoRolling` 函数(三层 fallback chain)

```typescript
async function foldTurnIntoRolling(
  prevRolling: RollingSummary | null,
  turnToFold: Turn,
  deps: CompactionDeps,
): Promise<FoldResult> {
  const safeTurn = sanitizeForLLM(turnToFold); // 见 5.4

  // Tier 1: primary LLM(便宜模型)
  const t1 = await tryFoldLLM(deps.compactionModelId, prevRolling, safeTurn);
  if (t1) return { ...t1, fallbackTier: "primary" };

  // Tier 2: fallback model
  const t2 = await tryFoldLLM(deps.compactionFallbackModelId, prevRolling, safeTurn);
  if (t2) return { ...t2, fallbackTier: "fallback" };

  // Tier 3: heuristic(永不抛错)
  return { ...foldHeuristic(prevRolling, safeTurn), fallbackTier: "heuristic" };
}
```

**性质**:**永不返回 null,永不抛错**。代码 bug → 修代码;LLM 故障 → tier degradation。

### 5.3 Heuristic 兜底

```typescript
function foldHeuristic(prevRolling: RollingSummary | null, turn: Turn): FoldResult {
  const prevText = prevRolling?.text ?? "";
  const turnExtract = [
    `Turn ${turn.assistant.id.slice(-8)}:`,
    `  Tools: ${extractToolNames(turn.assistant.parts).join(", ")}`,
    `  Files: ${extractFilePaths(turn.assistant.parts).join(", ")}`,
    `  Text: ${extractTextSnippets(turn.assistant.parts, 200).join(" | ")}`,
  ].join("\n");

  return {
    text: `${prevText}\n\n${turnExtract}`,
    originalTokens: (prevRolling?.originalTokens ?? 0) + estimateTokens(turn),
    summaryTokens: estimateTokens(prevText) + estimateTokens(turnExtract),
  };
}
```

**性质**:

- 累积形态(prev + 当前 turn extract),不压缩,体积随 turn 数线性增长
- 下次 LLM tier 1 成功时**重新精压**(把累积 heuristic 段落 reorganize 成 narrative)
- 短期(几个 turn)的 heuristic 累积可接受;频发 → ops 告警

### 5.4 Sanitize 输入

```typescript
function sanitizeForLLM(turn: Turn): Turn {
  // 处理已知 JSON.stringify 杀手:
  // 1. 循环引用 → seen WeakSet 检测,断链替换 "[Circular]"
  // 2. BigInt → toString()
  // 3. 超大 binary(> 100KB)→ 截断 + 标记
  // 4. Symbol / Function → null(JSON.stringify 默认行为,显式标注)
}
```

**目标**:`JSON.stringify(safeTurn)` 永不抛错。让 LLM 调用永不因输入问题失败。

---

## 6. Step-Level Compaction(R_n 内 working set 管理)

### 6.1 保留与删除的 Phase

| Phase                          | 行为                                        | V3 改动                                |
| ------------------------------ | ------------------------------------------- | -------------------------------------- |
| Phase 0 fast path              | 无 state + 未超预算 → 透传 raw              | 无                                     |
| Phase 1 replay                 | 套用 `appliedByCallId`(sticky)              | 无                                     |
| Phase 1.5 promote              | pending → applied,oldest-first 增量         | 无                                     |
| Phase 2 budget check           | estimateCurrentStepInputTokens              | 无                                     |
| **Phase 3 lazy compact**       | 预算紧时调 compact LLM 补压                 | `collectToolPartRefs` 加 S\_{n-5} 排除 |
| **Phase 4 主释放**             | turn replace(K_RECENT 保护)                 | **删除**(rolling 已处理 turn-level)    |
| **Phase 4.5 K_RECENT degrade** | K_RECENT 击穿                               | **删除**                               |
| **Phase 5a drop**              | 移除非保护工具的最远                        | 候选改用 S\_{n-5} 切分                 |
| **Phase 5b breach** ⭐         | 击穿 S\_{n-5},从 protected oldest 开始 drop | **新增**                               |
| Phase 6 throw                  | ContextLengthError                          | 无                                     |

### 6.2 S\_{n-5} 工具保护

```typescript
// compaction/config.ts
/**
 * Step 内 working-set 工具保护数 —— 最近 N 个 tool calls 默认不进 Phase 3 / 5a 候选。
 *
 * 默认 5 对齐 Claude Code 的"最近 5 个 tool uses 保留 raw"约定。
 * tier 可经 CompactionDeps.protectedRecentTools 覆盖。
 */
export const DEFAULT_PROTECTED_RECENT_TOOLS = 5;
```

```typescript
// compaction/types.ts
export interface CompactionDeps {
  // ...其它字段...
  /** Step-level tool 保护数。默认 DEFAULT_PROTECTED_RECENT_TOOLS。*/
  protectedRecentTools?: number;
}
```

### 6.3 `collectToolPartRefs` 改造

```typescript
// 返回值改成 { droppable, protected } 两段
export function collectToolPartRefs(
  messages: UIMessage[],
  protectedN: number,
  ...excludeMaps: ReadonlyMap<string, unknown>[]
): { droppable: ToolPartRef[]; protected: ToolPartRef[] } {
  const allRefs = scanToolPartRefs(messages, excludeMaps);
  // 最近 N 个 → protected 集,其余 → droppable
  return {
    droppable: allRefs.slice(0, -protectedN),
    protected: allRefs.slice(-protectedN),
  };
}
```

### 6.4 Phase 5a + 5b drop 顺序

```typescript
export async function dropTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: ToolPrecompactState,
  currentTokens: number,
  trigger: number,
): Promise<DropResult> {
  const protectedN = deps.protectedRecentTools ?? DEFAULT_PROTECTED_RECENT_TOOLS;
  const { droppable, protected: protectedList } = collectToolPartRefs(messages, protectedN, state.appliedByCallId);

  let tokens = currentTokens;

  // ── Phase 5a: drop 非保护(oldest first)──
  for (const ref of droppable) {
    if (tokens <= trigger) break;
    tokens = await dropOne(/* ... */);
  }

  // ── Phase 5b: 击穿 protected(只在 5a 不够时;oldest within protected 先)──
  if (tokens > trigger) {
    log.warn("compaction.s_recent_breach", {
      taskId: deps.taskId,
      tokensAfterPhase5a: tokens,
      trigger,
      protectedCount: protectedList.length,
    });
    for (const ref of protectedList) {
      if (tokens <= trigger) break;
      tokens = await dropOne(/* ... */);
    }
  }

  // 不发 agent reminder —— 击穿是已发生事实,prefix 中 placeholder 已自带信号
  return {
    /* ... */
  };
}
```

### 6.5 击穿 reminder 决策

**不发 agent reminder**。理由(跟 K_RECENT degrade reminder 删除决策一致):

- Forward-looking 信号(模型能据此改下一步决策)→ 发(如 `[Budget tight]` 软警告)
- **已发生事实**(模型读 prefix 自然看到)→ **不发**(冗余元叙述)

S\_{n-5} 击穿后,prefix 中工具 part 变成 placeholder("TOOL OUTPUT DROPPED..."),模型读流自然知道。`log.warn` 给 ops 即可。

---

## 7. Worker Idempotency 与 Ordering

### 7.1 Append-only 写入的优势

每次 fold 写新行,**不覆盖更新**。带来的收益:

1. **完整审计 trail** —— 每轮 fold 都能反查内容(`SELECT text FROM ... WHERE id=?`)
2. **调试 / 回放** —— "turn 7 之后摘要开始漂移" 可对比 R_5/R_6/R_7 三代 rolling 内容
3. **质量退化检测** —— `fallback_tier='heuristic'` 行数即可观测
4. **Byte-identical replay 边角支持** —— 可读"turn N 时刻当时用的是哪个 rolling"
5. **Fold 输入审计** —— prev 和 next 都在表里,prompt 调优有据可查

### 7.2 Worker ordering(fold chain 不漏 anchor)

**问题**:worker race 可能让 fold chain 出 gap。

```
worker A pick fold(anchor=R_2),延迟 5s
worker B pick fold(anchor=R_3),先完成
  → worker B 读 prev_rolling = (无 R_2 fold) → 输入只含 R_1
  → 写 rolling 跳过 R_2,coverage = R_1 + R_3(R_2 信息缺失!)
```

**解决方案 —— 双层防御**:

#### 选项 A:Job queue grouped sequential(主防线)

```typescript
jobQueue.enqueue(
  "rolling.fold",
  { taskId, anchor },
  {
    groupId: `task:${taskId}`,
    fifoOrder: true,
  },
);
```

同 task 的 fold job **强制串行**。

#### 选项 B:Worker 起手前 check sequence(兜底)

```typescript
async function processRollingFold(taskId, anchorAssistantId, deps) {
  // 1. 抢锁(insert pending 或 cleanup stuck)
  const row = await repo.upsertRollingFoldRow(taskId, anchorAssistantId);
  if (row.status === "ready") return;

  // 2. 检查 ordering:prev anchor 是否已 ready
  const expectedPrevAnchor = await findPrevAssistantId(taskId, anchorAssistantId);
  if (expectedPrevAnchor) {
    const prevReady = await repo.findReadyByAnchor(taskId, expectedPrevAnchor);
    if (!prevReady) {
      // prev 还没 ready,defer 自己,延后 5s 重试
      await repo.markPending(row.id);
      await jobQueue.enqueueDelayed("rolling.fold", { taskId, anchor: anchorAssistantId }, { delayMs: 5000 });
      return;
    }
  }

  // 3. processing,启动 fold
  await repo.markProcessing(row.id);

  try {
    const prevRolling = expectedPrevAnchor ? await repo.findReadyByAnchor(taskId, expectedPrevAnchor) : null;
    const turnToFold = await loadTurnByAssistantId(taskId, anchorAssistantId);
    const result = await foldTurnIntoRolling(prevRolling, turnToFold, deps);
    await repo.markReady(row.id, result);
  } catch (error) {
    // 理论不该发生(foldTurnIntoRolling 内 tier-3 兜底),防御性 mark failed
    await repo.markFailed(row.id, error);
  }
}
```

### 7.3 Stuck processing 兜底

Worker 挂在中间 → row 停在 `processing` 永不变 ready/failed。

```sql
UPDATE task_rolling_summary
SET status='processing', processing_started_at=now(), attempt_count=attempt_count+1
WHERE id=?
  AND (status='pending'
       OR (status='processing' AND processing_started_at < now() - INTERVAL '5 minutes'));
```

`attempt_count > 5` 直接走 heuristic + mark `failed`,不再重试。

### 7.4 Cleanup 策略

**MVP**:**永不删 + CASCADE on task delete**。一个 task 100 turn ≈ 500KB,中等规模可控。

生产稳定后再决定是否加 TTL / 行数 cap。

---

## 8. Reader 路径与 Atomic Primitives

### 8.1 四个原子函数

**Pure helpers(无 IO,operate on messages)**:

```typescript
/**
 * 找到 expected rolling anchor —— R_{n-2}.assistant.id。
 *
 * 语义:rolling 应覆盖到 R_{n-1} 之前的最后一个 completed turn。
 * 边界:< 2 个完成 turn → null(冷启动 / 单 turn 会话,不读 rolling)
 */
findExpectedRollingAnchor(messages: ZapvolMessage[]): string | null;

/**
 * fromAnchor 之前的所有 completed assistant id,**由近到远** priority 排序。
 * 用于 Consumer A 的 fallback chain。
 */
findOlderAssistantAnchors(messages: ZapvolMessage[], fromAnchor: string): string[];

/**
 * 两个 anchor 之间隔几个 completed turn(纯计算,>= 0)。
 * 用于 Consumer A 的 lag log。
 */
computeAnchorLag(messages: ZapvolMessage[], expected: string, actual: string): number;
```

**Repo(单次 IO,query 一个具体 anchor)**:

```typescript
interface RollingRepo {
  findReadyByAnchor(taskId: string, anchor: string): Promise<RollingSummary | null>;
  // ... 其它 CRUD
}
```

### 8.2 Consumer 的不同 composition

不同 consumer 用同一套 primitives,**各自决定 composition 策略**。

#### Consumer A:`buildLoopInput`(lag-tolerant 读 + log)

```typescript
async function loadRollingForBuildLoop(
  taskId: string,
  messages: ZapvolMessage[],
  repo: RollingRepo,
  log: Logger,
): Promise<RollingSummary | null> {
  const expected = findExpectedRollingAnchor(messages);
  if (!expected) return null;

  // 1. 精确读
  const exact = await repo.findReadyByAnchor(taskId, expected);
  if (exact) return exact;

  // 2. fallback 链
  const fallbacks = findOlderAssistantAnchors(messages, expected);
  for (const candidate of fallbacks) {
    const older = await repo.findReadyByAnchor(taskId, candidate);
    if (older) {
      log.warn("rolling.load_lag", {
        taskId,
        expected,
        actual: candidate,
        lag: computeAnchorLag(messages, expected, candidate),
      });
      return older;
    }
  }

  log.warn("rolling.load_none", { taskId, expected });
  return null;
}
```

#### Consumer B:Audit / Debug 工具(精确,不 fallback)

```typescript
const expected = findExpectedRollingAnchor(historicalMessages);
const rolling = expected ? await repo.findReadyByAnchor(taskId, expected) : null;
// 不 fallback,no rolling 就是 no rolling,真实呈现历史状态
```

#### Consumer C:Worker fold prev 输入(精确,不容忍 lag)

```typescript
async function loadPrevForFold(
  taskId: string,
  currentAnchor: string,
  messages: ZapvolMessage[],
  repo: RollingRepo,
): Promise<RollingSummary | null> {
  const prevCandidates = findOlderAssistantAnchors(messages, currentAnchor);
  if (prevCandidates.length === 0) return null; // 首次 fold

  // worker 必须等 prev ready,而不是 fallback 用更老的(否则 fold chain 出 gap)
  const immediatePrev = prevCandidates[0];
  return await repo.findReadyByAnchor(taskId, immediatePrev);
  // 返回 null → caller defer 重试
}
```

#### Consumer D:测试 fixture(直接 stub)

```typescript
await repo.insertReadyForTest("test-task", "fixture-assistant-id", { text: "...", ... });
const written = await repo.findReadyByAnchor("test-task", "fixture-assistant-id");
expect(written).not.toBeNull();
```

### 8.3 设计原则

- **每个 primitive 职责单一**,各自可独立单测
- **Composition 是 caller 责任**,不同 consumer 各自决定容错策略
- **Repo 单 anchor 查询**,不同 consumer 用不同 query 组合

---

## 9. `buildLoopInput` 重构

### 9.1 实现(~30 行 vs V2 ~300 行)

```typescript
export async function buildLoopInput(
  messages: ZapvolMessage[],
  rollingSummary: RollingSummary | null,
  deps: CompactionDeps,
): Promise<LoopInput> {
  // 切分:rolling anchor 之后是 raw tail
  let splitIdx = 0;
  if (rollingSummary) {
    splitIdx = messages.findIndex((m) => m.id === rollingSummary.lastFoldedAssistantId) + 1;
    if (splitIdx === 0) {
      deps.logger.warn("compaction.rolling_anchor_missing", {
        taskId: deps.taskId,
        anchor: rollingSummary.lastFoldedAssistantId,
      });
    }
  }

  const rawTail = messages.slice(splitIdx);

  // tail offload(超大 user input 单独 offload — 现有逻辑保留)
  const offloadedTail = await offloadHugeUserTexts(rawTail, deps);

  const modelMessages = await toModelMessages([
    ...(rollingSummary && splitIdx > 0 ? [buildRollingUIMessage(rollingSummary)] : []),
    ...offloadedTail,
  ]);

  return { modelMessages };
}
```

### 9.2 删除的辅助

- `splitTurnsAndTail`(复杂切分)
- `applyCompressionPolicy`(决定哪些 turn replace)
- `findLastBoundary`
- `pickInFlightTurnState`(简化)
- `turn/activate.ts` / `turn/apply.ts`(整删)

---

## 10. 配置

### 10.1 配置项

| 配置项                      | 默认               | 来源                                                        |
| --------------------------- | ------------------ | ----------------------------------------------------------- |
| `PROTECTED_RECENT_TOOLS`    | 5                  | `CompactionDeps.protectedRecentTools`,可由 AgentConfig 注入 |
| `compactionModelId`         | tier 配置          | 现有                                                        |
| `compactionFallbackModelId` | tier 配置          | 现有                                                        |
| `rolling fold` 触发频率     | 每 turn 末(不可配) | 设计选择,不暴露                                             |

### 10.2 注入链

跟 `contextWindow` / `compactionModelId` 同模式 —— 沿现有 agent config 注入:

```typescript
const compactionDeps = createCompactionDeps({
  // ...
  protectedRecentTools: agentConfig.protectedRecentTools, // tier 表可选,默认走 5
});
```

### 10.3 MVP 不分 tier

tier 表暂不加 `protected_recent_tools` 列,所有 task 走 default 5。生产数据稳定后再分。

---

## 11. HITL Pause 兼容

### 11.1 状态分离

- `task.metadata.inFlightTurn.toolCompactions`(step 内 tool 状态续命)**保留**
- rolling 在 HITL pause 下**不动**:
  - pause 发生在 R*n 进行中,R_n 还没 onFinish,rolling 也还没 fold R*{n-1}
  - resume:用现有 latest rolling(R*{n-2} anchor)+ R*{n-1} raw + R_n in-flight state

### 11.2 不需要新增持久化字段

rolling 跟 in-flight state 是两个**正交关注点**,各自存各自的。

---

## 12. 失败处理原则

### 12.1 失败分类

| 类型                                   | 责任方        | 处理                          |
| -------------------------------------- | ------------- | ----------------------------- |
| LLM API 5xx / 超时 / rate limit        | 外部          | 三层 fallback chain           |
| Schema 校验失败                        | 外部 + prompt | 同上 + log warn 含原文        |
| JSON.stringify 抛错(循环引用 / BigInt) | **代码 bug**  | `sanitizeForLLM` 预处理消除   |
| Heuristic 抛错                         | **代码 bug**  | 修代码 + 单测覆盖输入空间     |
| 基础设施(OOM / 进程死)                 | 运维          | Job queue 重试 + 任务级 retry |

### 12.2 不变量

- **`foldTurnIntoRolling` 永不返回 null,永不抛错**
- **代码 bug 该当 bug 处理**,不靠运行时容错隐藏
- **失败上报 metric**(`fallback_tier === 'heuristic'` count),频发即告警

---

## 13. 迁移计划

### M1: Schema + Type(0.5 day)

- 新建 `task_rolling_summary` 表 + Drizzle schema(server PG + desktop SQLite)
- 新 `RollingSummary` type 在 `@zapvol/common`
- repo 接口 + PG / SQLite 实现 + mapper
- mig SQL 文件 `apps/server/drizzle/00XX_rolling_summary.sql`

### M2: Rolling 生成(1-2 days)

- `compaction/turn/rolling-fold.ts`(替代 `summarize.ts`)
- 三层 fallback chain + sanitize helper
- onFinish 入队改用 `rolling.fold` job
- Worker:idempotency + ordering check
- 单测:三 tier 各跑通 + 边界 case + ordering check

### M3: buildLoopInput 重写(1 day)

- 新版 `buildLoopInput`(~30 行)
- 四个原子 helper + Consumer A composition
- Feature flag `COMPACTION_USE_ROLLING=true|false`
- 双轨跑 production 一段时间观察

### M4: S\_{n-5} 工具保护(0.5 day)

- 改 `collectToolPartRefs` 加 protectedN 参数,返回 `{ droppable, protected }`
- 改 `dropTools` 加 Phase 5b 击穿路径
- 删 `TOOL_PROTECT_RATIO` / `TOOL_HARD_CEILING_RATIO`
- 单测调整

### M5: 切换 + 删除老代码(1 day)

- Feature flag 翻 true
- 稳定 1 周后:删 Phase
  4/4.5、TurnReplacement、prevTurn、turn/activate.ts、turn/apply.ts、setupDecisions、compact_boundary、newBoundary、`task_message.compaction`
  列
- 单测同步删

**总计 ~5 days**。

### 13.1 数据迁移

- 现有 `task_message.compaction` 数据**不迁移**(rolling 是新概念,老 task 重启时从 raw 重新 fold)
- 老 `task.metadata.compactBoundary` / `prevTurn` 字段读端忽略(写端不再写)
- 几个 turn 后老 task 自然完成 rolling 迁移

---

## 14. 测试策略

### 14.1 单元测试(原子函数)

- `findExpectedRollingAnchor` —— 4 case(< 2 completed turn / 正常 / in-progress 跳过 / meta 跳过)
- `findOlderAssistantAnchors` —— 由近到远顺序、空数组、fromAnchor 是最老
- `computeAnchorLag` —— 相等返 0、N turn 差
- `rollingRepo.findReadyByAnchor` —— ready 命中 / pending 不返 / failed 不返 / 不存在返 null
- `foldHeuristic` —— 永不抛错(覆盖 empty parts / 全 reasoning / 边界)
- `sanitizeForLLM` —— 循环引用 / BigInt / 超大 binary 都能过 stringify
- `tryFoldLLM` —— primary / fallback / schema 失败各 case

### 14.2 集成测试(composition)

- `loadRollingForBuildLoop` —— 精确命中 / lag 1 fallback / lag 2 fallback / 全 miss 返 null
- `processRollingFold` worker —— idempotency / ordering defer / stuck 兜底 / failed mark
- `buildLoopInput` —— rolling 存在 / 不存在 / anchor 不在 messages(防御日志)

### 14.3 E2E 测试

- 5-turn 会话:turn 1 不 fold,turn 2-5 各 fold 一次,rolling 累积验证
- HITL pause 中 + resume:rolling 不变化,inFlightTurn 续命
- 长会话(20-turn)quality 评估:对比 V2 per-turn vs V3 rolling 在模型回顾时的准确度

### 14.4 删除的测试

- `cross-loop-byte-identity` 大部分(rolling LLM 非确定性,byte-identical 不再是 turn-level 不变量)
- `TurnReplacement` 相关单测
- `turn/activate.test` / `turn/apply.test`(整删)

---

## 15. 风险与缓解

| 风险                            | 影响                                | 缓解                                                                 |
| ------------------------------- | ----------------------------------- | -------------------------------------------------------------------- |
| Rolling LLM cost 翻倍(累积输入) | 长会话 compaction 成本 0.10 → 0.30  | 主模型 prefix 节省 4-5× 远超此(净便宜)                               |
| Heuristic 兜底质量低            | 多 turn heuristic 累积摘要退化      | Tier 1/2 恢复后下次 fold 重压;heuristic 频率 metric 监控             |
| Rolling token cap 失控          | 长会话 OOM                          | 单次 fold 输出 > X token 时,触发"压 prev_rolling 后再 fold"(M2 实现) |
| Worker race fold chain 出 gap   | rolling 跳过 turn                   | Job queue grouped sequential + worker prev-ready check 双层防御      |
| HITL pause 中 rolling 不一致    | 状态混乱                            | rolling 不参与 in-flight(只在 onFinish background)→ 不存在不一致窗口 |
| Feature flag 切换风险           | 切换瞬间 prefix 形态变 → cache miss | 双轨期足够长,逐步 rollout                                            |
| Anchor `not found in messages`  | rolling 失效                        | `log.warn` + 退回 no-rolling raw,自愈不出错                          |

---

## 16. Open Questions(review 时讨论)

### Q1: Rolling LLM Prompt 模板

需要明确指令:

- "你被传入 prev_rolling(累积摘要)+ 一个新 turn(原始消息),fold 新 turn 进 rolling"
- 保留 structured fields:results / fileChanges / facts / keyDecisions
- **记录失败尝试**(防止下次重复)
- 目标 token 上限?(2K / 3K / 4K?)

### Q2: Rolling format —— structured 还是 narrative?

| Option                         | 描述                                            |
| ------------------------------ | ----------------------------------------------- |
| A. Structured(类 `RunSummary`) | `{ results, fileChanges, facts, keyDecisions }` |
| B. Narrative 文本              | 散文叙事,跨 turn 累积时 LLM 自由 reorganize     |
| C. 半结构化                    | structured fields + narrative summary 字段      |

**倾向 B**:跨 turn 累积时 LLM 能自由 reorganize,不被 schema 体积限制。

### Q3: Rolling token cap 强制策略

`summary_tokens > 4 × DEFAULT_TARGET` 触发"压 prev_rolling 后再 fold":

```typescript
async function foldWithCap(prevRolling, turn, deps) {
  const CAP = 4 * DEFAULT_SUMMARY_TARGET;
  let workingPrev = prevRolling;

  if (prevRolling && prevRolling.summaryTokens > CAP) {
    // Force-recompact prev_rolling 自身,得到更紧凑的 base
    workingPrev = await recompactRolling(prevRolling, deps);
  }

  return foldTurnIntoRolling(workingPrev, turn, deps);
}
```

### Q4: "advance fold"(空闲时前进 fold R\_{n-1})

预留 hook 但 MVP 不实现:

```typescript
interface RollingRepo {
  enqueueFold(taskId, anchor): Promise<void>;
  enqueueAdvanceFold?(taskId): Promise<void>; // 预留,MVP 不调
}
```

### Q5: `isCompletedAssistant` 判定

我用 `msg.metadata?.completedAt != null`。更严格的 check:无 input-available tool parts +
completedAt 有值?**MVP 走简单版本**,边界 case 走开发期测试发现。

### Q6: fallback chain 深度上限

理论可一直回退,但 lag > 3 turn 任务严重失序。是否限制 fallback ≤ 3 turn?超过返 null。**MVP 限制为 5**,可观测后调。

### Q7: 测试 byte-identical 怎么调整?

V2 的 byte-identical 测试假设 `Compaction` 输入 → 摘要 UIMessage 输出 deterministic。V3 rolling 是 LLM 产出,非确定性。

**调整方向**:

- 测试改成 "deserialization preserves rolling text byte-for-byte"(rolling 一旦写入不再改 → 持久化字节稳定)
- buildLoopInput 给定 rolling + messages → 输出 prefix byte-identical
- LLM 调用本身不在 byte-identical 测试范围内

---

## 17. 决策汇总

| 决策点                         | 选择                                                    | 理由                                       |
| ------------------------------ | ------------------------------------------------------- | ------------------------------------------ |
| Rolling 形态                   | 单一 cumulative summary(append-only history)            | 简化 / cross-turn 一致性 / 审计            |
| Fold 时机                      | onFinish background,延后一 turn                         | R\_{n-1} 永远 raw,跟 rolling 不重叠        |
| Fold 触发                      | 每 turn 末(不可配)                                      | 平滑,后台,可预测                           |
| Anchor 概念                    | "rolling 覆盖终点的 assistant id"                       | 三个角色:时序坐标 + idempotency + lag 检测 |
| 字段名                         | `last_folded_assistant_id`                              | 动作明确 + 跨人理解                        |
| 状态机                         | 4 态(pending/processing/ready/failed)                   | idempotency + visibility                   |
| 存储模式                       | Append-only(每次 fold 新行)                             | 审计 / 调试 / 历史 replay                  |
| Worker ordering                | Job queue grouped sequential + worker prev-ready check  | 双层防御                                   |
| Reader pattern                 | Atomic primitives + caller composition                  | 不同 consumer 各自决定容错策略             |
| Rolling 失败                   | 三层 fallback chain(LLM primary → fallback → heuristic) | 永不返 null 不变量                         |
| Sanitize 输入                  | sanitizeForLLM 预处理消除 JSON.stringify 抛错           | 让 LLM 调用永不因输入失败                  |
| Step-level S\_{n-5} 保护       | 默认 5,CompactionDeps 可配                              | 跟 Claude Code 对齐,workload 可调          |
| Phase 5b 击穿                  | 不发 agent reminder,仅 `log.warn`                       | 已发生事实,prefix placeholder 已自带信号   |
| HITL pause                     | rolling 不动,inFlightTurn 保留                          | 两关注点正交                               |
| `task_message.compaction`      | 删除(M5)                                                | 不再 per-turn 存                           |
| `prevTurn` / `compactBoundary` | 删除                                                    | rolling 自带边界                           |
| Phase 4 / 4.5                  | 删除                                                    | rolling 已处理 turn-level 压缩             |
| 数据迁移                       | 不迁移老 Compaction,几 turn 自然过渡                    | MVP 简化                                   |
| Cleanup                        | 永不删 + CASCADE on task delete                         | 规模可控,生产稳定后再 TTL                  |

---

## 18. Review Checklist

请按此清单 review:

- [ ] 整体架构清晰?有遗漏关注点?
- [ ] Fold 延后一 turn 的语义(turn N 末 fold R\_{N-1})跟你预期一致?
- [ ] Phase 5b 击穿 oldest-within-protected 顺序可以?
- [ ] Anchor 概念 + 三角色阐述清晰?
- [ ] 四个原子 primitive + caller composition 拆分合理?
- [ ] Worker ordering 双层防御(job queue + worker check)够稳?
- [ ] M1-M5 节奏拆得合理?有合并 / 拆更小的建议?
- [ ] Open Questions Q1-Q7 有强偏好需提前定的?
- [ ] 测试策略覆盖度 OK?
- [ ] 决策汇总表(§17)有跟你认知不符的?

review 完告诉我修改 / 确认,我开始 M1 实施。
