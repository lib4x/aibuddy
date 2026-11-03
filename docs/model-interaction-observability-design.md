# 模型交互统一可观测层 —— 设计(沉淀)

> 把"每一次和模型的交互都要被记录/计量/计费"这件事一次性做对。核心认知:**记账写在调用方,必然结构性遗漏** —— 今天用量只在
> `task-runner` / `run-chat-turn`
> 两处手写记录,压缩、记忆、标题、知识库、workbench 起草、nudge等 8+ 处一次性模型调用全部漏记。解法不是"再补几处",而是把记账**下沉到唯一必经的边界**,汇入**单一事件**,由
> **可插拔消费者**派生一切,并把**计量(记全部)**与**计费(收子集)**彻底拆开。本文是该能力的单一事实源。
>
> 关联:`docs/adr/0001-observability-otel-traces-to-grafana.md`(运维 lane,OTel 链路追踪)—— 本文是**产品 lane**
> (落库,用于统计/成本/计费),两条 lane 互补,不重叠。

---

## 0. 一句话结论

所有模型调用只经过两条必经之路(`@aibuddy/ai` 的一次性调用 + `agent-loop`
的流式引擎);在这**两个边界**各埋一次点, 产出**同一个 `ModelInteraction`
事件**,扇出给**可插拔的 sink**。**计量**记 100%,**计费**是计量之上的 policy。未来任何"每次模型调用都要 X"的需求,都退化为"加一个 sink
/ 加一条查询",而不是改 N 个调用点。

---

## 1. 问题:记账写在调用方 → 结构性遗漏

系统里模型调用分**两个家族**:

**家族 A —— Agent 引擎(流式、多步)**:`agent-loop`,被 tasks / chat / teams / 子 agent 复用。用量经 `StepUsageData`
(`onStepEnd`)采集,并在 `task-runner`、`run-chat-turn` 两处 `creditService.consume` 计费。这部分是健康的。

**家族 B —— 经 `@aibuddy/ai` 的一次性调用**:每个都返回 `usage`,而**调用方全部丢弃**:

| 调用方                                              | source              | 今天计量? |
| --------------------------------------------------- | ------------------- | --------- |
| `title-service`                                     | 标题生成            | ❌        |
| `memory-extraction` / `memory-recall`               | 后台记忆            | ❌        |
| **`compaction` reducers / evaluate**                | 上下文压缩          | ❌        |
| `knowledge-service` / `knowledge-summarizer`        | 知识库导入/摘要     | ❌        |
| `talent-portrait-service` / `dossier-draft-service` | workbench 富化/起草 | ❌        |
| `nudge-execution-service`                           | 主动提醒            | ❌        |
| `ai-service`(prompt-eval / 通用)/ career-match      | 杂项                | ❌        |

**病根**:用量由"谁记得谁记"。默认是"忘记"。每新增一个模型调用方,就多一次遗漏机会 —— 这是**结构性**缺陷, 不是零星 bug。上面 8+ 处已经证明了这一点。

---

## 2. 三个不变量(整个设计的骨架)

**① 唯一边界(chokepoint)** —— 埋点只在两处:`@aibuddy/ai` 的 `aiGenerate*`/`aiStream*`,与 `agent-loop`
的step 钩子。用现有"禁止直接 import `@ai-sdk` 做生成"的规则 + lint 守住,谁也绕不过去。

**② 唯一事件(`ModelInteraction`)**
—— 不为 token 单设数据流。设计**一个足够完整的领域事件**,让所有关心"模型调用"的需求都从它派生。字段是**已知需求的并集**,不臆造(见 §3)。

**③ 可插拔消费者(sink registry)** —— 边界
`emit(event)`,事件扇出给已注册的 sink。**新增能力 = 注册一个新 sink, 零改调用方、零改边界。**
现在只注册两个:`model_usage` 追加表 + 计费 policy。

---

## 3. `ModelInteraction` 事件设计

每个字段都对应**至少一个真实/明确的近期需求**,没有为想象力买单:

```ts
type UsageSource =
  | "task"
  | "chat"
  | "team"
  | "subagent" // 家族 A
  | "title"
  | "memory"
  | "compaction" // 家族 B(系统开销为主)
  | "knowledge"
  | "workbench_portrait"
  | "workbench_draft"
  | "nudge"
  | "eval"
  | "unknown"; // 兜底,会"响铃"(§9)

interface UsageContext {
  userId?: string;
  source: UsageSource;
  taskId?: string;
  conversationId?: string;
  requestId: string; // 幂等键
}

interface ModelInteraction {
  // 归属(谁/为什么)—— 审计、按用户/功能归因
  context: UsageContext;
  // 目标(用什么模型)—— 按模型成本、迁移、BYOK 切分
  provider: string;
  modelId: string;
  byok: boolean;
  // 用量(全维度)—— 统计/热力图/成本
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    reasoningTokens?: number;
  };
  // 结果(成败)—— 错误率/SLO、重试可观测
  outcome: "ok" | "error" | "aborted";
  errorKind?: string;
  retries?: number;
  // 时延 —— 延迟 SLO、慢调用排查
  startedAt: number; // epoch ms
  durationMs: number;
  ttftMs?: number; // 流式首字延迟
  // 计费(policy 的输出,可空)—— 与计量解耦
  billable?: boolean;
  creditsCharged?: number;
}
```

| 字段                           | 服务于的需求                                                    |
| ------------------------------ | --------------------------------------------------------------- |
| `context.userId/source/taskId` | 归属、按用户/功能归因、审计                                     |
| `provider/modelId/byok`        | 按模型算成本、provider 迁移、BYOK 不计平台额度                  |
| `usage.*`(分列)                | Token 活动图、峰值、成本(input/output/cache/reasoning 分开定价) |
| `outcome/errorKind/retries`    | 错误率、重试可观测、SLO                                         |
| `startedAt/durationMs/ttftMs`  | 延迟 SLO、慢调用排查                                            |
| `billable/creditsCharged`      | 计费与计量解耦(见 §4)                                           |

---

## 4. 计量 vs 计费 —— 必须拆开

今天二者混在一起(唯一记录就是 `consume`),所以不计费的调用等于不可见。拆开:

|        | 计量 Metering                         | 计费 Billing                                    |
| ------ | ------------------------------------- | ----------------------------------------------- |
| 记什么 | **100%** 全部模型调用                 | 计量流里**可计费的子集**                        |
| 目的   | Token 活动图 / 成本 / 查漏 / 审计     | 扣 credits                                      |
| 覆盖   | task/chat/压缩/记忆/标题/知识库… 全部 | 目前 task + chat;压缩/标题/记忆归"系统开销"另议 |
| 位置   | 边界无条件 `emit`                     | 计量流上的一个 sink(policy)                     |

"压缩要不要计费"这种问题,从此只在**一个 policy** 里回答;而统计/审计永远完整,与计费口径无关。

**默认计费策略(可在 policy 一处调整)**:

- 计费:`task`、`chat`、`team`、`subagent`(用户直接触发的产出)
- 仅计量不计费:`compaction`、`title`、`memory`(我们为体验/省 context 付出的系统开销)
- 逐 source 决定:`knowledge` / `workbench_*` / `nudge`(看是否算作用户可见产出)

---

## 5. 架构与数据流

```
                       ┌─────────────────────────────────────────┐
   一次性调用 ─────────►│  @aibuddy/ai  aiGenerate*/aiStream*       │
   (title/memory/       │    finally: emitModelUsage(event)         │──┐
    compaction/kb/…)    └─────────────────────────────────────────┘  │
                                                                      ▼
   Agent 引擎 ──────────► agent-loop onStepEnd ── StepUsageData ──► emitModelUsage(event)
   (task/chat/team/sub)                                               │
                                                                      ▼
                                                     ┌───────────────────────────┐
                                                     │  UsageSink registry(扇出)  │
                                                     └───────────────────────────┘
                                                        │                    │
                                          ┌─────────────▼──────┐   ┌─────────▼───────────┐
                                          │ model_usage 追加表  │   │ 计费 policy → consume│
                                          │ (统计/热力图/成本)  │   │ (可计费 source, 幂等) │
                                          └────────────────────┘   └─────────────────────┘
```

