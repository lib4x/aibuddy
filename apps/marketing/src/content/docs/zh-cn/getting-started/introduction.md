---
title: 介绍
description: Zapvol 是什么、与普通对话机器人的根本区别在哪，以及如何在文档中找到你需要的内容。
lang: zh-cn
order: 1
---

## 什么是 Zapvol

Zapvol 是一个用于完成复杂多步骤任务的 AI
Agent 应用。聊天机器人回答一个问题就停下来；而 Zapvol 的 Agent 会**规划、执行、观察、迭代**
——读写文件、运行 shell 命令、搜索网络、派生子 Agent、代用户操作真实服务 —— 全部都在受预算约束的沙箱化执行环境中进行。

整个应用围绕**同一个 Agent 引擎**构建，运行在三个使用面 (Surface) 上：

- **Web** — 功能完备的浏览器应用，后端为 Hono API 服务器 + PostgreSQL
- **Desktop** — Electron 桌面应用，本地 SQLite 存储，无需任何后端基础设施
- **Browser Extension（BUA, Browser Use Agent）** — Chrome MV3 扩展，让 Agent 在用户**已登录**的浏览器中行动，按域名 +
  TTL 授权

Web 和 Desktop 是同一个 Agent 的两套 UI
—— 它们共享 React 组件、业务逻辑、Agent 引擎，仅存储层和传输机制不同。**BUA 则是根本不同的存在**：它不是又一个对话界面，而是 Agent 的*远端肢体 (Remote
Limb)*，用来访问 Agent 自己永远到不了的站点（Gmail、内部门户、银行后台）。安全模型详见
[BUA 概览](/docs/zh-cn/browser-extension/overview)。

---

## Agent 能做什么

### 带工具的推理循环

每个 Agent 都运行一个 ReAct 风格的循环：LLM 推理 → 选择工具 → 观察结果 → 决定下一步。工具集广泛且模块化 —— 文件访问、shell 执行、网络搜索、子 Agent 派生、持久记忆、浏览器操控、多 Agent 团队协同。工具按能力分层（`core`
/ `system` / `advanced`），每个用户的套餐决定可用的层级。

### 沙箱化执行

涉及文件系统或代码执行的工具调用都运行在沙箱内。支持三种后端：

| 沙箱        | 描述                         | 适用场景     |
| ----------- | ---------------------------- | ------------ |
| **Node**    | 本地文件系统 + child_process | 开发、桌面端 |
| **Daytona** | 通过 Daytona API 的云端容器  | 生产工作负载 |
| **E2B**     | 通过 E2B API 的云端沙箱      | 临时执行     |

### Skills 与 MCP —— 不改代码也能扩展 Agent

- **Skills** — 按需加载的知识包，遵循开放的 [agentskills.io](https://agentskills.io)
  规范。基线提示词保持精简，深度专业知识仅在任务需要时加载。详见
  [Agent Skills 概览](/docs/zh-cn/agent-skills/overview)。
- **MCP 服务器** — Agent 可在运行时通过 [Model Context Protocol](https://modelcontextprotocol.io/)
  接入第三方工具（支持stdio、SSE、HTTP）。

### 持久记忆与多 Agent 团队

- **记忆 (Memory)** — Agent 跨任务保存和召回事实（`save_memory` / `recall_memory`）。
- **团队 (Team)** — 协调者 Agent 可派生一组专家子 Agent，分发子任务并汇总结果。适用于单一上下文窗口装不下的大任务。

### 可恢复的长任务

Agent 循环在 Web 上通过 SSE 流式输出，在 Desktop 上通过 IPC。长任务可在页面刷新、网络中断、上下文压缩后**恢复**
——对话从持久化存储中重建并继续。Token 预算压力会触发自动上下文压缩，且不丢失关键状态。

---

## Agent 之外的应用层

应用层刻意保持精简，但覆盖了一个真实产品所需的基础设施：

- **项目与任务** — 带颜色标签的项目、任务置顶、归档、看板视图
- **认证** — 邮箱/密码 + Google/GitHub OAuth，基于 better-auth
- **计费** — 基于额度的用量追踪，Lite / Pro / Ultra 三层级
- **管理后台** — 用户管理、模型配置、层级与工具分配、Agent 创建
- **国际化 (i18n)** — 英文和简体中文（`zh-CN`）

---

## 阅读路径

文档按"目标"组织，而不是按目录翻读。

| 你想做的事                    | 从这里开始                                                           |
| ----------------------------- | -------------------------------------------------------------------- |
| 在本地跑通 Zapvol             | [快速开始](/docs/zh-cn/getting-started/quick-start)                  |
| 理解 monorepo 结构和平台抽象  | [架构概览](/docs/zh-cn/architecture/overview)                        |
| 理解 Agent **为什么**这样设计 | [Harness Engineering 概览](/docs/zh-cn/harness-engineering/overview) |
| 深入了解 Agent 执行循环       | [Agent Engine](/docs/zh-cn/architecture/agent-engine)                |
| 给 Agent 写一个 Skill         | [Agent Skills 概览](/docs/zh-cn/agent-skills/overview)               |
| 理解或扩展 BUA 浏览器扩展     | [BUA 概览](/docs/zh-cn/browser-extension/overview)                   |

> **架构 vs Harness Engineering** — **架构**章节回答"这个代码库怎么组织？"；**Harness Engineering**
> 章节回答"Agent为什么要这样建？"。大多数贡献者最终两章都需要读。

---

## 下一步

前往[快速开始](/docs/zh-cn/getting-started/quick-start)指南，配置开发环境并在本地运行 Zapvol。
