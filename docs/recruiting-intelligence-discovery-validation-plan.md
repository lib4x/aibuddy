# 招聘情报官发现与验证计划

> 状态：探索执行计划，尚无足够证据通过 Gate A。
>
> 本文只定义如何取得证据、怎样判定通过或停止，不把内部判断、已有代码或受访者口头认可写成已验证事实。通用规则见 [`solution-design-methodology.md`](./solution-design-methodology.md)，产品化设计见 [`solution-package-and-recruiting-intelligence-design.md`](./solution-package-and-recruiting-intelligence-design.md)。

---

## 0. 本轮要做出的决策

本轮研究只回答：

> 对哪一类招聘从业者而言，“建立目标公司招聘情报并决定下一步行动”是高频、高损失且当前解决不好的 Job，是否值得进入低成本 Solution 原型验证？

本轮不决定：

- Solution API、数据库和 UI 是否开工；
- 是否默认集成新的 MCP；
- 最终价格和商业模式；
- 招聘情报官是否已经具备护城河。

### 0.1 决策状态

| Gate | 当前状态 | 原因 |
| --- | --- | --- |
| 探索授权 | `conditional` | 有既有业务和代码线索，但需明确研究预算、样本和阈值 |
| Gate A：问题值得解决 | `not evaluated` | 尚无结构化 E3 行为证据和基线 |
| Gate B：方案值得产品化 | `not eligible` | Gate A 未通过，不能进入 |
| Gate C：可以发布和扩大 | `not eligible` | 无产品化实现和真实试点证据 |

---

## 1. 初始用户分群

不得把所有 HR、招聘人员和 BD 混为一个群体。首轮分别招募：

| 分群 | 初始定义 | 可能的核心 Job | 不能混入的情况 |
| --- | --- | --- | --- |
| 猎头顾问 | 持续开发客户公司或交付多个岗位 | 判断目标公司价值并推进 BD/招聘行动 | 只做后台简历筛选、不研究公司 |
| 企业招聘负责人 | 负责多岗位或重点岗位招聘策略 | 理解目标人才市场和竞争公司 | 只执行固定流程的协调岗位 |
| 招聘顾问/Recruiter | 主动寻访并维护候选人关系 | 用公司/岗位情报提高匹配和触达质量 | 仅处理入职手续 |
| HRBP | 参与组织与人才规划 | 用外部组织信号支持人才决策 | 与招聘和人才市场无关的综合事务 |

首轮不以“整个招聘行业”得出结论。若证据只在一个分群成立，Solution 必须收窄到该分群。

---

## 2. 探索研究范围与预算

以下数字是**建议的研究约束，须由 Product Owner 在招募前确认**，不是市场事实：

```text
研究周期：2 周
目标样本：12–16 人，每个重点分群至少 4 人
最低 E3 样本：8 人展示近期真实材料或完整工作过程
真实任务观察：至少 6 次
主要研究负责人：待指定
领域复核人：待指定
商业负责人：待指定
Gate A 评审日期：待指定
```

样本不是统计意义上的市场规模证明；它用于判断是否值得继续原型实验，并发现分群差异。若要估算市场比例和 Outcome 排序，需要后续匹配的定量研究。

---

## 3. Research Evidence（研究证据）采集

### 3.1 只问最近真实事件

访谈围绕最近一次实际发生的公司情报任务，不询问“如果有一个 AI 产品，你会不会使用”。核心问题：

1. 最近一次需要研究目标公司是什么时候？什么事件触发？
2. 当时必须做出什么决定？不做会发生什么？
3. 从开始到决定，按实际顺序做了什么？
4. 使用了哪些网页、系统、表格、消息和同事？
5. 每个阶段大概耗时多少？等待和返工在哪里？
6. 哪些事实必须准确？错了的后果是什么？
7. 哪些信息最终没有找到？如何处理？
8. 产出了什么文件、记录或行动？谁使用了它？
9. 过去四周发生过几次类似任务？
10. 现有方式中最希望删除的步骤是什么？为什么仍然保留？
11. 是否尝试过通用 AI、招聘工具或外包？实际效果如何？
12. 谁决定购买这类工具？预算来自哪里？最近一次类似采购怎样发生？

### 3.2 证据附件

经参与者许可，尽量收集或现场观察：

- 公司研究表格、文档或 CRM/ATS 记录；
- 搜索历史、信息源和查询过程；
- 公司、岗位、候选人之间的实际关联；
- 内部消息、交付模板和审批过程；
- 最终采取或放弃的行动；
- 耗时、等待、返工和错误实例。

