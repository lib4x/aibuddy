---
title: 委派模式
description: task 和 team 的边界判断框架 —— 两个问题决定每个委派请求归谁
lang: zh-cn
order: 1
---

## 这篇文档要回答的问题

`team` 简化之后(4-5 个工具，member 的 `initialPrompt` **就是**它的工作),`task`(同步 subagent)和 `team`(异步 agent 团队)的表面 API 看起来非常接近：

```
task({ subagent_type, prompt })      ← Lead 调用,直接拿到结果
team_create({ name })                ← Lead 调用,拿到 teamId,后续 team_member_add 加成员
```

那么当一个 operator 打开 Zapvol 说"做这件事"时，到底由哪个工具承载？

**答案在工作本身里，不在工具里。** 本文给出抽象的判断框架。具体到 HR operator 真实工作里这个框架长什么样，见[场景章节](../scenarios/overview)——4 个标杆案例从触发、意图、工具选择、失败模式四个层面把判断走一遍。

---

## 边界判断：两个问题，依次问

### 问题 1：操作员会留在屏幕前等结果吗？

| 答案 | 工具 |
|---|---|
| 会——他在屏幕前，结果落下来前不会离开 | `task` |
| 不会——他的会话生命周期短于工作时长 | `team` |

**时长是结果，不是原因**：工作短允许等，工作长通常不允许。但时长是表象，**在场状态才是因**。

### 问题 2:worker / 阶段之间需要协调吗？

| 答案 | 工具 |
|---|---|
| 不需要——独立性是价值的一部分，或无所谓 | `task` |
| 需要——X 完成 → 触发 Y，或成员之间要共享发现 | `team` |

**只有"多 worker"不能区分两个工具，"协调与否"才能。**

### 两个问题答案不一致时怎么办

通常它们方向一致。少数情况下不一致时，**问题 2 胜**:

- "一周内筛 30 份简历"(问题 1 说 team，问题 2 说 task)→ 还是 task。独立并行工作不会仅仅因为操作员没盯着每一秒就需要 team 的开销。
- "3 个 worker 在 5 分钟内协调"(问题 1 说 task，问题 2 说 team)→ 还是 team。协调需求是结构性的，无法在 `task × N` 里模拟出来。

**工作的形状决定工具的程度，比操作员的日程更大。**

---

## 模糊地带

**"根据 200 个销售线索的 LinkedIn 资料，给每个人草拟一封个性化开场邮件。"**

worker 独立(问题 2 说 task)。时长约 30 分钟——operator 可以等也可以去开会(问题 1 模糊)。

**默认走 task;operator 明确说"我要走，跑完通知我"才升级到 team。**

如果 operator 对"这会跑 30 分钟"的回应是"OK，我等",task 合适。如果是"OK，跑完告诉我",team 合适。提交时可以携带这个意图(一个 flag、一句话、一次显式选择),**但默认应该是 task**。

**理由：**对任何中等长度并行批处理默认走 team，会让通知通道一直处于触发状态，把每次批处理都搞得像 deployment 一样。通道的"信号 / 噪音预算"有限，要为长时长场景留着，不是为"我草拟了一些邮件"留着。

### 注意力流动场景 (attention-fluid)

操作员有时一开始盯着，中途又走开。当前 task 还是 team 的选择在提交时锁定——这是当前框架的可见局限，模糊地带规则只在提交瞬间应用。

---

## 看具体例子

四个 HR operator 标杆案例完整 trace 在[场景章节](../scenarios/overview):

| # | 场景 | 工具 | 决定性属性 |
|---|---|---|---|
| 1 | [简历筛选](../scenarios/resume-screening) | `task` | 操作员的注意力本身就是等待 |
| 2 | [多角度笔试评估](../scenarios/multi-angle-review) | `task` | Worker 之间独立性本身就是交付物 |
| 3 | [六周寻访](../scenarios/long-range-sourcing) | `team` | 操作员会话生命周期 < 工作时长 |
| 4 | [5 人入职批次](../scenarios/onboarding-batch) | `team` | 跨阶段依赖，操作员从执行者变监督者 |

---

## 接下来读什么

- [场景总览](../scenarios/overview) —— 上面四个案例的索引和共同结构
- [Agent Team 架构](./agent-team) —— team 内部如何工作的协调模型(原语 / 状态机 / 工具表面)
- [Task Orchestration](../agent/task) —— 同步 subagent 委派的实现细节
