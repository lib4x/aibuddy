# Compaction V4 设计:Decision Log + view_turn Escape Hatch

> 状态:**Design
> Draft**(待 review,未实施) 替代:[V3 Rolling Summary](./compaction-v3-rolling.md)(已 SUPERSEDED) 目标:压缩**不让下游决策质量退化**,而非"保留信息" 验收:Benchmark
> suite(M0)对比 outcome / turn count / repeat work / 失败重试,通过门槛才发布目标 release:M0-M5,~8.5 days(其中 M0
> benchmark 2-3 days,实现 5-6 days)

---

## 0. 重大修正(2026-06-09):压缩边界是"用户提问",不是"连续步"

> 这条修正动摇了下面 §1 的前提,先读它。原设计把压缩定位为"为 agent 的下一步决策服务",隐含了一个**连续自主 ReAct 循环**的假设;真实控制流不是这样。

**控制流事实。** 一个 turn 的边界是**一条用户消息**:`pickTurnUserAndAssistant` 要求 turn 必须是 `user + assistant`
配对(无前置 user 即判 null),`buildLoopInput` 拼的是
`[decision context(压缩历史)] + [R_{n-1} raw] + [新用户提问 tail]`。所以进入下次 agent 的是**"压缩历史 + 新的用户提问"**,中间隔着一个用户。

**两层"下一步"必须分开:**

| 层                   | 边界             | "下一步"是什么                        | 谁服务                           |
| -------------------- | ---------------- | ------------------------------------- | -------------------------------- |
| 步级(turn 内)        | 一次 tool 调用   | "下一个 tool 调哪个" —— 真·连续 ReAct | `tool/` 工作集 + S\_{n-5}        |
| **turn 级(turn 间)** | **一条用户消息** | "用户又问了,我怎么答"                 | **decision context(本文档对象)** |

**关键推论:相关性由未知的未来决定。** 抽取 turn N-1 时,**turn
N 的用户还没开口**。"什么对下一步有用"由一个尚不存在的提问定义 —— 所以**预测性 / 选择性抽取在 turn 级是 ill-posed 的**。turn 级压缩的正确目标不是"保留下一步需要的"(predictive),而是**"保全对话实质,只丢可重得的形态"(preservative)**。这就是"压缩不能丢信息"原则的根。

**修正后的"压缩了什么"定义:**

- 压的是**历史对话的 transcript**
  —— 把多轮对话压成可累积的实质摘要,好让下一条用户提问(无论问什么)不拖原文就能接上下文。本质是**对话历史摘要**,不是"为某个具体下一步的决策支持"。
- **丢形态**:逐字 tool 过程、啰嗦中间输出、可廉价重得的原文。
- **留实质**:每个 turn 产出的结果 / 状态 / 发现 / 决定 / 用户确立的事项。
- R\_{n-1}
  **不被压**(唯一保留的一份原文);被压的是 R\_{n-1} 之前的所有 turn,且每个 turn 在自己结束时即被抽取(那一刻看不到未来)。

**对 entry 类型的再定性(修订 §1.2 与 §3.1 的 "first-class" 判断):**

- **实质类(note)** —— 跨用户提问**永远可能被引用**("刚才那个再 X 一下")。**这是本体,必须无损。**
- **连续性钩子(failure / resource)** ——
  "别重试 / 别重查"是**步级**的命令式纪律(防 turn 内 thrash),靠 turn 内工作集即可兑现。跨用户提问时:同任务追问下它们退化为**信息**(写成 note,agent 读了自然不重蹈);无关新问下是噪音;"别重查"跨边界甚至**有害**(文件可能已变、新问可能正需重读)。**结论:turn 级不必把它们做成强制类型,降级为 note 的内容即可。**
- **goal** —— 例外保留:标准目标 + status(active / achieved /
  abandoned)是单值、可 supersede、用于"是否完成 / 当前要什么"的判断,结构上区别于 note,且多轮持久任务需要它。

**受影响章节:**

- §1 目标 —— 从"保护下一步决策质量"修正为"**保全对话实质,使任意下一条用户提问都能在完整上下文下作答**"。
- §1.2 决策类型表 —— 标注为**步级**视角,非 turn 级设计依据。
- §3.1 / §4 schema —— 7 类 entry 收敛到 **note + goal**(failure / resource 作为 note 内容;constraint / state_change /
  approach_success 本就该并入 note)。
- §12.4 指标 —— `retriedFailedApproaches = 0` 等预设连续循环,在用户闸门模型下需重校准(见该节标注)。

---

## 1. 真正的目标

**Agent 拿压缩后的上下文做下一步决策时,质量不能掉。**

所有中间产物的属性(信息量、结构化字段、token 体积)都是**手段不是目的**。一次压缩好不好,**只有 agent 跟它互动的 outcome 能给出答案**。

### 1.1 跟 V3 的根本分歧

| 维度                  | V3 评估法                               | V4 评估法                                  |
| --------------------- | --------------------------------------- | ------------------------------------------ |
| 压缩"成功"的标准      | rolling 含 4 个结构化字段               | agent 决策 outcome 跟 raw baseline 差 ≤ 5% |
| 评估对象              | 中间产物(摘要质量)                      | 下游行为(决策质量)                         |
| 有 benchmark suite?   | 提了但 open question                    | **M0 前置必做**                            |
| 失败尝试如何保留?     | prompt 寄望 LLM 记得                    | first-class entry type,强制结构            |
| Tier 3 heuristic 兜底 | 全字段都 generate,质量塌方但当 ready 用 | 只 generate 简单类型,标 confidence='low'   |

### 1.2 决策类型 + 各自的关键上下文

ReAct loop 里 agent 的实际决策类型,每种的 critical context 不同:

| 决策             | 例子                          | Critical context                            |
| ---------------- | ----------------------------- | ------------------------------------------- |
| Tactical         | "下一步调哪个 tool?"          | R\_{n-1} raw + 当前 turn 已 tool calls      |
| Strategic        | "这条路走不通,要不要换思路?"  | **已尝试 + 已失败 + 失败原因**              |
| Recall           | "之前查过这个文件吗?"         | **已 read / grep 过的资源清单**             |
| Synthesis        | "把 N 个 tool 结果组合出结论" | 相关 tool 的具体输出(可按需 view_turn 取回) |
| Completion check | "任务完成了吗?"               | **当前状态 vs 目标**                        |

V4 把这些**显式落到 entry type**,而不是寄望 narrative 摘要"碰巧"覆盖。

> ⚠ **§0 修正**:上表是**步级**(turn 内连续 ReAct)的决策视角,**不是 turn 级 decision
> log 的设计依据**。turn 级的边界是用户提问,Tactical / Recall /
> Strategic 这些"连续下一步"概念在 turn 间不直接成立。turn 级只需 **note + goal**(详见 §0)。

---

## 2. 架构总览

### 2.1 Prefix 结构

```
┌────────────────────────────────────────────────────────────────┐
│                  agentLoopInput                                 │
├────────────────────────────────────────────────────────────────┤
│  [System prompt]                                                │
│                                                                  │
│  [Decision Context]                                              │
│    ## Current State                                              │
│      Files modified: {list with purpose}                         │
│      Tests: {status}                                             │
│                                                                  │
│    ## Knowledge                                                  │
│      Facts: {bullet}                                             │
│      Constraints: {bullet}                                       │
│                                                                  │
│    ## Approaches                                                 │
│      ✓ Success: {list with reason}                               │
│      ✗ Failed (do NOT retry): {tried X → failed because Y}       │
│                                                                  │
│    ## Resources Already Examined                                 │
│      - file:/src/auth.ts (turn R_3 → view_turn(a3_id))           │
│      - grep:"rateLimit" (turn R_5 → view_turn(a5_id))            │
│                                                                  │
│    ## Goal                                                       │
│      User wants ... | Done: ... | Remaining: ...                 │
│                                                                  │
│  [R_{n-1} raw]    ← 最近完成 turn,raw 保留(tactical decision)  │
│                                                                  │
│  [R_n in-progress]                                               │
└────────────────────────────────────────────────────────────────┘

Agent 工具(新增):
  view_turn(assistantId) → 取该 turn 的 raw messages(escape hatch)

Step-level 压缩(R_n 内 working set 管理):
  - Tool precompact / Phase 1.5 promote / Phase 3 lazy compact
  - S_{n-5} 保护(配置化,默认 5)
  - Phase 5a drop unprotected → Phase 5b breach protected(last resort)
  - Phase 6 throw
```