敏感内容应脱敏，只保存完成研究所需的信息；记录授权范围和删除日期。

### 3.3 单样本记录

```text
Participant / segment / recruitment source
Recent event and date
Trigger / decision / consequence
Observed job steps
Artifacts observed（链接或脱敏摘要）
Frequency in last 4 weeks
Active time / waiting time / rework
Errors and consequence
Current alternatives and spend
Outcome language used by participant
Supporting evidence / contradicting evidence
Evidence level
Researcher confidence and limitations
```

---

## 4. Assumption Ledger（假设台账）

阈值必须在第一位参与者进入研究前冻结。下表提供可讨论的初始值，确认后记录版本。

| ID | 可证伪假设 | 建议通过阈值 | 失败/Kill Criteria | 验证 |
| --- | --- | --- | --- | --- |
| A1 | 目标分群高频执行该 Job | ≥60% E3 样本过去 4 周执行 ≥2 次 | <30% 执行过，或中位频次 <1 次/月 | 近期事件访谈 + 材料 |
| A2 | 当前流程存在显著成本 | 活跃时间中位数 ≥45 分钟，或存在可量化高损失错误 | 中位数 <15 分钟且无重要风险/返工 | 任务观察 + 基线 |
| A3 | 情报结果影响实际行动 | ≥50% 样本能展示由情报改变的优先级/触达/放弃决定 | 大多只作为“了解一下”，不改变行动 | 决策回溯 |
| A4 | 主要交付物是持久化档案而非一次回答 | ≥50% 样本复用、分享或更新既有研究 | 大多不复用，持久化增加负担 | Artifact 观察 |
| A5 | 关键证据可合法稳定取得 | ≥80% 原型案例可完成最小可信档案 | >40% 案例缺少核心证据 | 数据探针 |
| A6 | 通用 AI 仍有显著缺口 | C 在预设核心 Outcome 上明显优于 B | B 与 C 接近且显著更便宜/简单 | A/B/C 对照 |
| A7 | 用户会采用交付物 | ≥60% 原型交付物进入真实后续行动 | <30% 被实际采用 | Concierge 原型 |
| A8 | 存在重复使用 | ≥40% 参与者两周内提交第二个真实任务 | <20% 再次使用 | 两周试点 |
| A9 | 存在支付意愿 | 至少 3 个付费试点或等价采购承诺 | 只有口头兴趣，无人愿投入预算 | 价格/采购实验 |
| A10 | 单位经济可持续 | 保守情景单位贡献毛利为正 | 可接受价格低于完整可变成本 | 全成本核算 |
| A11 | 使用形成累积优势 | 多任务后复用数据/状态使 C 的时间或质量继续改善 | 每次从零开始，优势仅来自通用模型 | 纵向任务分析 |

“明显优于”必须在 A/B/C 实验前转成具体数值。建议优先选择一个主要 Outcome，避免同时尝试用十个指标宣布成功。

---

## 5. Desired Outcome Scorecard（期望结果计分卡）

访谈后使用参与者语言形成 Outcome，以下只是候选，不得标记为已验证：

| 候选 Outcome | Metric | Baseline | Target | 数据来源 |
| --- | --- | --- | --- | --- |
| 缩短形成初步公司判断的时间 | 从任务开始到可行动判断的分钟数 | 待测 | 待 Gate A 冻结 | 任务观察 |
| 减少关键结论无来源 | 来源覆盖率 | 待测 | ≥95%（候选护栏） | 交付物审核 |
| 减少重复调查 | 已确认信息被重复查找的次数 | 待测 | 待定 | 轨迹/观察 |
| 提高情报到行动的转化 | 被实际采用的下一步占比 | 待测 | 待定 | 后续追踪 |
| 降低人工复核负担 | 用户复核和修改分钟数 | 待测 | 待定 | 原型观察 |
| 降低错误决策风险 | 严重事实错误数及影响 | 待测 | 0 严重编造 | 领域审核 |

Gate A 只保留用户真实使用且重要度高、当前满意度低的 Outcome。其余移入附录，不得为了展示完整性全部进入 Solution。

---

## 6. Gate A 评审包

评审前必须具备：

