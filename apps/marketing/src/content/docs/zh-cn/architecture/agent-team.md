---
title: Agent Teams
description: 多代理协作 — 共享任务列表、成员间消息通信与实时 Team Card UI
lang: zh-cn
order: 15
---

## Agent Team 解决什么问题？

现有的 `task`
工具生成**一次性 subagent**：接收 prompt、隔离工作、交付产物、结束。没有协调，没有通信，没有共享状态。这对独立子任务有效，但当工作需要**多个代理协作**时就不够用了——共享发现、排序依赖任务、或根据其他成员的发现调整策略。

Agent Team 引入了**持久化、协调的多代理会话**：Lead
Agent 生成专门化的成员，它们并行工作、通过消息通信、并在带有依赖解析的共享任务列表中推进。

### 何时使用

| 场景                 | 方式                    |
| -------------------- | ----------------------- |
| 快速的一次性生成     | `task` 工具（subagent） |
| 独立的研究或分析     | `task` 工具（subagent） |
| 跨多个模块的代码审查 | Agent Team              |
| 有顺序阶段的复杂项目 | Agent Team              |

---

## 架构概览

![Agent Team 架构](/docs/images/agent-team-architecture_zh.svg)

Agent Team **在现有 `TaskOrchestrator` 流程内运行**——没有独立的 orchestrator。Setup 阶段 `setupTeamForLead()`
将团队服务注册到进程级 `team-registry`（幂等），并把 Lead context 标记为
`ctx.team = {}`；团队工具随后在标准 agent 循环内与 `filesystem`、`execute` 等一起工作，需要服务时通过
`getTeamServices()` 在使用点查找。若 `"team"` 不在agent 的工具列表中，setup 被跳过——零开销。

### 三个服务

**TeamCoordinator** — 大脑。管理团队生命周期、解析任务依赖、路由成员间消息。底层由 `TeamRepository`
支撑（Server 用 PG，测试用内存实现）。当一个任务完成时，coordinator 自动解除下游任务的阻塞。

**TeamExecutionService** — 肌肉。启动和管理并发的成员 agent stream。每个成员获得独立的 `ZapvolContext` + 隔离沙箱、
`TEAM_MEMBER_PROMPT`，以及一个 `prepareStep` 钩子——在每次 LLM 调用前注入待处理消息。通过 `AbortController`
追踪每个成员以支持解散时优雅关闭。

**team.tool.ts** — 接口。7 个 AI SDK 工具封装，桥接 LLM 调用与 coordinator / execution
service。暴露的工具集取决于调用者身份：Lead 获得 5 个工具（`spawn_team`、`create_team_task`、`team_status`、`dissolve_team`、`send_team_message`）；成员获得 3 个工具（`claim_task`、`complete_team_task`、`send_team_message`）。

---

## 端到端流程：一个具体场景

![Agent Team 生命周期](/docs/images/agent-team-lifecycle_zh.svg)

> **用户消息**："审查我们 auth 模块的安全性、性能和测试覆盖率。"

**主 agent**——就是处理每条用户消息的那个 agent——收到这条请求。如果 tier 启用了
`"team"`，主 agent 的工具集中会包含团队工具，和 `read_file`、`execute`
等并列。主 agent 阅读请求后判断需要三个专家并行工作，**自主决定**调用 `spawn_team`。从这一刻起，主 agent 充当团队的
**Lead** 角色——不是新创建的实体，只是同一个 agent 多了一个角色。

### ① 生成 — Lead 创建团队

Lead 调用 `spawn_team`，传入三个成员定义：

```
spawn_team({
  name: "Auth 模块审查",
  members: [
    { name: "SecurityReviewer", agentType: "code-reviewer", initialPrompt: "审查 auth 模块的安全漏洞..." },
    { name: "PerfAnalyzer",     agentType: "code-reviewer", initialPrompt: "分析 auth 端点的性能瓶颈..." },
    { name: "TestReviewer",     agentType: "code-reviewer", initialPrompt: "审计 auth 模块的测试覆盖率..." }
  ]
})
```