### 2.2 两层保护(对决策的真正保护)

| 层                       | 对象                   | 保护什么决策                        | 实现                           |
| ------------------------ | ---------------------- | ----------------------------------- | ------------------------------ |
| Turn-level: R\_{n-1} raw | 最近完成 turn          | **Tactical**(紧邻上下文)            | 结构性 raw(不可击穿)           |
| Step-level: S\_{n-5}     | 当前 turn 最近 5 tools | **Tactical**(本步推理依赖)          | 配置化保护(可击穿,last resort) |
| **(新)Decision Log**     | 跨 turn 累积知识       | **Strategic / Recall / Completion** | typed append-only entries      |
| **(新)view_turn 工具**   | 任意历史 turn raw      | **Synthesis**(需要精确数值时)       | escape hatch                   |

---

## 3. 核心概念

### 3.1 Decision Log Entry

一条 entry 表达**一个对决策有影响的事实/事件/状态**。**Typed + append-only + supersedable**。

```typescript
type EntryType =
  | "fact" // 不变事实("Auth 在 /src/auth.ts,基于 OAuth")
  | "constraint" // 必须遵守("rate limit 100 req/min")
  | "approach_success" // 成功路径("用 token-bucket 实现")
  | "approach_failure" // 失败路径("尝试 middleware,因 CORS 失败")   ⭐ first-class
  | "state_change" // 状态突变("/lib/limiter.ts 已创建")
  | "goal_update" // 目标演化("用户改要 200 req/min")
  | "resource_touched"; // 已访问的资源("read /src/auth.ts:1-100")  ⭐ first-class
```

`approach_failure` 和 `resource_touched` 是 first-class type:

- 前者防"重蹈失败"决策错误
- 后者防"重复探索"决策错误

V3 把这两类信息留给 narrative 摘要的"prompt 工程",V4 强制结构化。

### 3.2 Anchor(沿用)

**Anchor = 一条 entry 的来源 turn 的 assistant id**。

承担:

- **Provenance**:这条 entry 是从哪个 turn extract 出来的
- **Recall hook**:agent 看到 `(turn R_5 → view_turn(a5_id))` 可以追回 raw
- **Idempotency**:`(task_id, assistant_id)` 唯一约束 extraction job 不重跑

### 3.3 view_turn —— Escape Hatch 工具

跟项目 `view_skill(skillName)` 命名同 pattern:

```typescript
const viewTurnTool = tool({
  name: "view_turn",
  description:
    "Retrieve the full raw messages of a specific past turn (user message + " +
    "assistant message + all tool calls/results). Use when the decision context " +
    "summary lacks the exact details you need (e.g., precise tool output values, " +
    "specific reasoning chain). Most decisions should be made from the decision " +
    "context above; this tool is an escape hatch.",
  inputSchema: z.object({
    assistantId: z.string().describe(
      "The assistant message id of the turn to view. Decision context lists " +
      "these ids alongside resource entries (e.g., 'turn R_5 → view_turn(a5_id)')."
    ),
  }),
  execute: async ({ assistantId }, { experimental_context }) =>
    getTaskService(experimental_context).getTurnMessages(/* taskId */, assistantId),
});
```

**关键设计**:

- Agent **自主**判断需要,不依赖 placeholder 暗示
- decision context 段里明确告诉 agent 哪些 turn 可 view
- `view_*` 跟 `view_skill` 同 pattern,reader 一眼知道是"取已存内容"

---

## 4. 数据模型

**总览**:**3 张表 + per-type 存储 + 共享 logic 接口**。

```
┌────────────────────────────────────────────────────────────────────┐
│ Shared Logic Layer(跨 task / chat / team,只一份代码)              │
│  - extractCompactionEntries / formatCompactionContext / buildLoopInput  │
│  - 通过 CompactionRepo / CompactionJobRepo / CompactionAuditRepo 接口  │
└────────────────────────────────────────────────────────────────────┘
                              ▲
              ┌───────────────┼───────────────┐
              │                                │
   ┌────────────────────────┐       ┌────────────────────────┐
   │ task 实现层(M1-M5)    │       │ chat 实现层(future)   │
   │                         │       │                         │
   │  task_compaction        │       │  chat_compaction        │
   │  task_compaction_log    │       │  chat_compaction_log    │
   │  task_tool_compaction   │       │  chat_tool_compaction   │
   └────────────────────────┘       └────────────────────────┘
```

**MVP 只实现 task 三张表**。Chat 版本是 future work(M6+),只需新增三张同结构的 `chat_*`
表 + 新 repo 实现,共享 logic 层零改动。

### 4.1 `task_compaction`(数据,append-only compacted context entries)

> 表名走 **umbrella(compaction)** 而非 **strategy(decision)** 命名 —— schema 是 long-lived API
> surface,strategy 可能随版本演化(V4 是 decision-log,未来可能换形态),表名锁在 umbrella 上让 strategy 演化只动 JSONB
> shape + TS 类型,DB 稳定。当前 strategy 下,`content` JSONB 是 CompactionEntry 形态。

```sql
CREATE TABLE task_compaction (
  entry_id              BIGSERIAL PRIMARY KEY,
  task_id               TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,

  entry_type            TEXT NOT NULL CHECK (entry_type IN (
                          'fact','constraint','approach_success',
                          'approach_failure','state_change','goal_update',
                          'resource_touched'
                        )),
  content               JSONB NOT NULL,
  confidence            TEXT NOT NULL DEFAULT 'high'
                        CHECK (confidence IN ('high','low')),

  -- Provenance:来源 turn 的 assistant message id
  assistant_id          TEXT NOT NULL,
  added_at              TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Supersession(显式失效)
  superseded_by_entry_id BIGINT REFERENCES task_compaction(entry_id),
  superseded_at          TIMESTAMPTZ,
  superseded_reason      TEXT
);

COMMENT ON COLUMN task_compaction.assistant_id IS
  'The assistant message id of the turn this entry was extracted from.';

-- 热路径:buildLoopInput 读 active entries
CREATE INDEX idx_task_compaction_active
  ON task_compaction(task_id, entry_id)
  WHERE superseded_by_entry_id IS NULL;

-- 按类型查询(渲染分组)
CREATE INDEX idx_task_compaction_by_type
  ON task_compaction(task_id, entry_type, added_at);
```

### 4.2 `task_compaction_log`(extraction job 状态)

```sql
CREATE TABLE task_compaction_log (
  task_id           TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
  assistant_id      TEXT NOT NULL,                  -- 处理哪个 turn 的 extraction

  status            TEXT NOT NULL CHECK (status IN ('pending','processing','ready','failed')),
  fallback_tier     TEXT CHECK (fallback_tier IN ('primary','fallback','heuristic')),

  enqueued_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  processing_at     TIMESTAMPTZ,
  completed_at      TIMESTAMPTZ,
  attempt_count     INTEGER NOT NULL DEFAULT 0,
  error             TEXT,

  -- 产出统计(运维可观测)
  entries_added       INTEGER,
  entries_superseded  INTEGER,

  PRIMARY KEY (task_id, assistant_id)
);

COMMENT ON COLUMN task_compaction_log.assistant_id IS
  'The assistant message id of the turn this extraction job processes.';

CREATE INDEX idx_task_compaction_log_audit
  ON task_compaction_log(status, processing_at)
  WHERE status IN ('processing','failed');
```

### 4.3 `task_tool_compaction`(工具压缩 audit trail,新增)

