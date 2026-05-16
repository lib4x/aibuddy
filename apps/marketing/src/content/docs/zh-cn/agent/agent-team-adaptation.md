---
title: Agent Team 适配落地
description: Agent Team 理论模型在 Zapvol SaaS 系统中的现状、差距、适配决策与落地路径
lang: zh-cn
order: 17
---

## 这份文档的位置

[Agent Team 架构](../concepts/agent-team) 描述了 Agent Team 的**纯理论模型** —— 与具体存储、进程、网络选型无关。

本文回答两个问题：

1. **现状差距**——我们当前的实现(见 [Agent Teams(当前实现)](./agent-team))和理论模型之间隔着哪些具体差距？
2. **适配决策**——把理论落到我们这个具体系统(SaaS web 多租户、PG + Redis + WebSocket)时，做了哪些选型，为什么这样选？

读本文之前请先读 [Agent Team 架构](../concepts/agent-team)，否则后面的"差距"和"适配"无从参照。

---

## 现状一句话

当前实现是**基于 stream 生命周期的协调模型**:

- `team_create` 一次性 spawn 全部 member，每个 member 是一条 AI SDK stream
- Member 在 stream 跑完时退出，进入终态 `done` 或 `failed`,**不能被后续 wake**
- Lead 用 `team_status` long-poll(EventEmitter pubsub + 心跳)阻塞当前 turn 直到 team 状态变化
- `team_task` 是单一 discriminated union 工具，合并 `create / claim / complete` 三个动作
- Member 通信走 `team_message`，投递到 DB 行存储的 inbox,member 在 `prepareStep` 每步消费一次

完整细节见 [Agent Teams(当前实现)](./agent-team)(261 行，描述当前 3 服务 5 工具架构)。

---

## 差距：理论模型 vs 当前实现

按理论的四个原语逐项对照。

### Team

| 维度          | 理论                                 | 现状                              | 差距                           |
| ------------- | ------------------------------------ | --------------------------------- | ------------------------------ |
| 创建语义      | 空 team(只有 Lead 自己)              | 创建 + batch spawn N 个 member    | 把 spawn 从 team_create 拆出来 |
| 添加 member   | `team_member_add` 单次单加，任意时刻 | 必须在 `team_create` 时一次性列全 | 缺少中途加 member 的能力       |
| Dissolve 语义 | 紧急刹车，happy path 不需要          | 同左                              | 一致，语义需要在 prompt 里说清 |

### Member

| 维度        | 理论                                                 | 现状                                                         | 差距                                        |
| ----------- | ---------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------- |
| 生命周期    | spawning → working ⇄ idle → shutdown                 | spawning → idle / working → done / failed                    | **核心差距：没有可被 wake 的 idle 状态**    |
| Stream 模型 | 每个 turn 是新 stream，从持久化重建                  | 一个长 stream 跑到自然结束                                   | wake / cold-restart 路径完全没建            |
| Lead 特殊化 | Lead 只是 `role: "lead"` 的 member，有自己的 mailbox | Lead 没有 mailbox，直接通过 `team_status` long-poll 看 state | Lead 需要从 long-poll 转 mailbox-driven     |
| 完成契约    | turn 自然结束，member 进 idle                        | 必须 `complete_team_task` 否则 task auto-fail                | 契约消失，但 task_complete 仍存在(语义变软) |

### Mailbox

| 维度                 | 理论                                               | 现状                                       | 差距                                              |
| -------------------- | -------------------------------------------------- | ------------------------------------------ | ------------------------------------------------- |
| 存在                 | per-member 持久队列 + kind 分类                    | `team_messages` DB 表 + `prepareStep` 拉取 | 存储已在，但 wake 语义、kind 分类、消费即注入都缺 |
| Wake-triggering kind | `user_message` / `text` / `framework_alert`        | 不区分 kind，统一进 inbox                  | 需要补 kind 字段 + wake 决策逻辑                  |
| 消费方式             | turn 启动时一次性消费，作为 user-role message 注入 | `prepareStep` 每步 reminder 注入           | 消费时机和注入位置不同                            |
| Lead 收件            | Lead 有 mailbox                                    | Lead 没有 mailbox                          | 新增                                              |