- 招募和样本说明；
- 每位参与者的单样本记录和证据等级；
- 支持证据、反对证据、退出者和异常样本；
- 分群后的 Job Statement 与 Job Map；
- 当前替代方案和真实支出；
- Desired Outcome Scorecard 的 Baseline；
- 更新后的 Assumption Ledger 与 Kill Criteria；
- 数据合法性和可获得性初步结论；
- Gate Decision Record 草案。

Gate A 只能输出 `pass`、`fail`、`conditional` 或 `inconclusive`。通过表示问题值得原型验证，不表示开始产品化开发。

---

## 7. Gate A 通过后的原型实验

### 7.1 A/B/C 对照

对相同的脱敏真实任务比较：

- A：参与者当前人工流程；
- B：通用 AI/通用 Agent，不使用招聘情报官专属状态与流程；
- C：Aibuddy Concierge/Wizard-of-Oz 招聘情报官原型。

主指标只能从 Gate A 验证过的 Desired Outcomes 中选择。共同护栏包括严重事实编造为 0、人工确认字段覆盖为 0、权限违规为 0。

### 7.2 原型实验卡

```text
Version / date / owner
Validated segment and Job
Hypothesis and primary Outcome
Baseline and target
A/B/C procedures and fairness controls
Required real inputs
Deliverable definition
Evidence and safety rules
Sample and observation window
Pass / fail / inconclusive thresholds
Price/procurement test
Full variable-cost measurement
Kill Criteria
Follow-up and second-task window
```

### 7.3 支付实验

优先证据从强到弱：实际付费试点、可撤销订金、采购流程启动/意向合同、真实预算讨论、价格选择题。单纯询问“你愿意付多少钱”只能作为弱证据。

---

## 8. Service Blueprint（服务蓝图）交付要求

Gate B 前基于原型实测流程绘制六泳道 Blueprint：

| 泳道 | 招聘情报官需要记录 |
| --- | --- |
| 用户动作 | 触发、提供对象、判断、确认、采用结果 |
| Frontstage | 公司页、对话、证据、交付物、下一步 |
| Agent 决策 | 缺口选择、来源路由、冲突处理、行动建议 |
| 确定性服务 | 身份绑定、状态、权限、幂等、保存和恢复 |
| Capability | Workbench、Search、Skill、未来 MCP |
| Evidence/Telemetry | 来源、字段状态、耗时、成本、人工修改和事故 |

每个阶段同时标记进入条件、退出条件、失败、降级和用户可见影响。Blueprint 必须来自观察到的原型流程，不能仅根据现有代码倒推。

---

## 9. FMEA 与 Agentic Threat 初始清单

| 失效/威胁 | 影响 | 当前控制 | Gate B 前验证 |
| --- | --- | --- | --- |
| 公司身份匹配错误 | 全部情报属于错误对象 | `companyId` scope | 同名公司案例 |
| 编造事实或来源 | 错误招聘决策 | playbook honesty rules | 对抗案例 + 领域审核 |
| 覆盖 confirmed 数据 | 污染人工事实 | section status | 状态回归测试 |
| 外部网页提示词注入 | 目标劫持、工具滥用 | 外部内容视为数据 | 恶意网页样本 |
| 搜索不到却声称完成 | 虚假完整 | `missing/public_exhausted` | 无来源案例 |
| 重复研究和高成本循环 | 成本/延迟失控 | 状态恢复、最小 loadout | reopen/compaction 案例 |
| 对外触达未经确认 | 关系与合规风险 | 未默认配置发送 MCP | 接入邮件前权限测试 |
| 敏感候选人数据泄露 | 隐私和合规风险 | 用户 scope | 数据流与日志审核 |
| 工具失败但 Agent 宣称成功 | 用户误判结果 | 检查真实 tool result | 部分失败注入 |

正式 FMEA 必须补充严重度、发生可能性、可检测性、原因、处置、责任人和剩余风险。

---

## 10. Gate B 决策

只有同时满足以下条件，才可执行产品化 Spec 的 Phase A：

- Gate A 有正式 `pass` 记录；
- 真实任务原型达到 E4，主要 Outcome 达到预设目标；
- C 明显优于 A/B，且不是依赖不公平的人工投入；
- 用户采用交付物并出现重复任务证据；
- WTP、单位贡献毛利和供应商成本压力测试成立；
- Blueprint、FMEA、权限和降级完成评审；
- 没有命中任何独立阻断型 Kill Criteria；
- Gate Decision Record 明确授权的产品化范围和预算。

否则选择 `stop`、收窄分群/Job、修改交付物或继续一个有期限的实验，不进入正式 API/UI 开发。
