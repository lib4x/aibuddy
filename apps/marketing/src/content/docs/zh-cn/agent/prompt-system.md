---
title: 提示词系统
description: 四层提示词组装管线 — 系统策略、工具指令、记忆与环境信息，结合 cache control 与 token 预算管理
lang: zh-cn
order: 5
---

## 概述

Agent 的系统提示词并非一段整体字符串，而是由 `promptRegistry`
从四个层级组装而成，每个层级都有各自的职责归属、生命周期和 token 预算策略。这一设计带来以下优势：

- **关注点分离** — 策略层不可变，工具层动态生成，环境层每次执行时重新生成
- **工具自动集成** — 添加新工具时，其使用指引会被自动纳入提示词
- **缓存优化** — Anthropic ephemeral cache 断点可降低多步运行的成本
- **透明扩展** — Agent 自定义指令和用户记忆无需修改核心提示词即可接入

所有提示词组装逻辑位于 `@zapvol/backend/src/agent/prompts/` 和 `prompt-registry.ts` 中。

---

## 层级架构

![四层提示词系统](/docs/images/agent-prompt-layers_zh.svg)

### L1 — 系统策略（静态）

基础层定义了 Agent 的身份、行为约束和工作流程。每个 Agent 定义下它是不可变的，通常消耗 1,500–3,000 个 token。

注册表根据 `agentFactory.create()` 传入的 `kind` 参数在两份提示词文件之间选择：

- **`kind: "main"`**（默认）→ `MAIN_PROMPT`，来自 `main-prompt.ts` —— 完整的 HITL 工作流，含 `Clarify` 与 `Confirm`
- **`kind: "subagent"`** → `TASK_PROMPT`，来自 `task-prompt.ts` —— 用于
  [task 工具子代理](/docs/zh-cn/agent/task)；移除 Clarify 阶段和 Re-assess 反馈循环（无人可问），强制经由 `complete`
  工具交付，并禁止再生成子代理。其余结构与 `MAIN_PROMPT` 一致。

内容结构（来自 `main-prompt.ts`）：

| 部分             | 用途                                                          |
| ---------------- | ------------------------------------------------------------- |
| **角色**         | Agent 身份 + 性格特征                                         |
| **策略优先级**   | P0（法律/隐私）→ P1（安全）→ P2（任务完整性）→ P3（用户偏好） |
| **系统行为**     | 工具权限、`<system-reminder>` 处理、Prompt 注入检测           |
| **核心原则**     | 始终综合分析、坦诚恢复、杜绝捏造                              |
| **工作流**       | `评估 → [澄清] → [规划] → 执行 → 交付`，附分流规则            |
| **待办列表协议** | 阶段推进规则，任务状态的唯一事实来源                          |
| **输出标准**     | 完整性、准确性、综合性、语言一致性                            |
| **禁止模式**     | 捏造信息、歧视、静默失败、Prompt 泄漏                         |

在 L1 和 L2 之间，可选地注入 **Agent 指令**
— 来自数据库的 Agent 自定义指令，用于在核心策略基础上进一步特化 Agent 的行为。

### L2 — 工具指令（动态）

每次调用时由 `toolRegistry.buildInstructionsText()` 动态构建，对每个已注册的工具配置调用 `prompt()` 方法：

```typescript
// toolRegistry.buildInstructionsText() 内部
for (const key of toolKeys) {
  const config = configs[key];
  if (!config) continue;
  const text = await config.prompt(context);
  if (text.trim()) parts.push(text.trim());
}
return parts.join("\n\n");
```

这意味着只要新工具实现了 `prompt()` 方法，其使用指引就会被自动纳入提示词，无需手动编辑。

L2 的 token 消耗与启用的工具数量成正比 — 一个包含内置工具和 MCP 工具的全功能 Agent 会比一个最小化 Agent 消耗更多的 L2 预算。当连接的 MCP 工具较多时，[工具搜索](/docs/zh-cn/agent/tool-search)系统会延迟加载其 schema 以节省上下文窗口。