### Task

| 维度         | 理论                                                             | 现状                                     | 差距                             |
| ------------ | ---------------------------------------------------------------- | ---------------------------------------- | -------------------------------- |
| 工具组       | 独立 `task_create / task_update / task_complete`                 | `team_task` discriminated union，绑 team | 拆分                             |
| Claim 动作   | 用 `task_update owner` 表达                                      | 独立 `action=claim`                      | 删除 claim 概念                  |
| 跨 team 使用 | task list 可独立于 team                                          | 必须有 team 才能用                       | 解耦                             |
| 依赖图       | 自动推进                                                         | 同左 (`refreshTaskStatuses`)             | 一致                             |
| 自动通知     | `task_complete` 自动写 task_notification 进 owner / Lead mailbox | 不主动通知，Lead 靠 long-poll 看         | 新增 framework 自动 mailbox 写入 |

### Lead-wake 路径

理论里 Lead 通过自己的 mailbox wake；当前**完全没有"Lead 自动 wake"机制** —— Lead 必须在 own turn 内用 `team_status`
long-poll 才能等到事件。

这是差距最大的一处，也是落地优先级最高的一处。

---

## 我们系统的具体适配决策

理论说"member 长生命周期可寻址"，没说怎么实现。这一节列我们在自己 SaaS 环境下做的具体选型，以及为什么。

### 决策 1:Idle member 用"冷启动重建"实现，不挂长进程

**理论选项：** member idle 可以是 (a) OS 进程挂着、(b) stream 退出 + 状态写盘，wake 时按 transcript 重建。

**我们选 (b)。**

**为什么：** SaaS 多租户。一个用户 5 个 team × 5 个 member × 等待几天 =
25 个长 idle 进程。跨用户上千。Node 进程不挂得起。

**实现意图：** Stream 真正退出 → member 状态写 PG (`status: "idle"`) → transcript 写 PG →
wake 时 framework 取 transcript + mailbox 内容，`agent.stream({ messages: [...transcript, <team-mailbox/>, ...] })`
重启。

**成本：** Prompt cache miss。每次 wake 都重新发整个 transcript。Anthropic 的 prompt caching API(5min
TTL)只能 cover 短期连续 wake。长 idle(数小时 / 数天)后的首次 wake 必然 full re-bill。

**这个成本是有意承担的**——是用 LLM 计费换 Node 进程成本控制。规模到一定程度后可能值得做"warm
pool"(常用 team 的 transcript 预热到内存)，但这是 v2 优化，不是 v1。

### 决策 2:Mailbox 存 PG row,wake 信号走 EventEmitter

**理论选项：** mailbox 是持久队列 + wake 触发机制，具体可以是 PG / Redis / SQS / 文件系统 / 等等。

**我们选 PG row + EventEmitter。**

**为什么：**

- PG 行：跟现有 `team_messages` 表同源，事务保证 + 审计回放 + crash 容忍
- EventEmitter：已经有 `team-event-bus.ts` 在做这件事(coordinator 内部的状态变化广播);wake 信号复用同一套
- Redis 在系统里只承担跨进程 ws 广播，不打算扩展成 message broker(避免双数据源)

**Crash 容忍：** 进程重启时扫一次 PG，找 `status = "idle"`
且 mailbox 有未读的 member，补 wake。把"丢 wake 信号"的风险压到零。

**升级路径：** 如果将来发现 wake throughput 顶到 EventEmitter 上限，切到 BullMQ。**对模型语义无影响** ——
mailbox 还是 PG，只是 wake transport 换。

### 决策 3:Wake 起步用同进程 fire-and-forget,worker pool 是后续路径

**理论选项：** wake 触发后启动新 turn，可以 (a) 同进程 `void launchNextTurn()`、(b) 推到独立 worker 池消费。

**我们选 (a)。**

**为什么：**

- 现有 `team-execution.ts` 已经是这个形态(`void runMemberStream()`)，复用 0 成本
- 单实例部署下没意义引入 worker 队列复杂度
- 工具表面 / 模型概念**完全不动**——切到 (b) 是纯实现替换

