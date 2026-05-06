---
title: Skill 加载
description: view_skill 工具实现的渐进式 Skill 加载 — 两阶段发现与按需内容加载，遵循 agentskills.io 规范
lang: zh-cn
order: 14
---

## 概述

`view_skill(name, path?)` 工具实现了**渐进式技能加载**
— 一种两阶段模式，在保持 agent 基础提示词精简的同时，按需提供任意深度的领域知识。它遵循
[agentskills.io 规范](https://agentskills.io/specification)。

`path` 参数缺省时加载 `SKILL.md`（L2 完整指令），存在时读取该路径下的资源文件（L3 引用资料）—— 一个工具覆盖
"加载技能"和"读引用文件"两个动作，避免拆分成 `view_skill` + `read_skill_resource` 两个工具带来的 L1 token 浪费。设计取舍详见
[集成指南](/docs/zh-cn/agent-skills/integrating-skills#36-l3-访问--skill-怎么读引用文件)。

该工具位于 `@zapvol/backend/src/agent/tools/view-skill.tool.ts`，技能注册表在 `@zapvol/backend/src/agent/skill/registry.ts` 中。

---

## 两阶段加载

### 阶段一 — 提示词中的元数据（L1）

在 agent 启动时，技能注册表扫描技能目录，并将轻量级列表注入系统提示词（L1 元数据层）：

```
### Skills: `view_skill`

Available Skills:
- **market-research**: Systematic market analysis with competitive intelligence
- **code-review**: Structured code review with security and performance checks
- **data-analysis**: Statistical analysis and visualization workflows
```

每条记录大约消耗 20–30 个 token。即使有 50 个技能，L1 层的总开销也控制在 1,500 token 以内。

### 阶段二 — 按需加载完整内容

当 agent 识别出用户任务匹配某个技能的领域时，它会调用 `view_skill(name="market-research")`（path 缺省）。该工具通过 sandbox 的
`readFile()` 方法读取完整的 `SKILL.md` 内容，并作为工具结果返回。随后 agent 按照技能的指令执行；若技能正文引用了
`references/x.md`，agent 再调用 `view_skill(name="market-research", path="references/x.md")` 按需读取。

这种延迟加载意味着**只有被激活的技能才会占用上下文窗口空间**。

---

## 技能目录结构

每个技能位于 `{skillsDir}/{name}/` 目录下：

```
skills/
  market-research/
    SKILL.md              ← 入口文件（frontmatter + 指令）
    references/
      frameworks.md       ← 额外的参考文件
      templates.md
  code-review/
    SKILL.md
```

### SKILL.md 格式

```markdown
---
name: market-research
description: Systematic market analysis with competitive intelligence
description_zh: 系统化市场分析与竞争情报
compatibility: ">=1.0"
allowed-tools: tavily_search exa_company_search filesystem
min_tier: lite
metadata:
  zapvol:
    dependencies:
      python:
        - pandas
        - matplotlib
---

## Instructions

Step-by-step skill instructions here...
```

### Frontmatter 字段

| 字段                           | 必填 | 用途                                         |
| ------------------------------ | ---- | -------------------------------------------- |
| `name`                         | 是   | 必须与目录名匹配；kebab-case，最长 64 个字符 |
| `description`                  | 是   | 英文描述，显示在 L1 列表中                   |
| `description_zh`               | 否   | 中文描述变体                                 |
| `compatibility`                | 否   | 版本兼容性范围                               |
| `allowed-tools`                | 否   | 以空格分隔的工具名称，表示该技能可使用的工具 |
| `min_tier`                     | 否   | 所需的最低模型层级（`"lite"` 或 `"ultra"`）  |
| `metadata.zapvol.dependencies` | 否   | 自动安装的包（`python` 和/或 `node` 数组）   |

---

## SkillRegistry

`skillRegistry` 单例管理技能的发现、缓存和加载：

### 发现（阶段一）

首次访问技能目录时，`scanAndCache()` 读取所有子目录，通过 `gray-matter` 解析 `SKILL.md`
的 frontmatter，验证元数据（名称格式、长度限制、名称与目录匹配），并缓存结果。后续访问直接从缓存返回。

### 加载（阶段二）

`loadFile(skillName, relativePath, sandbox)` 通过 sandbox 的 `readFile()` 方法读取文件。对于
`SKILL.md`，它会去除 frontmatter 并仅返回正文内容。对于参考文件，返回原始内容。

通过 `sanitizeRelativePath()` 防止路径遍历攻击 — 规范化后包含 `..` 的路径或绝对路径都会被拒绝。

### 依赖安装

`SKILL.md` 加载成功之后（且仅当 `path === "SKILL.md"`，L3 资源读取不触发），
`ensureDependenciesInstalled()` 检查技能元数据中声明的依赖项，并通过 sandbox shell 进行安装：

- Python 包：`pip install {packages}`
- Node 包：`npm install -g {packages}`

包名通过安全字符正则表达式进行验证，以防止 shell 注入。registry 内部对每个包的 `pip` / `npm` 调用各自 `.catch` 兜底，
任何安装失败只在日志层 `warn`，不会让 `view_skill` 调用整体失败 —— 真正缺包的副作用，下一次 `shell` / `python` 调用会显式报错。

---

## 压缩

当上下文压缩发生时，`view_skill` **path 缺省调用**的输出（可能很大 — 完整的技能指令）会被压缩为仅包含元数据：

| 压缩前                          | 压缩后                                                       |
| ------------------------------- | ------------------------------------------------------------ |
| 完整技能内容（500–2,000 token） | `{ skillName, path, totalChars, totalLines }`（约 20 token） |

压缩后的形式告诉 LLM 加载了哪个技能，但不保留完整指令。如果 agent 再次需要这些指令，可以重新调用 `view_skill(name)`。

带 `path` 的调用（L3 资源读取）不在此机制范围 —— 按普通文件读取的 tool result 处理，由通用压缩策略管。

---

## 客户端输出精简

对于客户端数据流，完整的技能内容会被替换为简单的确认信息：

```typescript
toClientOutput: (output) => ({
  skillName: output.skillName,
  path: output.path,
  content: "Skill activated.",
});
```

这样可以防止大型技能文件导致客户端消息负载膨胀。

---

## 集成点

| 系统             | view_skill 的集成方式                                              |
| ---------------- | ------------------------------------------------------------------ |
| **提示词（L1）** | 当 `sandbox.skillsDir` 已设置时，`prompt()` 注入技能列表           |
| **工具注册表**   | 动态输入 schema：`name` 来自扫描目录的枚举，`path` 为可选字符串    |
| **压缩**         | `compact()` 将 path 缺省调用的已加载内容缩减为元数据摘要           |
| **客户端数据流** | `toClientOutput()` 返回 "Skill activated" 占位信息                 |
| **Sandbox**      | 通过 `sandbox.readFile()` 读取文件 — 适用于所有 provider           |