step-level 压缩**事件审计**。**append-only,选择性记录关键 phase**,不记 routine 操作。

```sql
CREATE TABLE task_tool_compaction (
  event_id              BIGSERIAL PRIMARY KEY,
  task_id               TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,

  -- 压缩对象
  tool_call_id          TEXT NOT NULL,
  tool_name             TEXT NOT NULL,
  assistant_id          TEXT,                       -- 发生在哪个 turn 内(in-flight 时可能 null)

  -- 压缩动作
  phase                 TEXT NOT NULL CHECK (phase IN (
                          'phase3_lazy_compact',    -- step-time LLM 补压
                          'phase5a_drop',           -- 非保护工具 drop
                          'phase5b_breach',         -- S_{n-5} 击穿 drop ⚠ 信号位
                          'supersession'            -- 资源去重
                        )),
  fallback_tier         TEXT CHECK (fallback_tier IN ('primary','fallback','heuristic')),

  -- 度量(因 phase 而异)
  raw_token_count       INTEGER,
  compacted_token_count INTEGER,

  -- 跟 ToolDataStore 的连接
  offload_ref           TEXT,                       -- 沙箱 path 或 db URI

  occurred_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Idempotency:同 tool 同 phase 不重复
  UNIQUE (task_id, tool_call_id, phase)
);

COMMENT ON COLUMN task_tool_compaction.assistant_id IS
  'The assistant message id of the turn during which this compaction event occurred.';

CREATE INDEX idx_task_tool_compaction_by_task
  ON task_tool_compaction(task_id, occurred_at DESC);

CREATE INDEX idx_task_tool_compaction_by_phase
  ON task_tool_compaction(phase, occurred_at);
```

**选择性记录原则**:

- ✓ 记录:`phase3_lazy_compact`(critical path LLM 调用) / `phase5a_drop` / `phase5b_breach` / `supersession`(信息损失 /
  dedupe 事件)
- ✗ 不记:`precompact`(eager,常规,日志足够) / `phase1_5_promote`(只移动不损失)
- **核心**:**audit 信号密度**(罕见 + 信息损失大的事件值得入库,routine 走日志)

### 4.4 三表关系(✱ 关键设计点)

三张表**逻辑上各自关联,物理上故意不加 FK**。

```
                       (1:N)
task_compaction_log    ────────  task_compaction
  (extraction job)               (decision entries)
        │                              │
        │ assistant_id                 │ assistant_id
        │                              │
        └──── 同 turn id 关联 ────────┘

task_tool_compaction                        |
  (compaction events)                  |
        │                              |
        │ assistant_id ─── 同 turn id 关联(各表独立)
```

**三表互不加 FK** —— 沿用 4 条理由(同 V3 doc 描述,这里收一下):

1. **Lifecycle 不同**:`task_compaction`/`task_tool_compaction` 永久(CASCADE on task delete);`task_compaction_log`
   是 process 元数据,**可单独 TTL cleanup**
2. **Hot/cold path 不同**:`task_compaction` 每次 prefix build 都读(🔥);`task_compaction_log` 只 worker +
   ops 看(❄️);`task_tool_compaction` 仅 ops dashboard / debug(❄️)
3. **Schema 演化轴不同**:数据 / process / audit 各自有独立增改演化
4. **应用层 single writer + 事务一致性**:`processExtractionJob` 单事务写 decision + log;`dropTools`
   单事务写 decision(可能)+ compaction event

**跨表 JOIN 只在 ops / debug 路径上发生**(via `assistant_id` 关联):

```sql
-- 例:看某 task 一次 extraction 产出了哪些 entries
SELECT d.* FROM task_compaction d
WHERE d.task_id = ? AND d.assistant_id = (
  SELECT assistant_id FROM task_compaction_log
  WHERE task_id = ? AND assistant_id = ? AND status = 'ready'
);

-- 例:看某 task 哪个 turn 触发了 Phase 5b 击穿
SELECT c.* FROM task_tool_compaction c
WHERE c.task_id = ? AND c.phase = 'phase5b_breach'
ORDER BY c.occurred_at;
```

### 4.5 TS 类型 + Entry Content Schema

```typescript
// Top-level entry(rename from DecisionLogEntry)
export interface CompactionEntry {
  entryId: number;
  taskId: string;
  entryType: EntryType;
  content: EntryContent;
  confidence: "high" | "low";
  assistantId: string; // ← 简化,去 addedAt_ 前缀
  addedAt: Date;
  supersededByEntryId: number | null;
  supersededAt: Date | null;
  supersededReason: string | null;
}

// Extraction job 状态行
export interface CompactionJobRow {
  taskId: string;
  assistantId: string; // ← 简化,去 for_ 前缀
  status: "pending" | "processing" | "ready" | "failed";
  fallbackTier: "primary" | "fallback" | "heuristic" | null;
  enqueuedAt: Date;
  processingAt: Date | null;
  completedAt: Date | null;
  attemptCount: number;
  error: string | null;
  entriesAdded: number | null;
  entriesSuperseded: number | null;
}

// Compaction audit event(新增)
export interface CompactionEvent {
  eventId: number;
  taskId: string;
  toolCallId: string;
  toolName: string;
  assistantId: string | null;
  phase: "phase3_lazy_compact" | "phase5a_drop" | "phase5b_breach" | "supersession";
  fallbackTier: "primary" | "fallback" | "heuristic" | null;
  rawTokenCount: number | null;
  compactedTokenCount: number | null;
  offloadRef: string | null;
  occurredAt: Date;
}

// Per-type content schema(Zod 校验,DB JSONB 反序列化时验)
export type EntryContent =
  | FactContent
  | ConstraintContent
  | ApproachSuccessContent
  | ApproachFailureContent
  | StateChangeContent
  | GoalUpdateContent
  | ResourceTouchedContent;

interface FactContent {
  statement: string;
  evidence?: { toolCallIds: string[] };
}

interface ApproachFailureContent {
  tried: string;
  failureReason: string;
  evidence: { toolCallIds: string[] };
  blockedByEntryId?: number;
}

interface ApproachSuccessContent {
  did: string;
  outcome: string;
  filesAffected: string[];
}

interface ResourceTouchedContent {
  resourceType: "file" | "grep" | "search" | "url" | "tool_result";
  identifier: string;
  lastReadTurn: string;
  toolCallIds: string[];
}

// (其余 content schema 类似,略)
```

### 4.6 Storage 分表 + Logic 共享接口

```typescript
// @zapvol/backend/src/repositories/decision-repo.ts(共享)
export interface CompactionRepo {
  findActiveEntries(taskId: string): Promise<CompactionEntry[]>;
  findEntriesByType(taskId: string, type: EntryType): Promise<CompactionEntry[]>;
  appendEntries(taskId: string, entries: NewEntry[]): Promise<CompactionEntry[]>;
  supersedeEntries(
    taskId: string,
    supersessions: { entryId: number; byEntryId: number; reason?: string }[],
  ): Promise<void>;

  // view_turn 用
  getTurnMessages(taskId: string, assistantId: string): Promise<ZapvolMessage[] | null>;
}

export interface CompactionJobRepo {
  upsertJob(taskId: string, assistantId: string): Promise<CompactionJobRow>;
  findJobByAssistantId(taskId: string, assistantId: string): Promise<CompactionJobRow | null>;
  markPending(row: CompactionJobRow): Promise<void>;
  markProcessing(row: CompactionJobRow): Promise<void>;
  markReady(row: CompactionJobRow, result: ExtractionResult): Promise<void>;
  markFailed(row: CompactionJobRow, error: Error): Promise<void>;
}

export interface CompactionAuditRepo {
  recordEvent(event: NewCompactionEvent): Promise<void>;
  findEventsByTask(taskId: string): Promise<CompactionEvent[]>;
  findEventsByPhase(phase: CompactionEvent["phase"], since: Date): Promise<CompactionEvent[]>;
}
```

**Per-type 实现**(apps/server PG + apps/desktop SQLite):

