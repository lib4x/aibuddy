# 文档开头与描述（Description & Openings）

> 适用范围：`apps/marketing/src/content/docs/{en,zh-cn}/**/*.md` 的 frontmatter `description`
> 和 body 开头几段。不适用 README（见 [`readme.md`](readme.md)）、SVG / Mermaid / 标点（见 [`docs.md`](docs.md)）。

## 渲染机制 —— 必须先理解

`DocsLayout.astro:521-522`：

```astro
{description && (
  <p class="mt-2 text-sm text-text-secondary">{description}</p>
)}
```

frontmatter 里的 `description` 会被渲染成 **H1 下方可见的副标题**（不仅是 SEO meta）。所以：

- description 和 body 第一段如果说同一段话 = 页面顶部双重打印
- description 是真正的"钩子"位置，应该承载 hook
- body 应该直接进 `## 第一节`，不要再写一段 paragraph 重述 description

## 8 条硬性规则

### 1. 没有受众标签前缀

```yaml
# WRONG
description: Agent 系统作者：...
description: 平台/基础设施工程师：...
description: All readers — ...
description: Skill authors — ...

# RIGHT —— 直接进内容
description: 每个 Harness 都编码了对模型能力的假设 —— 模型升级了，假设过时...
```

理由：(a) 元信息，不传内容；(b) navigation 已按 section / tab 分受众，标签是冗余；(c) AI prompt
template 的占位符遗留；(d) 同项目其他大多数 doc 都没有。

### 2. description = 钩子，body 直接进 H2

```markdown
# WRONG —— 描述和 body 重复

---

## description: 任务队列把"宣布执行"和"实际执行"解耦 —— 代价是...

任务队列把"宣布执行"和"实际执行"解耦 —— 代价是... ← 跟 description 重复，页面顶部双重打印

## What —— 任务队列是什么

# RIGHT —— 描述当副标题，body 直接进实质

---

## description: 任务队列把"宣布执行"和"实际执行"解耦 —— 代价是...

## What —— 任务队列是什么
```

Body lead paragraph 是单独的设计选择，**只有当它给出 description 之外的新角度时才存在**（绝大多数情况下不需要）。

### 3. 写 description 的四拍节奏（适合 practices / 判断型文档）

```
定位（一句）→ 代价（一句）→ 命名（一句）→ 范围（一句）
```

示例（`practices/job-queue.md`）：

> 任务队列把"宣布执行"和"实际执行"解耦 —— **[定位]** 代价是每个任务可能被执行不止一次。 —— **[代价]**
> at-least-once 投递是设计的本质，不是 bug。 —— **[命名]**
> 围绕这一事实，展开幂等性、payload、重试、粒度、可观测性的取舍。 —— **[范围]**

四拍不必都写满；视内容 2–4 拍都合理。关键是 **不要从范围开始**（那是 TOC 不是钩子）。

### 4. Reference 类文档可以保留 TOC 式 description

`claude-code/*`、`agent/*`、`ai-sdk/*` 这类源码级 reference doc，description 列覆盖范围（"5 个组件 + 8 个嵌入点 +
..."）是合理的 —— 读者借此判断要不要查这一页。但 **禁止以受众标签开头**。

判别：

- **判断型 doc**（practices/、harness-engineering/）→ 钩子优先，4 拍节奏
- **Reference doc**（claude-code/、agent/）→ 内容清单可以，但要具体（带数字、模块名）

### 5. 句首钩子要么是反直觉断言，要么是具体数字

```
# WRONG —— 元描述 / TOC
本篇讨论 X 的设计与判断
X 是什么、为什么需要、怎么用
设计层面的判断与约束 —— 何时引入...

# RIGHT —— 反直觉断言或具体数字
每个任务都会被执行多次
决定一个长运行 agent 要花多少钱的，是一个数字：cache 命中率
5 hires × 6 stages × 4 weeks
上下文窗口是工作记忆，不是存储
```

### 6. 章节标题是判断，不是抽象名词

```markdown
# WRONG —— 抽象名词或万能标题

## 核心挑战

## The Core Challenge

## 设计时的硬约束 # "硬约束"是抽象名词

## 这一章的定位 # 元章节，不是实质判断

# RIGHT —— 判断或问题命名

## 每次会话都从零开始

## Every Session Starts from Zero

## 设计时绕不过的事

## 为什么单独一章讲 Claude Code
```