**端口落位(顺着现有 DAG,不新增反向依赖)**:

- `ModelInteraction` / `UsageContext` / `UsageSink` / ALS / `setUsageSink` / `emitModelUsage` 全部放在**最底层
  `@aibuddy/ai`**(叶子,deps 仅 common/errors/logger)。这样 `@aibuddy/ai` 自身和 core 的 `agent-loop`
  都能 import, 无反向边。
- 采用与 `@aibuddy/logger` 的 `setLogger/getLogger` **相同的 ambient 安装模式**:进程在组合根一次性
  `setUsageSink(sink)`;未安装时默认 no-op,零成本。
- sink 的**实现**(写 `model_usage` 表、计费 policy)留在 host(server /
  desktop),在组合根注入 —— 与项目其他 port/DIP 一致。

---

## 6. 上下文注入(ALS)—— 关键在补齐 worker

调用方**不手动线程** `userId/source`,靠 `AsyncLocalStorage` 环境注入;`@aibuddy/ai` 读环境,允许**每调用显式覆盖**
(如压缩:`source=compaction`,`userId/taskId` 从环境继承)。

**入口清单(每个入口建立一次上下文)**:

| 入口                      | 现状                                             | 动作                                        |
| ------------------------- | ------------------------------------------------ | ------------------------------------------- |
| HTTP 请求                 | 已有 `packages/http/src/request-context.ts`(ALS) | 扩展为携带 `{userId, source}`               |
| **worker / job handler**  | **不在 HTTP 的 ALS 里** —— 记忆/压缩/nudge 跑这  | **补**:job 包一层 `runWithUsageContext`     |
| task-run / chat-turn 启动 | —                                                | 建立 `source=task/chat` + `taskId/convId`   |
| 子 agent 启动             | —                                                | 覆盖 `source=subagent`,继承 `userId/taskId` |
| 压缩内部调用              | —                                                | 覆盖 `source=compaction`,继承其余           |

> **最大坑**:worker 进程不经过 HTTP 中间件。若不在 job handler 建立上下文,记忆/压缩/nudge 会记成 `unknown`
> —— 好在 §9 的"响铃"会让它变成可追的数据,而不是无声漏记。

---

## 7. 消费者:现在两个,未来零改管道

| 未来可能的需求                     | 落在哪                            | 动调用方/管道? |
| ---------------------------------- | --------------------------------- | -------------- |
| Token 活动热力图 / 峰值 / 连续天数 | `model_usage` 按天聚合            | 否,只查询      |
| 按模型 / 按功能(source)算成本      | 同表 + 定价表 join                | 否,只查询      |
| "哪个功能最烧钱"                   | 按 `source` 分组                  | 否             |
| 限流 / 配额                        | 新增一个 sink(读事件流计数)       | 否,加 sink     |
| 延迟 SLO / 错误率                  | `outcome`+`durationMs` 已在事件里 | 否             |
| 审计 / 合规                        | 事件即审计记录                    | 否             |
| provider 迁移 / BYOK 成本切分      | `provider`/`byok` 已在事件里      | 否             |
| 计费规则调整                       | 计费 policy 一处                  | 否             |

这张表就是"避免以后还有类似需求"的证明:未来的活儿几乎都退化成"加一个 sink"或"多一条 SQL"。

---

## 8. 边界情况(先定,免得返工)

- **重试**:`withProviderRetry` 只在**最终**结果 `emit` 一次,`retries` 记次数,别把每次重试都算进去。
- **流式中断 / 报错**:取 SDK `onFinish`/`onError` 上报的**部分** usage;`outcome=aborted/error`。
- **BYOK(`providerKey`)**:照样计量,`byok=true`,计费 policy 跳过平台额度。
- **desktop**:无 credits —— 计量照常(本地 sink / `task_message.totalUsage`),计费 policy 为 no-op;天然 web 优先。
- **幂等**:`requestId` 每调用唯一;计费 sink 用它去重(兼容/取代现有 `referenceId = {taskId}:{messageId}`)。
- **绝不抛进模型路径**:`emitModelUsage` 内部 `try/catch`,sink 故障不能影响主调用。