幕后：coordinator 在数据库创建团队记录、注册每个成员，execution
service 启动三个**并发 agent 流**——每个成员有独立的隔离沙箱（`.team/{teamId}/{name}/`）、独立的
`TEAM_MEMBER_PROMPT`，以及只有 3 个工具（`claim_task`、
`complete_team_task`、`send_team_message`）。成员不能与用户交互、不能生成 subagent、不能创建团队——它们是受限的执行者。

此时，用户的聊天界面出现**Team Card**，显示团队状态。

### ② 分配 — Lead 创建带依赖的任务

Lead 接着为共享任务列表创建任务：

```
create_team_task({ title: "梳理 auth 端点", description: "..." })                                  → 任务 A（可认领）
create_team_task({ title: "静态安全扫描", description: "...", dependencies: [A] })                   → 任务 B（被 A 阻塞）
create_team_task({ title: "热路径性能分析", description: "...", dependencies: [A] })                  → 任务 C（被 A 阻塞）
create_team_task({ title: "检查测试覆盖率", description: "..." })                                   → 任务 D（可认领）
create_team_task({ title: "撰写汇总报告", description: "...", dependencies: [B, C, D] })             → 任务 E（被 B,C,D 阻塞）
```

任务 A 和 D 立即**可认领**（无依赖）。任务 B、C、E 处于**阻塞**状态，等待依赖完成。Coordinator 自动解析——当 A 完成后，B 和 C 变为可认领；当 B、C、D 都完成后，E 变为可认领。

### ③ 工作 — 成员自主认领和执行

成员不需要等待指令——它们自主工作。每次 LLM 调用前，`prepareStep` 钩子检查 coordinator：

- **新消息**（来自 Lead 或其他成员）→ 注入为 `<system-reminder>`
- **新增可认领任务** → 列出供成员选择

一个典型的成员工作流：

1. SecurityReviewer 看到任务 A 可认领 → 调用 `claim_task(A)` → 阅读 auth 代码 → 调用 `complete_team_task(A)`
2. 任务 A 完成 → coordinator 自动解除任务 B 和 C 的阻塞
3. SecurityReviewer 看到任务 B 现在可认领 → 认领 → 运行安全扫描 → 完成
4. 同时，PerfAnalyzer 认领了任务 C，TestReviewer 认领了任务 D——三者并行工作
5. SecurityReviewer 发现了 token 泄露 → 调用
   `send_team_message({ to: "broadcast", content: "在 /auth/callback 发现暴露的 refresh token" })`
6. 其他成员在下一次 `prepareStep` 中收到此消息，相应调整工作

### ④ 监控 — Lead 检查进度

成员工作期间，Lead 定期调用 `team_status` 获取结构化数据：

```json
{
  "members": [
    { "name": "SecurityReviewer", "status": "running" },
    { "name": "PerfAnalyzer", "status": "running" },
    { "name": "TestReviewer", "status": "completed" }
  ],
  "tasks": [
    { "title": "梳理 auth 端点", "status": "completed" },
    { "title": "静态安全扫描", "status": "in_progress" },
    { "title": "热路径性能分析", "status": "completed" },
    { "title": "检查测试覆盖率", "status": "completed" },
    { "title": "撰写汇总报告", "status": "blocked" }
  ],
  "pendingMessages": 1
}
```

如果某人卡住了，Lead 通过 `send_team_message` 发送指导。Team Card通过 `TOOL_STREAM`
事件实时更新——用户无需等待 Lead开口就能看到进展。

### ⑤ 综合 — Lead 产出最终交付物

所有任务完成后，Lead 从 `team_status`
读取结果，综合三个审查者的发现，向用户写出最终回复："以下是 auth 模块审查的发现：3 个安全问题、2 个性能瓶颈、87% 测试覆盖率..."

### ⑥ 解散 — 清理

Lead 调用 `dissolve_team`。所有成员 stream 被停止（`AbortController.abort()`），coordinator 标记团队为
`"completed"`，Team Card显示终态。Zustand store 在 5 分钟后自动清理。

### 幕后实现

团队工具使用同一个 `createTools()` 函数，根据不同的 context 返回不同工具：

- **Lead**：`ctx.team = {}`（feature 启用，无成员身份）→ 返回 5 个 Lead 工具
- **每个 Member**：`ctx.team = { memberId, teamId }` → 返回 3 个 Member 工具