```typescript
// apps/server/src/repositories/task-decision-repo.ts
export function createTaskCompactionRepo(db: PostgresJsDatabase): CompactionRepo {
  // SQL on task_compaction table
}

// apps/server/src/repositories/task-decision-log-repo.ts
export function createTaskCompactionLogRepo(db): CompactionJobRepo {
  // SQL on task_compaction_log table
}

// apps/server/src/repositories/task-compaction-repo.ts
export function createTaskToolCompactionRepo(db): CompactionAuditRepo {
  // SQL on task_tool_compaction table
}

// Future(M6+):
// apps/server/src/repositories/chat-decision-repo.ts
// export function createChatCompactionRepo(db): CompactionRepo {
//   // 同接口,SQL on chat_compaction table
// }
```

**注入到 CompactionDeps**:

```typescript
export interface CompactionDeps {
  taskId: string;

  compactionRepo: CompactionRepo;
  compactionJobRepo: CompactionJobRepo;
  compactionAuditRepo: CompactionAuditRepo;

  // ... 其它字段(toolDataStore / logger / createModel / etc.)
}
```

调用方按 conversation 类型 wire 不同 repo:

```typescript
// Task 路径(M1-M5)
const compactionDeps = createCompactionDeps({
  taskId: task.id,
  compactionRepo: createTaskCompactionRepo(db),
  compactionJobRepo: createTaskCompactionLogRepo(db),
  compactionAuditRepo: createTaskToolCompactionRepo(db),
  // ...
});

// Chat 路径(future M6+,接口相同)
const compactionDeps = createCompactionDeps({
  taskId: chatId, // 这里参数名可重命名为更通用,e.g. scopeId
  compactionRepo: createChatCompactionRepo(db),
  compactionJobRepo: createChatCompactionLogRepo(db),
  compactionAuditRepo: createChatToolCompactionRepo(db),
});
```

### 4.7 删除的字段 / 类型(跟 V2/V3 对比)

| 删除项                                                            | 原用途               | V4 替代                             |
| ----------------------------------------------------------------- | -------------------- | ----------------------------------- |
| `task_message.compaction` 列                                      | per-turn Compaction  | `task_compaction`(entry-level)      |
| `task_rolling_summary`(V3 提议过)                                 | rolling narrative    | 不要 —— V4 没有 rolling 概念        |
| `task.metadata.prevTurn`                                          | 跨轮 tool 接力       | 不需要(R\_{n-1} raw 在 messages 里) |
| `task.metadata.compactBoundary` + `compact_boundary` meta message | turn replace 边界    | 不需要(decision log 没"边界")       |
| `Compaction` 类型                                                 | per-turn 摘要        | 删                                  |
| `TurnReplacement` 类型                                            | turn-level swap 单元 | 删                                  |
| Phase 4 / 4.5                                                     | turn replace         | 删(decision log 已处理 turn-level)  |

**保留**:

- `task.metadata.inFlightTurn.toolCompactions`(HITL pause step-level 续命)
- `ToolDataStore`(raw 沙箱)
- Tool precompact / promote / drop(step-level,P1-P11 fixes 不动;现在加 audit event 写入 `task_tool_compaction`)
- `addReminder` / `prevStepTotalTokens`

---

## 5. Turn-End Extraction

### 5.1 触发

Turn N 结束 → onFinish background job 入队:

```typescript
jobQueue.enqueue(
  "compaction.extract",
  {
    taskId,
    assistantId: completedTurn.assistant.id,
  },
  {
    groupId: `task:${taskId}`, // 同 task 串行
    fifoOrder: true,
  },
);
```

### 5.2 Extraction LLM Pipeline

```typescript
async function extractCompactionEntries(
  taskId: string,
  assistantId: string,
  prevActiveEntries: CompactionEntry[],
  newTurn: Turn,
  deps: CompactionDeps,
): Promise<ExtractionResult> {
  const safeTurn = sanitizeForLLM(newTurn); // 防 JSON.stringify 抛错(沿用 V3)

  // Tier 1: primary LLM
  const t1 = await tryExtractLLM(deps.compactionModelId, prevActiveEntries, safeTurn);
  if (t1) return { ...t1, fallbackTier: "primary" };

  // Tier 2: fallback model
  const t2 = await tryExtractLLM(deps.compactionFallbackModelId, prevActiveEntries, safeTurn);
  if (t2) return { ...t2, fallbackTier: "fallback" };

  // Tier 3: heuristic(只 extract 简单类型 + confidence='low')
  return { ...extractHeuristic(newTurn), fallbackTier: "heuristic" };
}
```

### 5.3 Tier 3 Heuristic(限制覆盖范围)

跟 V3 兜底质量塌方对比,V4 heuristic **只 extract 高确定性的简单类型**:

```typescript
function extractHeuristic(turn: Turn): ExtractionResult {
  const adds: NewEntry[] = [];

  // 1. resource_touched ── 纯结构提取,高准确
  for (const part of turn.assistant.parts) {
    if (isToolUIPart(part) && part.toolName === "read_file") {
      adds.push({
        entryType: "resource_touched",
        confidence: "low", // 标低置信
        content: {
          resourceType: "file",
          identifier: extractPath(part.input),
          lastReadTurn: turn.assistant.id,
          toolCallIds: [part.toolCallId],
        },
      });
    }
    // ... ls / grep / glob 同模式
  }

  // 2. approach_success ── 仅当 tool call 全部 success-tier(无 errors)时记录"完成了 N tool calls"
  //    不 extract approach_failure(失败的 reason 需要语义理解,heuristic 做不来)
  //    不 extract fact / constraint(需要 LLM 抽象)

  return { add: adds, supersede: [] };
}
```

**关键**:Tier 3 产物**只补 resource_touched**(防重复 grep / read),其它字段宁可不写 —— Tier
1/2 恢复后下次 extraction 可以补全。

### 5.4 Supersession Detection

Tier 1/2 LLM prompt 要求:对已有 entries,判断新 turn 是否产生**显式矛盾**,输出 supersede 操作:

```typescript
interface ExtractionResult {
  add: NewEntry[];
  supersede: { entryId: number; reason: string }[];
  fallbackTier: "primary" | "fallback" | "heuristic";
}
```

典型 supersession 场景:

- `goal_update` 新 entry 覆盖旧 goal_update(用户改了需求)
- `approach_failure` 旧 entry 被 `approach_success` 新 entry 解决(同 problem 后来跑通了)
- `fact` 被新 `fact` 覆盖(原以为 X,实测发现 Y)

### 5.5 LLM Prompt 模板(草案)

```
You are reviewing a just-completed turn of an AI agent task. Extract DECISION-
SUPPORTING entries to the task's decision log.

Existing active decision log entries:
<active entries by type>

New turn messages:
<R_{N-1} user + assistant + tool calls/results>

Output entries to ADD and SUPERSEDE.

CRITICAL RULES:
- `approach_failure` entries MUST be created for any tried-and-failed approach.
  Without this, the agent will retry the same failed approach later.
- `resource_touched` entries MUST be created for every file read / grep / search.
  This prevents re-exploration.
- Be precise. Statements should be verifiable, not inferred.
- Brevity. State changes succinctly; don't narrate.
- For supersession: only mark when there's an EXPLICIT contradiction or
  replacement (e.g., user changed goal, an approach previously failed now works).

Output format:
{
  "add": [{ "entryType": "...", "content": {...} }, ...],
  "supersede": [{ "entryId": N, "reason": "..." }, ...]
}
```

### 5.6 Worker idempotency + ordering(沿用 V3 双层防御)