---

## 9. 护栏(否则底座会慢慢烂掉)

1. **`source` 强枚举 + `unknown` 响铃**:缺归属的事件**照记** + `warn`
   日志 + 看板放"未归属用量"指标。将来再漏一处,它是**一条能追的数据**,不是无声的 0。**这是防"统一遗漏"的核心机关。**
2. **新增调用方的契约**:唯一要求是"声明 `source`",其余(用量/时延/成败/计费)全自动。契约越小越不会被绕过。
3. **lint / grep 测试**:守住"禁止直接 import `@ai-sdk` 做生成"的 chokepoint。
4. **启动 / 单测断言**:断言 worker 路径已建立上下文(否则整类后台调用会退化为 `unknown`)。

---

## 10. `model_usage` 表结构(计量 sink)

追加型(append-only),server(PG)先行;desktop 可后补或用 `task_message.totalUsage` 降级。

```
model_usage (
  id            uuid pk,
  request_id    text unique,        -- 幂等
  user_id       text null,          -- null = 未归属(响铃)
  source        varchar,            -- UsageSource
  task_id       uuid null,
  conversation_id uuid null,
  provider      varchar,
  model_id      varchar,
  byok          boolean,
  input_tokens  integer,
  output_tokens integer,
  total_tokens  integer,
  cache_read_tokens     integer null,
  cache_write_tokens    integer null,
  reasoning_tokens      integer null,
  outcome       varchar,            -- ok | error | aborted
  error_kind    varchar null,
  duration_ms   integer,
  created_at    timestamptz default now(),
  index (user_id, created_at),      -- 热力图 / 用户聚合
  index (source, created_at),       -- 按功能成本
  index (task_id)
)
```

> 规模优化(**以后再说**):量大时加 `usage_daily(user_id, day, tokens, credits)`
> 增量汇总(在计量 sink 里更新), 让热力图/连续天数从 O(365) 行读出。**v1 用按天 `GROUP BY` 即可**,别提前造。

---

## 11. 分阶段落地

- **阶段 1 —— 只做计量,不动计费**:在 `@aibuddy/ai` 建缝(事件/端口/ALS/ambient sink)+ 两个 seam `emit` + `model_usage`
  sink。上线即所有漏点现形,**Token 看板拿到真实且完整数据**。不改任何计费行为,风险最低。
- **阶段 2 —— 计费改为派生**:把 `task-runner` / `run-chat-turn` 两处 `consume` 换成"计费 policy 消费事件流"
  (task+chat 可计费)。行为保持不变,只换数据来源。
- **阶段 3 —— 定开销策略**:压缩/标题/记忆 只计量还是也计费,在 policy 一处决定。

---

## 12. 明确不做(守住"不过度设计")

现在**不**建:限流器、配额引擎、完整定价体系、A/B 评测框架、`usage_daily`
汇总表。它们都只是"以后注册的一个sink"或"一条查询"。我们只保证**事件形状足够**承载它们,**不预先造它们的机器**。这符合项目"恰当抽象、least
code、不臆造机制"的核心要求 —— 泛化只投在**那条缝和那个事件**上(已有 ≥2 个真实消费者 + 明确的近期需求),其余按需增量。

---

## 13. 更根上的原则(团队约定)

这次的病根是:**把横切关注点(cross-cutting concern)写进了业务调用方。**
记账如此,以后的限流、审计、追踪也会重蹈覆辙。固化成约定:

> **横切关注点一律在边界用事件表达,绝不写进业务调用方。**

模型调用的边界就是 `@aibuddy/ai` + `agent-loop`;事件就是
`ModelInteraction`。以后任何"每次模型调用都要 X", 答案永远是"加一个 sink",而不是"改 N 个调用点"。

