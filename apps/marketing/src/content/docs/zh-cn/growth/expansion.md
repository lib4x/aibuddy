---
title: 扩张机制
description:
  Agent 产品的三种扩张路径——seat-based、workflow-based、capacity-based 的适用场景与组合策略。
lang: zh-cn
order: 2
---

扩张（Expansion）指已有客户在合同期内增加付费——是 SaaS 商业模式中 NDR > 100% 的来源，对 LTV 影响巨大。

Agent 产品有三种扩张路径，其中**workflow-based 是 agent 独有的**——传统 SaaS 没有完全对应的概念。

## 三种扩张路径

### Seat-based 扩张

按 seat（用户数）扩张。客户在一个团队部署 agent，扩张到更多团队 / 全公司。

- 适用：agent 是个人生产力工具（写作、编程、研究助手）
- 触发：客户内部口碑传播；销售主动接触新部门
- 单 seat 价值通常稳定，扩张曲线接近 SaaS 经验
- 上限：客户公司总人数

### Workflow-based 扩张

按工作流（任务类型）扩张。客户最初只用 agent 做一类任务，扩展到 agent 也接管其他任务类型。

- 适用：所有面向企业的 agent 产品
- 触发：用户自己发现新场景；销售展示新能力；产品迭代加新工作流
- 单用户 ARPU 持续上升，且不受公司规模限制
- 上限：用户能找到的可外包给 agent 的任务总数——通常**远超 seat 上限带来的扩张空间**

**这是 agent 产品最重要也最被低估的扩张路径**——传统 SaaS 没有这条增长曲线，所以 agent 产品的早期 NDR 数据可能因此异常优异（130-180%）。

### Capacity-based 扩张

按容量（任务量上限）扩张。用户从 Lite 升级到 Pro 再到 Ultra——同一用户、同一工作流，但任务上限放大。

- 适用：有 tier 上限的订阅制 / 混合制
- 触发：用户撞到 tier 上限；产品自动推送升级提示
- 单用户 ARPU 上升，但单次扩张幅度小（每次升一档）
- 上限：用户的任务量需求总量

## 三条路径的组合策略

![三轴扩张飞轮](/docs/images/expansion-flywheel_zh.svg)

成熟的 agent 产品三种扩张并行：

```
新用户进入 → 激活（Lite tier）
            ↓
         workflow 数 = 1 → 任务量 < 200/月  → 留存
            ↓ 工作流扩张                     ↓ 容量扩张
         workflow 数 = 3 → 任务量 200-1000/月 → 升级到 Pro
            ↓ 工作流继续扩张                  ↓ 容量继续扩张
         workflow 数 = 8 → 任务量 > 1500/月  → 升级到 Ultra
            ↓ 内部口碑                       ↓ 销售触达
         其他部门接入 → 全公司部署 → Enterprise 合同
```

三条曲线相互推动：工作流扩张推高容量需求 → 容量扩张推高 ARPU → 高 ARPU 触发销售关注 → seat 扩张到全公司。

## 扩张的关键早期信号

哪些客户会扩张？以下信号同时出现时，扩张概率显著上升：

| 信号                          | 解读                                  |
| ----------------------------- | ------------------------------------- |
| 单用户工作流数 > 3            | 用户已发现 agent 多场景价值           |
| 月任务数接近 tier 上限 80%    | 容量扩张时间窗已开                    |
| 任务完成率 > 90%              | agent 在该用户工作流上质量稳定        |
| 7 日回访率 > 60%              | 用户已形成使用习惯                    |
| 出现"重复使用同工作流"模式     | 工作流已嵌入用户日常                  |

四项以上同时出现的客户：销售主动接触升级；不到三项的客户：避免推销，先优化产品体验。

## 扩张的反模式

- **过早推销升级**——激活刚完成就推销，用户尚未感知价值；典型转化率低且伤害信任
- **只追 seat 扩张忽略 workflow 扩张**——seat 是天花板有限的路径，workflow 才是 agent 独有的增长引擎
- **容量扩张靠"撞上限再升级"**——被动等用户撞上限，应主动在用户接近 80% 时推送（既能扩张又避免硬中断流失）
- **Workflow 扩张全靠用户自己发现**——多数用户不会主动尝试 agent 能做的新事；需要产品端推荐机制 + 销售端教育

## 与传统 SaaS NDR 计算的差异

NDR（Net Dollar Retention）= 同一队列客户上期 vs 当期收入比。

传统 SaaS：NDR 主要由 seat 扩张 + 价格上调驱动，120% 已是优秀。

Agent 产品：可以做到 150-200% NDR——但其中相当部分来自 workflow + capacity 扩张，不是 seat 扩张。投资人评估时需要拆开看：

- 高 NDR 但全靠 capacity 扩张：风险在于客户撞上限就升级，但实际单任务毛利可能恶化（参 [metrics/unit-economics](/docs/zh-cn/metrics/unit-economics)）
- 高 NDR 主要靠 workflow 扩张：最健康的形态，反映 agent 在客户业务中渗透深
- 高 NDR 主要靠 seat 扩张：传统 SaaS 模式，但 agent 产品如果只有这条曲线说明产品本身渗透度不足

## 与其他章节的衔接

- 容量扩张的 tier 设计：[pricing/tier-design](/docs/zh-cn/pricing/tier-design)
- 扩张过程的单位经济追踪：[metrics/unit-economics](/docs/zh-cn/metrics/unit-economics)
- 客户扩张运营落地：[playbooks](/docs/zh-cn/playbooks/overview)