```typescript
async function processExtractionJob(taskId, assistantId, deps) {
  // 1. 抢锁:UNIQUE (task_id, assistant_id) 约束 + ON CONFLICT DO NOTHING
  const row = await compactionJobRepo.upsertJob(taskId, assistantId);
  if (row.status === "ready") return; // 已完成

  // 2. Ordering check:prev turn 的 extraction 必须先 ready
  const expectedPrevAssistantId = await findPrevAssistantId(taskId, assistantId);
  if (expectedPrevAssistantId) {
    const prevReady = await compactionJobRepo.findJobByAssistantId(taskId, expectedPrevAssistantId);
    if (prevReady?.status !== "ready") {
      // 让 prev 先,自己退回 pending + 延迟重试
      await compactionJobRepo.markPending(row);
      await jobQueue.enqueueDelayed("compaction.extract", { taskId, assistantId }, { delayMs: 5000 });
      return;
    }
  }

  // 3. 标记 processing + 运行 extraction
  await compactionJobRepo.markProcessing(row);
  const prevActive = await compactionRepo.findActiveEntries(taskId);
  const turn = await compactionRepo.getTurnMessages(taskId, assistantId);
  const result = await extractCompactionEntries(taskId, assistantId, prevActive, turn, deps);

  // 4. 单事务:append entries + supersession + mark ready
  await db.transaction(async () => {
    await compactionRepo.appendEntries(taskId, result.newEntries);
    await compactionRepo.supersedeEntries(taskId, result.supersessions);
    await compactionJobRepo.markReady(row, result);
  });
}
```

---

## 6. Prefix Construction

### 6.1 buildLoopInput(~30 行)

```typescript
export async function buildLoopInput(
  messages: ZapvolMessage[],
  decisionLogRepo: DecisionLogRepo,
  deps: CompactionDeps,
): Promise<LoopInput> {
  // 1. Decision context(从 active entries 渲染)
  const activeEntries = await decisionLogRepo.findActiveEntries(deps.taskId);
  const decisionContext = activeEntries.length > 0 ? formatCompactionContext(activeEntries) : null;

  // 2. R_{n-1} raw + R_n in-progress 切分
  const { recentTurns, currentTurn } = splitRecentAndCurrent(messages);

  // 3. user-input offload(超大粘贴文本)沿用现有逻辑
  const offloadedTurns = await offloadHugeUserTexts([...recentTurns, ...currentTurn], deps);

  const modelMessages = await toModelMessages([
    ...(decisionContext ? [buildDecisionContextUIMessage(decisionContext)] : []),
    ...offloadedTurns,
  ]);

  return { modelMessages };
}
```

`historicalMessages`(R\_{n-2} 及更老)**完全不进 prefix** —— agent 需要时走 `view_turn` 工具。

### 6.2 formatCompactionContext

```typescript
export function formatCompactionContext(entries: CompactionEntry[]): string {
  const grouped = groupBy(entries, (e) => e.entryType);

  const sections: string[] = [];

  // ## Goal
  const goal = grouped.goal_update?.[grouped.goal_update.length - 1];
  if (goal) sections.push(formatGoalSection(goal));

  // ## Current State
  if (grouped.state_change?.length) sections.push(formatStateSection(grouped.state_change));

  // ## Knowledge
  if (grouped.fact?.length || grouped.constraint?.length) {
    sections.push(formatKnowledgeSection(grouped.fact, grouped.constraint));
  }

  // ## Approaches
  if (grouped.approach_success?.length || grouped.approach_failure?.length) {
    sections.push(formatApproachesSection(grouped.approach_success, grouped.approach_failure));
  }

  // ## Resources Already Examined
  if (grouped.resource_touched?.length) {
    sections.push(formatResourcesSection(grouped.resource_touched));
  }

  return sections.join("\n\n");
}
```

每段渲染包含 anchor hint(`→ view_turn(...)`)让 agent 知道可 escape。

---

## 7. Step-Level Compaction(沿用 V3,只调一个参数)

### 7.1 保留 / 删除的 Phase

| Phase                     | 行为                       | 改动                                      |
| ------------------------- | -------------------------- | ----------------------------------------- |
| Phase 0 fast path         | 无 state + 未超 → 透传 raw | 无                                        |
| Phase 1 replay            | 套用 appliedByCallId       | 无                                        |
| Phase 1.5 promote         | pending → applied          | 无                                        |
| Phase 2 budget check      | estimate tokens            | 无                                        |
| Phase 3 lazy compactTools | 预算紧补压                 | `collectToolPartRefs` 加 S\_{n-5} 排除    |
| **Phase 4 / 4.5**         | turn replace               | **删除**(decision log 已处理 turn-level)  |
| **Phase 5a drop**         | drop 非保护工具最远        | 候选用 S\_{n-5} 切分                      |
| **Phase 5b breach** ⭐    | 击穿 S\_{n-5},last resort  | **新增**(Phase 5b WARN log,不发 reminder) |
| Phase 6 throw             | ContextLengthError         | 无                                        |

### 7.2 S\_{n-5} 配置化

```typescript
// compaction/config.ts
export const DEFAULT_PROTECTED_RECENT_TOOLS = 5;

// compaction/types.ts CompactionDeps
export interface CompactionDeps {
  // ...其它字段...
  /** Step-level tool 保护数;默认 5;tier 可经 AgentConfig 注入覆盖。*/
  protectedRecentTools?: number;
}
```

### 7.3 Phase 5b breach(沿用 V3 设计)

`collectToolPartRefs` 返回 `{ droppable, protected }` 两段。dropTools 先 5a(drop droppable from oldest)→ 5b(breach
protected from oldest)。击穿仅 `log.warn("compaction.s_recent_breach", ...)`,**不发 agent reminder**(已发生事实,prefix
placeholder 自带信号)。

---

## 8. Reader Path —— Atomic Primitives

> 注:Repo 接口已在 §4.6 给出(`CompactionRepo` / `CompactionJobRepo` / `CompactionAuditRepo`),per-type 实现路径在
> `apps/server/src/repositories/task-*-repo.ts`。本节集中讲**纯 helpers** + **命名修订**。

### 8.1 纯 helpers(无 IO,operate on messages / entries)

```typescript
// 推算 expected anchor —— 最近一个完成 assistant id
findCurrentRecallableAnchor(messages: ZapvolMessage[]): string | null;

// Entry 按类型分组(用于 prompt rendering)
groupEntriesByType(entries: CompactionEntry[]): Record<EntryType, CompactionEntry[]>;

// 文本渲染(decision context,跨 conversation 类型通用)
formatCompactionContext(entries: CompactionEntry[]): string;

// Entry extraction(纯逻辑,不接 IO;LLM 调用方在外部包装)
//   主调用方:Turn-End extraction worker,需 inject compactionRepo 写库
extractCompactionEntries(
  turnMessages: ZapvolMessage[],
  activeEntries: CompactionEntry[],
  llm: LanguageModelV1,
): Promise<ExtractionResult>;
```

### 8.2 共享 logic 与 per-type repo 的边界

```
┌─────────────────────────────────────────────────────┐
│ Shared(同一份代码服务 task/chat/future scopes)    │
│  - extractCompactionEntries                            │
│  - formatCompactionContext / groupEntriesByType        │
│  - buildLoopInput(注入 deps,deps 里带 repo)        │
└─────────────────────────────────────────────────────┘
                     ▲ 依赖接口(§4.6)
                     │   CompactionRepo / CompactionJobRepo / CompactionAuditRepo
                     │
┌─────────────────────────────────────────────────────┐
│ Per-type 实现(M1-M5 只交付 task 一组)              │
│  - createTaskCompactionRepo(db)                        │
│  - createTaskCompactionLogRepo(db)                     │
│  - createTaskToolCompactionRepo(db)                  │
└─────────────────────────────────────────────────────┘
```

调用方(`agent-loop.ts`)按 conversation scope 在 composition root 选 repo 实现注入到
`CompactionDeps`。Logic 层不知道也不关心后面是 PG/SQLite/task/chat。

### 8.3 命名修订(对比 V3)