### L3 — 记忆 / 上下文（弹性）

记忆层包含完整的消息历史以及先前压缩产生的轮次摘要。这是执行过程中唯一会单调增长的层级 —
[压缩系统](/docs/zh-cn/agent/compaction)会在 token 预算超限时对其进行管理。

如果用户存储了记忆内容（偏好、项目上下文），则通过 `MEMORY_PARTIAL` 模板注入此处。

### L4 — 环境信息（每次重新生成）

最小的层级，每次执行时重新生成。它注入运行时上下文 — 当前日期、时区、沙箱运行时/平台以及工作区根目录路径。这些值来自
`ISandbox` 实例，使得提示词能够自动适配不同的沙箱提供者。

---

## 组装管线

`promptRegistry.build()` 方法按照严格顺序编排组装过程：

```
[1] MAIN_PROMPT 或 TASK_PROMPT（L1 — 由 `kind` 选择）
    ↓
[1.5] Agent Instructions（可选 — 来自数据库的 Agent 自定义指令）
    ↓
[2] TOOL_INSTRUCTIONS_PARTIAL（L2 — 动态工具提示词）
    ↓
[3] MEMORY_PARTIAL（L3 — 用户记忆，可选）
    ↓
[4] Environment section（L4 — 运行时上下文）
    ↓
sections.join("\n\n---\n\n")
    ↓
interpolatePrompt(composed, variables)  // 变量替换
    ↓
createCachedInstructions(processed, model)  // Anthropic cache control
```

各部分在最终输出中以分隔线（`---`）分隔。`{{WORKSPACE}}` 和 `{{CURRENT_DATE}}`
等变量通过简单的模板引擎（`interpolate.ts`）进行插值替换。

---

## Cache Control 策略

对于 Anthropic 模型，系统会应用 **ephemeral cache control** 断点以降低多步 Agent 运行的成本。Anthropic
API 对已缓存的提示词内容收费更低，因此断点放置位置至关重要。

### 指令缓存

整个组装后的提示词通过 `createCachedInstructions()` 包装 Anthropic `ephemeral` cache
control。对于非 Anthropic 模型，指令按原样传递。

### 消息缓存

在执行过程中，`applyCacheControl()` 按照三条规则为消息添加断点：

1. **始终缓存最后一条消息** — 在下一轮对话中命中率最高
2. **缓存最后一条用户消息**（如果最后一条消息不是用户发送的）— 在工具调用序列中保持上下文稳定
3. **长对话（>20 条消息）的中间检查点** — 减少对早期上下文的重复处理

这种三断点策略在缓存命中率与过多断点带来的开销之间取得了平衡。

---

## Token 预算管理

四个层级共享同一个上下文窗口。预算策略确保它们能够共存：

| 层级 | 策略                                                                                                                                    |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------- |
| L1   | 固定大小 — 提示词是静态的，预算在设计时已知                                                                                             |
| L2   | 按比例增长 — 随启用的工具数量增长，但受限于工具集规模；MCP 工具超过上下文窗口 10% 时由[工具搜索](/docs/zh-cn/agent/tool-search)延迟加载 |
| L3   | 弹性伸缩 — 初始较小，随对话增长，当输入接近上下文上限时由[压缩系统](/docs/zh-cn/agent/compaction)压缩（基于 BUFFER 触发）               |
| L4   | 可忽略 — 始终 < 500 个 token                                                                                                            |

压缩系统采用显式 BUFFER = `MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS`（默认 5 × 8K =
40K）。`trigger = W_eff - BUFFER`，为 L1 + L2 + L4 + LLM 的输出生成留出空间。200K 窗口下
`trigger ≈ 137K`（约 68%）；1M 窗口下
`trigger ≈ 937K`（约 94%）。阈值不再是固定百分比 —— 它随窗口大小变化，同时保留"再撑 N 步"的余量。完整预算公式见[压缩系统](/docs/zh-cn/agent/compaction)。