服务实例（`coordinator`、`execution`）**不**挂在 `ctx.team` 上 —— 它们是进程级单例，通过 `team-registry` 的
`getTeamServices()` 在使用点查找。context 只携带 per-call **身份**。

Execution service 为每个成员创建独立 context，通过 `agentFactory` 以 `kind: "team-member"` 启动，选择
`TEAM_MEMBER_PROMPT` 而非 `MAIN_PROMPT`。详见架构图的完整组件关系。

---

## 核心机制

### 任务依赖解析

Lead 创建带依赖的任务时，coordinator 自动解析状态：

`pending → blocked → claimable → in_progress → completed`

- 有未完成依赖的任务保持 `blocked`
- 所有依赖完成后，自动转为 `claimable`
- 成员通过条件更新（`WHERE status = 'claimable'`）认领——原子操作，防止重复认领
- 完成后，coordinator 重新扫描下游任务并解除已满足依赖的阻塞

### 成员通信

成员通过 `prepareStep`
钩子接收消息——不需要单独的通信通道。每次 LLM 调用前，钩子检查 coordinator 的邮箱、消费未读消息、并将其注入为
`<system-reminder>` 文本。同时检查新增的可认领任务并通知成员。这复用了现有的 reminder 机制，零新增基础设施。

### 上下文隔离

| 属性     | Lead Agent                   | Team Member                   |
| -------- | ---------------------------- | ----------------------------- |
| Prompt   | `MAIN_PROMPT` + 团队工具指导 | `TEAM_MEMBER_PROMPT`          |
| 历史     | 完整对话                     | 仅初始 prompt                 |
| 沙箱     | 父工作区                     | `.team/{teamId}/{name}/`      |
| 工具     | 全部 + Lead 团队工具         | 沙箱 + claim/complete/message |
| 用户交互 | 是                           | 否                            |
| 嵌套代理 | 是（`task`）                 | 否                            |

---

## 客户端

### Team Card

核心 UX 洞察：**团队在聊天中应表现为一个持续演变的实体**，而非一系列重复的状态快照。`spawn_team`
渲染**唯一的**团队卡片，订阅 `useTeamStore`。所有其他工具渲染极简内联徽章。`team_status`
只渲染 "✓ 状态已刷新"，同时静默刷新 store。

### 数据通道

数据通过两个通道从后端流向前端：

**工具输出（同步）** — LLM 调用团队工具时，输出作为标准 `ToolUIPart` 返回客户端。工具的 React 组件通过 `useEffect` 写入
`useTeamStore`。涵盖 `spawn_team`、`create_team_task`、`team_status`、`dissolve_team`。

**DataPartEvent（异步推送）** — 成员状态在后台变更时，`TeamExecutionService` 推送 `TOOL_STREAM`
事件，`kind: "team"`。客户端 `use-task-events.ts` 检测到 `chunk.kind === "team"` 后分发到 `useTeamStore`。Team
Card即时重渲染。

| 数据源                    | 触发时机     | Store Action                      |
| ------------------------- | ------------ | --------------------------------- |
| `spawn_team` output       | 团队创建     | `initTeam()`                      |
| `create_team_task` output | 任务添加     | `addTask()`                       |
| `team_status` output      | LLM 检查状态 | `updateTeam()`（全量刷新）        |
| `dissolve_team` output    | 团队解散     | `dissolveTeam()`                  |
| 后端 `TOOL_STREAM` 事件   | 成员状态变更 | `updateMember()` / `updateTask()` |

---

## 数据库

四张表，均从父 `team` 表级联删除：

- **team** — 每个团队会话一条，引用父对话 task
- **team_member** — 每个生成的成员（包括自动注册的 Lead）
- **team_task** — 共享工作项，带状态、依赖（JSONB）和结果
- **team_message** — 成员间消息，带已读追踪

任务认领使用条件 `UPDATE ... WHERE status = 'claimable'` 确保原子性。

---

## Tier 控制

Agent Team 通过 `"team"` 配置键控制，当前仅在 **ultra** tier 启用。`"team"` 键在 `TOOL_KEY_TO_NAMES`
中映射到 7 个工具名。管理员可通过 Settings > Tiers UI 为其他 tier 启用。