---

## 14. Phase 2 —— 计费从"扁平口径"派生为"按模型真实成本"(决策已定)

**产品决策(已拍板)**:① 计费口径从 `tokens/1000` 切到**按模型真实成本**(用 `model` 定价表 + `computeCost`); ②
`credits = ceil(turnCost / CREDIT_VALUE)`,`CREDIT_VALUE` = 一个 credit 值多少钱(与 model 表定价同币种,需运营设定);
③ 额度绑定**保持入口拦截**(不加运行中熔断)。

**两条铁律**:

- **聚合单位 = turn,不是逐事件**:`ceil` 对一个 turn 的总成本取一次。逐 `ModelInteraction`
  取整会把多步小请求放大成数倍 credits。所以"派生"= 用同一套
  `computeCost` + 按模型定价,**仍在 turn 边界扣**,不是 model_usage 流消费者 (那有 flush 顺序竞态 + 异步延迟)。
- **替换,不叠加 + feature flag**:现有 3 处 consume(task/chat/team)整体切到成本口径,不能并存(否则双倍扣费)。切换用
  `BILLING_MODE`(默认 `flat`)灰度,验证后按环境翻开,可秒回滚。

**关键工程事实**:task/chat 的**主 turn 只用一个执行模型** → 主 turn 成本 =
`computeCost(聚合usage, 该模型定价)`; 只有 task 的**子 agent**可能是别的模型,按 `agent_execution.modelId`
逐个加。所以每个扣费点只需:**主模型 id + 聚合 usage + 子 agent 列表**,无需逐步逐模型。`ResolvedModel`
不带定价,需按 slug 查 `model` 表(`getSysModelBySlug`)。

**已落地(Phase 2a 基础,附加式、编译通过、默认零行为变化)**:

- `creditsForCost(cost, creditValue)`(`@aibuddy/common/ai/cost.ts`,纯函数,先聚合后取整)。
- `CreditRepository.consumeCredits(userId, taskId, messageId, credits, description)` + `CreditService.consumeCredits`
  —— 扣**预先算好的 credits**,复用与 `consume` 完全相同的幂等(ledger-first + `referenceId={taskId}:{messageId}`
  - `GREATEST(...,0)`)。server/desktop 两个 repo 都实现(desktop 为 stub)。server
    repo 把 consume/consumeCredits 的扣减核心抽成共享 `deduct()`。
- `apps/server/src/lib/billing-config.ts`:`BILLING_MODE`(默认 flat)+ `CREDIT_VALUE`(默认 0.01,**须按定价调**)。
- `apps/server/src/services/billing-service.ts`:`createBillingService({credit, modelService, creditValue})` 的
  `chargeUsage(userId, taskId, messageId, BillableModelUsage[])` —— 按 slug 查定价(带缓存,未知模型跳过并 warn)→
  `computeCost` 求和 → `creditsForCost` → `consumeCredits`。

**Phase 2b — task 路径已接线(flag 门控,需运营先设 `CREDIT_VALUE` 再验证)**:

- `TaskTurnFinalizedInfo` 新增 `mainUsage`(本轮 `stepUsages` 按模型聚合的
  `{modelId,input,output,cacheRead,cacheWrite}[]`, 天然 per-round);run-task-turn 的 `aggregateRoundUsage(stepUsages)`
  填。
- `task-runner.onFinalized`:`BILLING_MODE=cost` 时 `entries = [...mainUsage, ...子agent(from subagentExecs)]` → **内联**
  `void billingService.chargeUsage(userId, taskId, refKey, entries)`(fire-and-forget,同 chat 的 consumeCredit); 否则走原 flat
  consume job。`refKey` 沿用 per-round 键。
- `billingService` 经 `buildTaskRunDeps`
  注入(`createBillingService({credit, modelService, creditValue:CREDIT_VALUE})`), 不再是 dead code。

**Phase 2b — chat + team 也已接线(三处齐了,flag 门控)**:

- 共享
  `aggregateUsageByModel(stepUsages) → ModelUsageSlice[]`(`core/services/agent/billing-usage.ts`,task+chat 复用; 从 core
  barrel 导出)。
- **chat**:`RunChatTurnDeps` 加可选 `chargeUsage?`;`finalize` 优先 `chargeUsage(聚合 session.stepUsages)`,否则flat
  `consumeCredit`。chat-orchestrator 按 `BILLING_MODE` 只注入其一。chat 每轮独立 message,无需 per-round 键。
- **team**:`TeamExecutionDeps` 加可选 `chargeUsage?`;成员单模型 → 从 `totalUsage` + `rt.def.model.id` 造一条
  `ModelUsageSlice` 走 `chargeMemberMessage`(cost→chargeUsage / flat→consume)。server team-wiring 按 mode 注入。
- desktop 不注入 `chargeUsage`(可选)→ 维持 flat/stub,不受影响。

**遗留**:BYOK 模型不在平台 catalog → `chargeUsage` 跳过其成本(warn)。上线前运营设
`CREDIT_VALUE`,staging 验证 (`BILLING_MODE=cost` + `BILLING_PER_ROUND=true`)再翻生产。

**遗留**:BYOK 模型不在平台 catalog → `chargeUsage` 跳过其成本(warn);若要对 BYOK 计费需另接定价来源。

### 14b. HITL 欠费漏洞 + per-round 计费键(已修 task 路径,flag 门控)

**漏洞(现有扁平口径就有,非本次引入)**:计费幂等键是 `{taskId}:{messageId}`,而**一个 turn 含 HITL 时, 恢复复用同一
`messageId`**。所以:HITL 暂停时 `onFinalized` 扣了"问用户之前"那一轮(round0);用户回答后恢复,`onFinalized` 再次触发,但
`consume` 撞到已存在的 `referenceId` → `onConflictDoNothing` **空操作** →
**"回答之后"的续跑 token(往往是大头)全部免费**。多次 HITL 则只有第 1 轮被扣。是**欠扣**(平台漏收),不是双扣。两条链路都中招:任务 job
dedup 键 `credit:{taskId}:{messageId}` 也会 dedup 掉第 2 轮的 job。

**修复(`BILLING_PER_ROUND`,默认 OFF=现状,验证后翻开)**:每一轮扣**自己的 delta**、键**加上累计 token**:

- `chargeTokens = cumulativeTokens − priorTokens`(本轮主 token;`priorTokens`
  = 恢复时上一版 message 的累计, 首轮为 0),`refKey = {messageId}:{cumulativeTokens}`,jobId 同样带
  `:{cumulativeTokens}`。
- 于是 round0 键 `…:CA`、round1 键 `…:CA+CB` → 各扣一次;job 重试同键 → 幂等不重复。子 agent 天然 per-round (每次
  `runAgentLoop` 新建 context)。OFF 时 `refKey=messageId`、`chargeTokens=cumulative` → 与旧行为逐字节一致。
- 落点:`TaskTurnFinalizedInfo` 新增 `priorTokens`(run-task-turn 从 `oldAssistantMessage.metadata.totalUsage` 取);
  `task-runner.onFinalized` 按 flag 算 delta + per-round 键;`BILLING_PER_ROUND` 在 `billing-config.ts`。

**chat 已核实无此漏洞(无需修)**:chat 与 task 架构不同 —— HITL 回答走 `submitToolOutput` 就地把 M1 的工具结果补成
`output-available`,随后 `runChatAgent()` **不传 messageId** → `createAgentMessage()`
**新建 M2(全新 id)**。于是问前(M1)/答后(M2)是两条独立消息、两个独立 `{convId}:{id}` 键,**各扣一次**;且
`session.stepUsages` 每轮全新(不累计),天然只算本轮。所以 chat 本就正确 —— 漏洞是 task 特有的"恢复复用同一条 assistant
message"。

**cost 切换(2b)**:仍复用 task 的 per-round 键思路;chat 侧因每轮已是独立消息,直接按 message 计费即可。