| V3 命名                                               | V4 命名                    | 理由                                                                                            |
| ----------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------- |
| `recall_raw_turn` (agent tool)                        | **`view_turn`**            | 对齐 `view_skill`;去 `recall`/`raw` 冗余                                                        |
| `task_rolling_summary` (table)                        | **`task_compaction`**      | DB 走 umbrella(compaction)而非 strategy(decision)命名;schema 锁在子系统层,strategy 可随版本演化 |
| `task_decision` (中间方案)                            | **`task_compaction`**      | 同上:DB 是 long-lived API surface,**TS 仍叫 `CompactionEntry`** —— 层分离                       |
| `task_decision_log` (中间方案)                        | **`task_compaction_log`**  | 同上;process metadata 也属 compaction 范畴                                                      |
| 新增 audit 表                                         | **`task_tool_compaction`** | 选择性记录 step-level 压缩事件(Phase 3/5a/5b/supersession),routine 走日志                       |
| `getRawTurnMessages` (service method)                 | **`getTurnMessages`**      | "raw" 是默认形态,不写在名字里                                                                   |
| `foldTurnIntoRolling` (function)                      | `extractCompactionEntries` | V4 不 fold,而是 extract typed entries                                                           |
| `RollingSummary` (type)                               | **`CompactionEntry[]`**    | 多条 entry 不是单 summary;去 `Log` 冗余                                                         |
| `added_at_assistant_id` / `for_assistant_id` (column) | **`assistant_id`**         | 表名 + COMMENT 已经表意,字段名只保留语义噪音;统一为 `assistant_id`                              |
| `DecisionLogEntry` (TS type)                          | **`CompactionEntry`**      | 同上,去 `Log` 冗余                                                                              |
| `addedAtAssistantId` (TS field)                       | **`assistantId`**          | 同上                                                                                            |

---

## 9. 配置

| 配置项                      | 默认                                   | 来源                                       |
| --------------------------- | -------------------------------------- | ------------------------------------------ |
| `PROTECTED_RECENT_TOOLS`    | 5                                      | `CompactionDeps.protectedRecentTools` 注入 |
| `compactionModelId`         | tier                                   | 现有                                       |
| `compactionFallbackModelId` | tier                                   | 现有                                       |
| extraction 触发频率         | 每 turn 末(不可配)                     | 设计选择                                   |
| Decision context cap        | active entries > 80 触发 consolidation | 见 §15 Q2                                  |

---

## 10. HITL Pause 兼容

V4 的 decision log 跟 HITL pause 是**正交关注点**:

- decision log 在 onFinish 后台 extract,只跟"已完成 turn"打交道
- HITL pause 发生时 R_n 还在 in-progress,extraction 也还没跑
- resume 时直接读 active entries(可能 fold 进 R\_{n-1} 也可能没,fallback 都自愈)

**不需要新增持久化字段**。`task.metadata.inFlightTurn` 保留作 step-level tool 状态续命。

---

## 11. 失败处理原则

### 11.1 失败分类(沿用 V3)

| 类型                                   | 责任方        | 处理                    |
| -------------------------------------- | ------------- | ----------------------- |
| LLM API 5xx / 超时                     | 外部          | 三层 fallback chain     |
| Schema 校验失败                        | 外部 + prompt | 同上,log warn 含原文    |
| JSON.stringify 抛错(循环引用 / BigInt) | **代码 bug**  | `sanitizeForLLM` 预处理 |
| Heuristic 抛错                         | **代码 bug**  | 修代码 + 单测覆盖       |
| 基础设施(OOM / 进程死)                 | 运维          | Job queue 重试          |

### 11.2 不变量

- `extractCompactionEntries` **永不返回 null,永不抛错**
- **代码 bug 当 bug 处理**,不靠运行时容错隐藏
- **Tier 3 heuristic 标 `confidence='low'`**,agent prompt 里告知"low confidence 仅供参考"

---

## 12. 评估闭环 ⭐ (M0 必做)

### 12.1 Benchmark Suite

```
benchmark/compaction-quality/
  task-001-bug-investigation/
    setup.md         # 任务描述 + 初始 repo 状态
    ground_truth.md  # 预期 outcome(测试通过 / 文件含特定内容)
    scoring.ts       # 自动评分脚本
  task-002-refactor/
  task-003-multi-file-feature/
  task-004-debug-failing-test/
  task-005-api-design/
```

**5-10 个 multi-turn 任务**,有 ground truth + 自动评分。

### 12.2 三组对照

| 对照                   | 描述                               |
| ---------------------- | ---------------------------------- |
| **A. Baseline**        | 全 raw,无 compaction(理论决策上限) |
| **B. V2 per-turn**     | 现状 TurnReplacement(对比基线)     |
| **C. V4 decision log** | 本次设计                           |

### 12.3 指标

```typescript
interface QualityMetrics {
  // Outcome
  outcomeCorrect: boolean; // ground truth 达成
  turnsToCompletion: number;
  totalTokens: number;
  totalCost: number;

  // 决策质量代理
  repeatToolCalls: number; // 同 resourceKey 重复调用次数
  retriedFailedApproaches: number; // 检测 approach_failure 已记录的方案再次尝试
  recallToolUsage: number; // view_turn 使用次数
  contextLengthErrors: number; // Phase 6 throw

  // 效率
  prefixTokensAvg: number;
  decisionContextTokens: number; // V4 独有
}
```

### 12.4 验收门槛(V4 上线)

- `outcomeCorrect` rate **≥ baseline 95%**
- `turnsToCompletion` **≤ baseline × 1.2**
- `repeatToolCalls` **≤ baseline × 1.3**
- `retriedFailedApproaches` **= 0**(approach_failure 是 first-class,理论应该 0)—— ⚠
  **§0 修正**:此指标预设连续循环。用户闸门模型下,跨用户提问的"重试"可能是正当的(环境已变 / 新问正需重做),不应一律算退化。重校准为"**同一 turn 内**重试已记录的失败方案次数 =
  0";跨 turn 的失败仅作为 note 信息保留
- `prefixTokensAvg` **≤ baseline × 0.4**(主要收益)

未满足 → 不发布,回去调 prompt / format / entry type。

### 12.5 生产监控

```
ops dashboard:
  - extraction job fallback_tier='heuristic' rate
  - 平均 active entries / task
  - view_turn 使用频率(过低 / 过高都告警)
  - repeat tool call rate(同 task 同 resourceKey > 3 次)
```

---

## 13. 迁移计划

### M0:Benchmark Suite(2-3 days,⭐ 前置)

- 选 / 编 5-10 个 multi-turn 任务
- ground truth + 自动评分脚本
- 跑 V2 baseline 数据收集

### M1:Schema + Type(1 day,task-only)

- `task_compaction` + `task_compaction_log` + `task_tool_compaction` 三表 + Drizzle schema
- `CompactionEntry` / `CompactionJobRow` / `CompactionEvent` types + per-type content schemas in `@zapvol/common`
- Shared `CompactionRepo` / `CompactionJobRepo` / `CompactionAuditRepo` 接口 in `@zapvol/backend`
- Drizzle mapper + 三个 task-scoped repo(`createTaskCompactionRepo` / `createTaskCompactionLogRepo` /
  `createTaskToolCompactionRepo`)
- Mig SQL 文件(server PG + desktop SQLite 各一份)

### M2:Extraction Job(2-3 days)

- `extractCompactionEntries` LLM 函数(依赖 `CompactionRepo` 接口,不知道底层是 task 还是 chat)
- 三层 fallback chain + sanitize helper + 限制版 heuristic
- onFinish 入队 `compaction.extract` job
- Worker:idempotency + ordering check + stuck cleanup
- 单测:每个 entry_type 各覆盖 + supersession 检测

### M3:Prefix Builder(1 day)

- `formatCompactionContext` 渲染(纯函数,scope-agnostic)
- `buildLoopInput` 改用 decision context + R\_{n-1} raw
- Feature flag `COMPACTION_USE_DECISION_LOG=true|false`

### M4:view*turn 工具 + S*{n-5} 改造 + Compaction audit 接入(1.5 day)