### 7. 不要写"## 这篇文档解决什么"这种元章节

description 已经做了"告诉读者这篇能给他什么"的工作。body 里再开一节解释"本文将讨论..."是 **双重打印 + 元描述**。

例外：reference doc 用元章节作为首节是可以的，**前提是它直接进入判断**（如 `claude-code/overview` 的
`## 为什么单独一章讲 Claude Code` 第一句就开始对比，不是"本文讨论..."）。

### 8. en description 避免 `: ` 半宽冒号 + 空格

YAML 把 `: ` 解析为 key/value 分隔符。en description 想列出几件事时用 em-dash，不用冒号：

```yaml
# WRONG —— YAML 解析报错或必须加引号
description: ...the three pillars: prompt, memory, lifecycle

# RIGHT
description: ...the three pillars — prompt, memory, lifecycle
```

zh-cn 用全宽 `：` 没有这个问题。

## 读者测试

把 description 第一句念给一个陌生工程师听：

- 他想 **"然后呢？"** → 钩子起作用了
- 他想 **"所以呢？"** → 写错了，是元描述

"然后呢"是想知道下文如何展开 —— 描述抛出了具体场景或反直觉断言。"所以呢"是没拿到信息 —— 描述只告诉了他"本文将讨论 X、Y、Z"。

## 反模式速查表

| 反模式                     | 表现                                        | 修正                                        |
| -------------------------- | ------------------------------------------- | ------------------------------------------- |
| 受众标签                   | "X 工程师：" / "All readers —"              | 删                                          |
| 自我介绍                   | "本篇讨论 X" / "This piece walks ..."       | 改成实质判断                                |
| 名词堆                     | "硬约束" / "前置条件" / "运行时纪律" + 列表 | 换成动词或反直觉断言                        |
| 平衡句                     | "X 有优点也有缺点"                          | 明确表达立场                                |
| AI 强调式                  | "X 不仅仅是 Y" / "X is not just Y"          | "X 不是 Y" / "X isn't Y"                    |
| TOC 复述                   | description 列 5 件事，body H2 重复 5 件事  | body H2 是实质内容，不是 description 的目录 |
| body lead 重复 description | `---\n\n[同样的话]\n\n## 第一节`            | 删 body lead，直接 `## 第一节`              |
| 万能章节标题               | `## 核心挑战` / `## 这一章的定位`           | 换成判断或问题命名                          |

## 好范本

参照这几篇的开头写法：

- **`claude-code/overview`** —— body 开头 `## 为什么单独一章讲 Claude Code`
  是判断而不是元，后接对比 + 反问 + 非对称（"研究它，等于同时拿到了两份资料"）
- **`scenarios/onboarding-batch`** —— description "5 hires × 6 stages × 4 weeks — team's dependency-graph flagship where
  operator shifts from executor to supervisor"（具体数字 + 命名旗舰 + 角色变化）
- **`concepts/delegation-patterns`** —— description "The decision framework between task and team — two questions that
  decide every delegation request"（钩子 + 具体数字）
- **`harness-engineering/managed-agents`** ——
  description 反直觉断言 + 后果（"每个 Harness 都编码了对模型能力的假设 —— 模型升级了，假设过时，Harness 就变成一团补丁"）
- **`context-engineering/prompt-caching`** ——
  description 把"决定一个长运行 agent 要花多少钱的，是一个数字：cache 命中率"这种反直觉断言放到首句

## 下笔前自检

- [ ] description 第一句念给陌生工程师听，他会想"然后呢？"还是"所以呢？"
- [ ] description 没有受众标签前缀（"X 工程师：" / "All readers —"）
- [ ] body 在 frontmatter 关闭后直接进 `## 第一节`，不重复 description
- [ ] 章节标题是判断（`每次会话都从零开始`），不是抽象名词（`核心挑战`）
- [ ] en description 没有 `: ` 半宽冒号 + 空格
- [ ] description 给出了具体数字、反直觉断言、或命名旗舰，不只是"X 是什么"