**何时切 (b):**

- 多实例部署 + 需要平滑限流时
- 单进程 Node event loop 被 LLM stream 拖累到响应延迟可见时

不是现在的优先级。

### 决策 4:`team_status` 砍 long-poll，改 snapshot-only

**理论：** mailbox 模型下 Lead 不需要 block 等。

**实现：** 删除 `waitForChange` / `waitForChangeMs` 参数，删除 EventEmitter 上的 Lead-side
subscribe，删除 SSE 心跳逻辑。整块代码下线。

**回滚成本：** 高——一旦砍了 long-poll，前期靠它的 UI 实时性需要改走 ws-hub
broadcast 路径。这是连锁工作，但符合架构方向。

### 决策 5:Task 工具组在这次改造里一起拆出来

**理论：** task 跟 team 正交，task_create / task_update / task_complete 是独立工具。

**实现：** `team_task` discriminated union 整个删除，拆成三个独立工具。`task_complete` 是有副作用的(自动写 mailbox
notification + 触发依赖图推进)，独立工具让 prompt 描述更明确。

**为什么这次一起做：** mailbox 的 `task_notification` kind 由 `task_complete`
副作用触发，两者语义已经强耦合；拆开做反而要写中间适配层。是 breaking change，反正要改，顺手。

### 决策 6:Coordinator mode gate 推后

**理论：** non-goal 的一部分，不写进 v1。

**我们当前：** team 工具组挂在所有有 team 权限的 tier 上，操作员看到就能用。

**为什么不立刻做 gate:**

- 操作员 persona 是"忙的 B2B operator"，多一个"切换到协调模式"的步骤是摩擦
- 当前用户量级不会因为 team 工具混在普通 chat 工具里产生明显认知负担
- Gate 是 prompt 工程问题，不是架构问题——可以晚做

**何时做：** 工具总数膨胀到普通用户感觉 prompt 噪音明显时。

### 决策 7:Push 通道独立成一条工作线

**理论：** non-goal。

**我们的现状：** `wsHub.sendToUser` 已经有了——能推到该用户的所有活跃 tab。但**操作员关掉浏览器后**,push 就到不了。

**适配路径：**

- v1：利用现有 `wsHub.sendToUser`，只要操作员至少一个 tab 开着就 work。Lead 在 mailbox-driven
  turn 里写对话消息时，**同时**调一次 sendToUser 通知。
- v2：接通浏览器 Push API(关 tab 后能收) / 邮件(完全离线时)。这是独立基础设施，跟 team 模型解耦。

**为什么 v2 不阻塞 v1:**
场景 3(六周寻访)的核心价值是 Sourcer 工作不中断 + 操作员**回来后**能看到完整进度。这一条 v1 就成立。v2 是把"延迟感知"压到秒级而非分钟级，是优化不是阻塞。

### 决策 8:SLA 触发器是新基础设施

**理论：** non-goal。

**实现路径：** 一个后台周期 job(BullMQ repeatable / cron)，扫 `tasks` 表里
`in_progress AND updated_at < now() - sla_threshold` 的行,把对应记录写成 `framework_alert` 进 Lead.mailbox,触发 wake。

**为什么是新基础设施:** 我们今天没有 cron-style 后台 job 框架。BullMQ 已经在系统里(看 `apps/server/src/lib/`),repeatable
job 直接用就行,但**SLA 规则配置 / SLA 阈值动态化 / 多 team 共享 cron** 这些需要单独想。

这条**不阻塞场景 3** —— 场景 3 没有 SLA 概念,只有 push。但**会阻塞场景 4**
—— 入职批次的"72 小时没签就提醒"是它的核心价值。

---

## 落地路径

按"做完之后场景 3、4 端到端可用"的最小集合排:

### Phase 1 — Member 改成 idle-not-done

最大的概念变化。涉及:

- Member status 状态机扩 `idle` / `shutdown`,删 `done`
- `runMemberStream` 自然结束时不退出 reconciler、而进 idle 写盘
- Lead 中途想 follow-up 用新增 `team_member_add` ... 等等不对,follow-up 是给已有 member 发消息,这条要走 send_message