- `view_turn` tool 注册到 toolRegistry(走 `CompactionRepo.getTurnMessages`)
- Prompt 模板告知 agent 用法
- `collectToolPartRefs` 加 protectedN 参数
- `dropTools` 加 Phase 5b 击穿路径,**同时写 `task_tool_compaction.recordEvent({phase: 'phase5b_breach'})`**
- 给 Phase 3 / Phase 5a / supersession 路径都接 `compactionAuditRepo.recordEvent`(选择性记录,见 §4.3)
- 删 `TOOL_PROTECT_RATIO` / `TOOL_HARD_CEILING_RATIO`

### M5:Benchmark 验证 + 切换(2 days)

- 跑 benchmark suite,对比 V2 baseline
- 验收门槛检查
- 通过则 flag 默认 true + 删除 V2 代码(`TurnReplacement` / Phase 4-4.5 / prevTurn / `task_message.compaction` 列等)
- 不通过则回炉调 prompt / entry schema / heuristic

### M6+:Chat 扩展(future work,**不在 MVP 范围**)

- 新建 `chat_compaction` / `chat_compaction_log` / `chat_tool_compaction` 三张同结构表
- 新建 `createChatCompactionRepo` / `createChatCompactionLogRepo` / `createChatToolCompactionRepo`
- composition root 按 conversation scope wire 不同 repo —— **shared logic 层零改动**
- 评估是否合并 `taskId` 字段语义为 `scopeId`(看届时是否引入更多 scope)

**MVP 总计 ~9 days**(M0 2-3 day + M1-M5 5.5-6.5 day,task 一组表)

### 数据迁移

- 现有 `task_message.compaction` 数据**不迁移**(decision log 是新概念)
- 老 `task.metadata.compactBoundary` / `prevTurn` 字段读端忽略
- 几 turn 后老 task 自然完成 decision log 累积
- `task_tool_compaction` 是新表,**不回填**老 task 的历史 step-level 事件 —— audit trail 从启用日开始

---

## 14. 测试策略

### 14.1 单元测试(原子函数)

- `findCurrentRecallableAnchor` —— 4 case(< 2 turn / 正常 / in-progress 跳过 / meta 跳过)
- `groupEntriesByType` —— 各类型分组
- `formatCompactionContext` —— 各 section 渲染
- `decisionLogRepo.findActiveEntries` —— 只返非 superseded
- `decisionLogRepo.getTurnMessages` —— 任意 assistantId 回取 raw
- `compactionJobRepo.upsertCompactionJobRow` —— UNIQUE 约束 / idempotency
- `extractHeuristic` —— 永不抛错(覆盖 empty parts / 全 reasoning / 边界)
- `sanitizeForLLM` —— 循环引用 / BigInt / 超大 binary 都能过 stringify
- `tryExtractLLM` —— primary / fallback / schema 失败各 case
- `view_turn` tool —— execute 路径

### 14.2 集成测试(composition)

- `buildLoopInput` —— decision context 存在 / 不存在 / R\_{n-1} 切分
- `processExtractionJob` worker —— idempotency / ordering defer / stuck 兜底 / failed mark
- `extractCompactionEntries` 端到端 —— mock LLM,验 entries delta 正确应用

### 14.3 Benchmark E2E(M0 + M5 双跑)

跑 §12 的 5-10 个 task,对比 V2 vs V4 metrics。

### 14.4 删除的测试(V2)

- `cross-loop-byte-identity` 大部分(LLM 非确定性)
- `TurnReplacement` 相关单测
- `turn/activate.test` / `turn/apply.test`(整删)

---

## 15. Open Questions(review 时讨论)

### Q1: Entry type 体系够吗?

7 种 entry type 覆盖了 §1.2 的 5 类决策。还有要加的吗?

- `external_dependency`?(依赖外部服务版本)
- `time_observation`?(测试慢 / API 慢)

### Q2: Decision context 体积控制

active entries 没上限 → 长任务可能涨。机制:

- 触发 consolidation LLM(merge 相似 facts / drop 边缘 entries)
- 触发条件:active entries 数 > 80 或 prefix decision context > 5K tokens

### Q3: Supersession 准确性

LLM 检测 supersession 难免出错。漏检 → active 中有矛盾。是否需要:

- 定期一致性检查(consolidation 顺带做)
- Agent prompt 告知"有矛盾时偏新"

### Q4: view_turn 使用上限

`view_turn` 返回的 raw turn 可能极大。Agent 反复 recall → context 膨胀。

- 是否限制每 turn 最多 N 次?
- 是否对返回值做截断?(可能损失精度,违反"escape hatch 应给完整 raw"原则)

### Q5: Benchmark suite 用什么任务?

- 现有项目里有合适的 multi-turn 任务可以拿来评测吗?
- 或者要新编 5-10 个标准任务?

### Q6: Tier 3 heuristic `confidence='low'` 在 prefix 怎么标?

```
formatCompactionContext 渲染 low confidence entries 时是否要加 (low confidence) 标注?
agent 看到能否正确使用?
```

### Q7: HITL 中 long pause + 多个 turn 拼装的 extraction

如果 worker 因为 ordering check 一直 defer,等几个 turn 后 prev finally ready:

- backlog 处理顺序是否有保障?
- 是否需要 fast-path "catch up" extraction?

---

## 16. 风险与缓解

| 风险                    | 影响                                       | 缓解                                                        |
| ----------------------- | ------------------------------------------ | ----------------------------------------------------------- |
| **决策质量退化不可测**  | 上线后 silent 退化                         | M0 benchmark + 持续生产监控                                 |
| Extraction LLM cost ↑   | 长会话 compaction 成本上升                 | 主模型 prefix 节省抵消(预计净便宜)                          |
| Heuristic Tier 3 质量差 | 长期 LLM 故障 → 低 confidence entries 累积 | 显式 `confidence='low'`,LLM 恢复后 reclassify               |
| Supersession 漏检       | active 中矛盾 entries                      | consolidation LLM 周期清理                                  |
| view_turn 滥用          | context 膨胀                               | prompt 引导 + 上限(Q4)                                      |
| Worker ordering 失败    | extraction backlog 堆积                    | Job queue grouped sequential + worker check + stuck cleanup |
| Feature flag 切换 risk  | cache miss 集中                            | 双轨期足够长,逐步 rollout                                   |

---

## 17. 决策汇总

### 17.1 形态 / 评估

| 决策点             | V4 选择                                       | 跟 V3 差异           |
| ------------------ | --------------------------------------------- | -------------------- |
| 压缩**目标**       | 保护下游决策质量                              | V3 是保护信息(proxy) |
| 评估方式           | M0 benchmark suite + 验收门槛                 | V3 没有验证闭环      |
| 形态               | 多条 typed entry,append-only                  | V3 是单一 narrative  |
| `approach_failure` | first-class entry type,强制结构               | V3 寄望 prompt       |
| `resource_touched` | first-class entry type                        | V3 散落 narrative    |
| Supersession       | 显式,带 audit                                 | V3 implicit(rewrite) |
| Heuristic Tier 3   | **只 extract 简单类型**,标 `confidence='low'` | V3 全字段兜底        |
| Recall 机制        | **`view_turn` agent 工具**                    | V3 被动 placeholder  |
| R\_{n-1} 保护      | 保留(tactical 关键)                           | 同 V3                |
| S\_{n-5} 保护      | 保留,默认 5,可配                              | 同 V3                |
| Phase 5b 击穿      | 不发 reminder,仅 log.warn + 写 audit          | 同 V3 + audit 表     |
| HITL pause         | inFlightTurn 保留                             | 同 V3                |

### 17.2 存储架构(per-type tables + shared logic)

