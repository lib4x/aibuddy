---
title: 介绍
description: 一个能自主感知、判断、行动的 agent——以闪电的速度。
lang: zh-cn
order: 1
---

## Zapvol 是什么

**Zapvol**（读作 `/ˈzæp.vɒl/`）的愿景只有一句话：

> **一个能自主感知、判断、行动的 agent——以闪电的速度。**

它是一个开源的生产级 AI
Agent 全栈平台。但"全栈"只是载体，**愿景是自主性本身**——让 agent 从被动接命令的工具，走向主动感知环境、自己做判断、替用户行动的软件物种。

---

## 名字：Zap × Vol 两轴模型

Zapvol 不是字面拼贴。名字本身是一个**双轴定位**：

| 轴      | 意义                 | 角色                                                 |
| ------- | -------------------- | ---------------------------------------------------- |
| **Zap** | 闪电速度（velocity） | 常量——贯穿每一层，"所有事情都以人类达不到的速度发生" |
| **Vol** | 自主演进（autonomy） | 变量——三阶递进：Volume → Volatile → Voluntary        |

两者乘起来才是完整命题：**Zap × Vol = 以极快速度发生的自主**。

- 砍掉 Zap，Zapvol 就是"又一个 agent 全栈"
- 砍掉 Vol，Zapvol 就是"一个快工具"

都不是。

---

## Vol 的三阶演进

这三层不是修辞，是**当前能力 → 运行特性 → 北极星方向**的真实路线图：

### Volume — 扛得住量（当前能力基础）

Volume × Zap：海量任务**快速**处理。

- **11 件内置工具** — 文件系统、shell、网络搜索、子 agent 派生、持久记忆、浏览器操控……
- **ReAct 多步循环** — 规划 → 执行 → 观察 → 迭代，不是单轮问答
- **三级上下文压缩** — 轮次降级 → 工具截断 → LLM 摘要，长任务不崩 token 预算
- **跨会话长任务恢复** — 刷新、断网、压缩都不丢状态
- **计费与额度** — Lite / Pro / Ultra 三层，基于 token 消耗的精确计费

### Volatile — 换得了环境（运行特性）

Volatile × Zap：新环境**瞬间**适配。

- **三个使用面，同一个 agent engine** — Web、Desktop、Chrome 扩展共享 `@zapvol/backend`
- **三种沙箱可选** — Node（本地）/ Daytona（云容器）/ E2B（云沙箱）按场景切
- **MCP 运行时工具发现** — 第三方工具热插拔，无需重新部署
- **Skills 按需加载** — 基线提示词保持精简，领域知识任务启动时才拉取
- **动态工具过滤** — `prepareStep` 根据上下文收敛可见工具，避免工具集爆炸

### Voluntary — 做得了主（北极星方向）

Voluntary × Zap：**感知、判断、行动**的闭环流式实时发生。

- **自主感知** — agent 每步读 todo 状态、读工具结果、读环境提示；BUA 还能感知用户已登录浏览器里的页面
- **自主判断** — 自己写 todo list 并在每步检查未完成项、动态决定压缩时机、决定用哪个子 agent
- **自主行动** — 派生子 agent 团队、代用户操作 Gmail / 内部门户 / 公司 SaaS、跨会话主动读写记忆、todo 驱动自我收尾
- **实时闭环** — 不是"思考半小时再动手"，而是流式决策、边想边做

---

## 这和"对话机器人"有什么根本区别

对话机器人：一问一答就停下。

Zapvol 的 agent：**感知环境、做出判断、采取行动**——读写文件、运行 shell、搜索网络、派生子 agent、代用户操作真实服务——全部在受预算约束的沙箱化环境中进行，**并且以闪电速度发生**。

---

## 三个使用面的分工

| 使用面                 | 定位                                     | 存储                              |
| ---------------------- | ---------------------------------------- | --------------------------------- |
| **Web**                | 功能完备的浏览器应用                     | Hono API + PostgreSQL             |
| **Desktop**            | Electron 桌面端，无需后端                | 本地 SQLite                       |
| **BUA**（Chrome 扩展） | Agent 的**远端肢体**——不是又一个对话界面 | `chrome.storage.local` + 按域授权 |

Web 和 Desktop 是同一个 agent 的两套 UI——共享 React 组件、业务逻辑、agent 引擎，只有存储层和传输机制不同。**BUA 则是根本不同的存在**：它让 agent 借用用户已登录的 Chrome 去做事，用于 agent 自己永远拿不到 session
cookie 的站点——这是 Voluntary 层最具画面感的体现。安全模型详见 [BUA 概览](/docs/zh-cn/bua/overview)。

---

## Agent 之外的应用层

应用层刻意保持精简，但覆盖了一个真实产品所需的基础设施——这是 "production-ready" 的意思：

- **项目与任务** — 带颜色标签的项目、任务置顶、归档、看板视图
- **认证** — 邮箱/密码 + Google/GitHub OAuth，基于 better-auth
- **计费** — 基于额度的用量追踪，Lite / Pro / Ultra 三层级
- **管理后台** — 用户管理、模型配置、层级与工具分配、agent 创建
- **国际化** — 英文和简体中文（`zh-CN`）

---

## 阅读路径

文档按"你想做什么"组织，不是按目录翻读：

| 你想做的事                    | 从这里开始                                                           |
| ----------------------------- | -------------------------------------------------------------------- |
| 在本地跑通 Zapvol             | [快速开始](/docs/zh-cn/getting-started/quick-start)                  |
| 理解 agent 系统的内部组成     | [Agent 概览](/docs/zh-cn/agent/overview)                             |
| 吃透 AI SDK 底层机制          | [AI SDK 底层机制](/docs/zh-cn/ai-sdk/overview)                       |
| 理解 agent **为什么**这样设计 | [Harness Engineering 概览](/docs/zh-cn/harness-engineering/overview) |
| 深入 agent 执行循环           | [Agent Engine](/docs/zh-cn/agent/agent-engine)                       |
| 给 agent 写一个 Skill         | [Agent Skills 概览](/docs/zh-cn/agent-skills/overview)               |
| 理解或扩展 BUA                | [BUA 概览](/docs/zh-cn/bua/overview)                                 |

> **抽象层级**：Zapvol（产品）→ AI SDK（依赖框架）→
> Harness（背后的理论）。这也是顶部 tab 的顺序——从具体向抽象下沉，一 tab 一层。

---

## 下一步

前往[快速开始](/docs/zh-cn/getting-started/quick-start)，配置开发环境并在本地运行 Zapvol。