具体改动文件:

- `packages/backend/src/services/team-coordinator.ts` —— status 状态机
- `packages/backend/src/services/team-execution.ts` —— stream 结束不立即 reconcile,改成"完成 task 后进 idle"
- `packages/backend/src/agent/prompts/team-member-prompt.ts` —— 删除"必须 complete 否则 fail"的契约措辞
- `packages/common/src/types/team.ts` —— status 枚举

### Phase 2 — Mailbox + wake 路径

新增 mailbox 表(或扩展 `team_messages`),加 `kind` 字段,实现 wake 决策、turn 启动时消费 + 注入。

- 扩 `team_messages` schema:加 `kind`、`consumed_at`
- 新增 mailbox 写入入口(`coordinator.writeToMailbox(...)`)集中处理 wake 决策
- `team-execution.ts`:turn 启动时调 `consumeUnread(memberId)`,把内容包装成 `<team-mailbox/>` 注入第一条 user message
- `team-execution.ts`:turn 自然结束时 re-check unread，有就立刻 continueTurn

### Phase 3 — Lead 有 mailbox + 砍 long-poll

- Lead 在 `team_create` 时也 spawn 为一个 member row(`role: "lead"`)，有 mailbox
- 删除 `team_status` 的 long-poll 分支
- 删除 `team-event-bus.ts` 里 Lead-side 的 subscribe
- 用户对话消息进入 Lead mailbox 作为 `user_message` kind
- 用户消息到达时若 Lead working，触发 abort + restart

这一步要跟 chat 系统集成方式协调 —— "Lead 是 member，有 mailbox" 跟 chat
session 把 message 写哪儿要对齐。这一步**牵涉 ws-service / chat-execution-service**，跨服务改动。

### Phase 4 — task\_\* 拆出来

- 新增 `task_create` / `task_update` / `task_complete` 工具
- 旧 `team_task` 工具保留兼容期，prompt 里标 deprecated
- `task_complete` 加 framework 副作用：写 task_notification 进 owner / Lead mailbox

### Phase 5 — 新增 `team_member_add` / `team_member_shutdown`

- `team_create` 收窄成"只创空 team"
- 新增 `team_member_add` 单次 spawn
- 新增 `team_member_shutdown` 走 cooperative 协议(写 `shutdown_request` kind 消息，member 决定 approve/reject)

### Phase 6 — SLA / push v2(独立工作线)

不阻塞 Phase 1-5。看场景 4 的优先级再排。

---

## 落地阶段中的兼容策略

每个 Phase 都是 breaking change，但**外部 API 不变**(用户感知的对话行为不变)，所以可以渐进：

- Phase 1-2 是内部重构，从用户视角行为基本一致(但能力增强：member 可被 follow-up)
- Phase 3 是核心改造，Lead 行为变化最大 —— 需要做一轮端到端回归
- Phase 4 是 tool surface 变化，prompt 工程 + 一段时间双工具并存
- Phase 5 是 tool surface 进一步变化，跟 4 类似

**没有"all-or-nothing 切换"**——每个 Phase 完成都让系统能力净增，不引入劣化。

---

## 与现有 Agent Teams 实现文档的关系

[Agent Teams(当前实现)](./agent-team) 描述**当前实现**(spawn-everything-upfront + stream-to-done + long-poll)。

**当前不动它**——它是 Phase 1 开始之前的快照，有审计 / 学习价值。

每个 Phase 完成之后，在该文档里加一节 "Phase N changelog"，标记哪些原文段落已经失效、新机制见哪份文档。**Phase
5 完成之后**，把整篇 [Agent Teams(当前实现)](./agent-team) 重写成新形态的实现描述，旧文档归档到
`agent/_history/agent-team-v1.md`。

---

## 当前阶段

(对应代码状态可能滞后于本节描述；请以 git log 为准。)

我们处于 **Phase 0**：理论模型刚定稿([Agent Team 架构](../concepts/agent-team)),Phase 1 实施未开始。

下一步是评估 Phase 1 的实施复杂度，确认资源后开始改动 `team-coordinator.ts` 的 status 状态机。