| 决策点            | V4 选择                                                        | 理由                                                  |
| ----------------- | -------------------------------------------------------------- | ----------------------------------------------------- |
| 数据存储          | per-type 表(`task_compaction` / 未来 `chat_compaction`)        | task 与 chat lifecycle / retention / ID 类型不同      |
| Logic 层          | 跨 type 共享一份                                               | 只依赖接口 `CompactionRepo` 等,不感知底层是哪种 scope |
| 接口              | `CompactionRepo` / `CompactionJobRepo` / `CompactionAuditRepo` | 每个 scope 自实现 3 个 repo,接口稳定                  |
| Audit 表          | **新增 `task_tool_compaction`**                                | 替代之前砍掉的 compaction-audit 子系统,但更轻         |
| Audit 记录策略    | **选择性**:Phase 3 / 5a / 5b / supersession                    | precompact / promote 走日志,不入表                    |
| Audit idempotency | `UNIQUE (task_id, tool_call_id, phase)`                        | 同 tool 同 phase 不重复                               |
| MVP 范围          | **只交付 task 一组表**                                         | chat 在 M6+,M1-M5 不实现                              |

### 17.3 命名

**核心原则 —— compaction 在所有层一致**:DB / TS 类型 /
repo 接口 / 函数 / 字段 / 文件 全用 compaction 前缀;**唯一例外是 LLM 面向的 prompt 文本**(`EXTRACTION_SYSTEM_PROMPT`
里"decision log"是给 LLM 的认知框,改成 "compaction log" 会让 LLM 误以为是压缩存储,损害理解)。

| 决策点                     | V4 选择                                                                                                                          | 理由                                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 主表(数据)                 | **`task_compaction`**                                                                                                            | umbrella 命名 —— schema 是 long-lived API surface,strategy 演化不动表名                        |
| 过程表(extraction job)     | **`task_compaction_log`**                                                                                                        | 同上 prefix,process metadata 也归属 compaction 子系统                                          |
| Audit 表                   | **`task_tool_compaction`**                                                                                                       | tool-scoped 压缩事件审计                                                                       |
| TS 类型                    | **`CompactionEntry`** / **`NewCompactionEntry`** / **`CompactionSupersession`** / **`CompactionJobRow`** / **`CompactionEvent`** | 全 compaction 前缀;表名 ↔ TS 类型一一对应                                                      |
| Repo 接口                  | **`CompactionRepository`** / **`CompactionJobRepository`** / **`CompactionAuditRepository`**                                     | 同上                                                                                           |
| Repo 方法                  | **`findActiveEntries`** / **`appendEntries`** / **`supersedeEntries`** / **`commitExtraction`**                                  | 在 `CompactionRepository` 上下文里 `Entries` 不需要再 `Compaction` 前缀(项目 concise rule)     |
| Repo 文件 / factory        | `task-compaction-repository.ts` / `createTaskCompactionRepository`                                                               | 跟表名走(项目惯例)                                                                             |
| CompactionDeps 字段        | **`compactionRepo`** / **`compactionJobRepo`** / **`compactionAuditRepo`**                                                       | 同上                                                                                           |
| 抽取函数                   | **`extractCompactionEntries`** / **`runCompactionJob`**                                                                          | compaction 命名一致                                                                            |
| Job queue 名               | **`compaction.extract`**                                                                                                         | 跟 `compaction.summary` 同 prefix                                                              |
| Log event 名               | **`compaction.extract_*`**                                                                                                       | 同上 prefix                                                                                    |
| Tool 名                    | **`view_turn`**                                                                                                                  | 对齐 `view_skill`;去 `recall`/`raw` 冗余                                                       |
| Service 方法               | **`getTurnMessages`**                                                                                                            | "raw" 是默认形态,不写在名字里                                                                  |
| 列名(provenance / target)  | **统一 `assistant_id`**                                                                                                          | 表名 + COMMENT 已表意,前缀(`added_at_` / `for_`)只是噪音                                       |
| **唯一保留 "decision" 框** | LLM extraction prompt 文本里"decision log"概念                                                                                   | LLM 认知层:agent 用 entries 做"下一步决策";"compaction log" 会让 LLM 误以为是压缩存储,损害理解 |

### 17.4 数据迁移 / Cleanup

| 决策点        | V4 选择                                                                                                      | 跟 V3 差异                      |
| ------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------- |
| 删除 V2 字段  | `task_message.compaction` / `prevTurn` / `compactBoundary`                                                   | 同 V3                           |
| Phase 4 / 4.5 | 删除                                                                                                         | 同 V3                           |
| 历史数据      | 不迁移,几 turn 自然过渡;`task_tool_compaction` 不回填老数据                                                  | 比 V3 多一项 audit 表说明       |
| Cleanup       | `task_compaction` + `task_tool_compaction` 永久(CASCADE on task delete);`task_compaction_log` 未来可单独 TTL | 同 V3 + 利用三表 lifecycle 解耦 |

---

## 17.5 实施进度(2026-06-05)

| 阶段            | 状态           | 说明                                                                                                                                                      |
| --------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **M1.A-G**      | ✅ 已完成      | 三表 schema + repo 接口 + per-env(PG / SQLite)实现 + composition root 接线 + 命名统一(`Decision*` → `Compaction*`)                                        |
| **M2.A**        | ✅ 已完成      | extractCompactionEntries 三层 fallback(primary / fallback LLM + 限制版 heuristic)+ sanitizeForLLM + supersession ID 防幻觉                                |
| **M2.B + M2.C** | ✅ 已完成      | Server BullMQ worker + Desktop inline worker;共享 `runCompactionJob` body;`commitExtraction` 原子提交(单事务跨 `task_compaction` + `task_compaction_log`) |
| **M0.A**        | ✅ 已完成      | benchmark harness 骨架(types / driver / variants / scoring / CLI)                                                                                         |
| **M3**          | ✅ 已完成      | `buildLoopInputV4`(decision context + R\_{n-1} raw + tail);`formatCompactionContext` 7 个 entry type 渲染;`isCompactionV4Enabled` env flag dispatcher     |
| **M4.A**        | ✅ 已完成      | `view_turn` tool 注册 + toolDeps.compactionRepo 注入(V4-flag gated)+ i18n + 客户端 renderer                                                               |
| **M4.B**        | ✅ 已完成      | S\_{n-5} 配置化(`protectedRecentTools`)+ Phase 5a/5b split(`breached: boolean`)+ drop audit 记录                                                          |
| **M4.C**        | ✅ 已完成      | Phase 3 lazy_compact audit + supersession audit;统一 `recordCompactionAudit` helper                                                                       |
| **M0.B**        | 🟡 scaffolding | driver 通过 `AgentRunner` 接口消费;dry-run 实现可用;real runner 待 case 列表敲定后接 agentLoop                                                            |
| **M5**          | ⏳ 待 baseline | V2 cleanup(删 `task_message.compaction` / `TurnReplacement` / Phase 4-4.5)—— 必须 M0 baseline 跑完 + V4 通过 §12 验收门槛后进                             |

**Open user input**:

1. 8 个 benchmark case 列表(blocker for M0.B real runner)
2. baseline runner 用哪个 tier / model(影响 M0.B real wiring)

---

## 18. Review Checklist

请按这个顺序 review:

1. **真正目标重设**(决策质量 > 信息保留)是否同意?
2. **Decision log 形态 vs rolling narrative** 哪个更对?
3. **7 种 entry type** 够不够、合不合理?
4. **`approach_failure` / `resource_touched` 为 first-class** OK 吗?
5. **`view_turn` 工具**设计 + prompt 引导能让 agent 用得对吗?
6. **M0 benchmark suite** 必须吗?(我倾向必须)
7. **5 个验收门槛**是否合理?数值要调吗?
8. **Heuristic Tier 3 限制覆盖范围**(只 extract resource_touched + 简单)是否激进了?
9. **三表 + per-type 存储 + 共享接口**的边界(§4.6 + §8.2)对吗?MVP 只做 task 是否过于保守?
10. **`task_tool_compaction` 选择性记录**(只 Phase 3/5a/5b/supersession,不记 precompact/promote)信号密度对吗?
11. **统一列名 `assistant_id`**(放弃 `added_at_assistant_id` / `for_assistant_id`)读起来够清晰?
12. **M0-M6 节奏**(MVP ~9 day,chat 留 future)接受吗?
13. **决策汇总表 §17**有跟你认知不符的?

review 完确认后开始 M0 实施。
