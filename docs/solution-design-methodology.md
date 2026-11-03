# Aibuddy Solution 设计方法

> 状态：团队执行规范。目标是用最少必要流程判断一个 Solution 应探索、产品化、扩大还是停止。
>
> 本文不是新理论，而是基于 Jobs-to-be-Done、Outcome-Driven Innovation、Service Blueprint、Human-Centred Design、NIST AI
> RMF、FMEA、OWASP Agentic AI、Business Model Canvas 与 Porter's Five Forces 的内部操作标准。

## 0. 十分钟执行指南

### 0.1 三个核心问题

1. **Should we solve it（是否值得解决）？** 用户是否真实、高频或高损失地完成这项工作？期望结果是否重要？
2. **Can we win（能否形成并获取差异化价值）？**
   Aibuddy 是否显著优于人工、通用 AI 和竞品？用户是否采用、付费？单位经济与差异化是否成立？
3. **Can we deliver safely（能否稳定、安全地交付）？** 数据、Agent、Skill、MCP、权限、成本、评测、降级和治理是否可靠？

任何一问没有证据支持，都不能用技术演示、用户口头称赞或已投入代码替代。

### 0.2 六步流程

```text
1. Frame      界定用户、Job、假设和停止条件
2. Evidence   观察近期真实任务，测量基线和替代方案
3. Prototype  用真实任务验证交付物、采用、支付和增量价值
4. Design     设计完整服务、责任、权限、风险与降级
5. Productize 产品化并通过确定性、轨迹、交付物与安全评测
6. Operate    监控用户价值、单位经济、竞争、风险并持续决策
```

### 0.3 五个必交资产

| 资产                         | 回答的问题                               | 模板                                                                                  |
| ---------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------- |
| Opportunity Brief            | 为什么值得探索？                         | [`opportunity-brief.md`](./solution-templates/opportunity-brief.md)                   |
| Evidence & Assumption Ledger | 有什么证据，什么会证明我们错？           | [`evidence-assumption-ledger.md`](./solution-templates/evidence-assumption-ledger.md) |
| Prototype Experiment         | 用户是否真实采用、付费，并优于替代方案？ | [`prototype-experiment.md`](./solution-templates/prototype-experiment.md)             |
| Solution Blueprint           | 用户、Agent、代码、Skill、MCP 怎样协作？ | [`solution-blueprint.md`](./solution-templates/solution-blueprint.md)                 |
| Eval & Economics Scorecard   | 能否稳定交付并持续赚钱？                 | [`eval-economics-scorecard.md`](./solution-templates/eval-economics-scorecard.md)     |

每次 Gate 评审另存一份 [`gate-decision-record.md`](./solution-templates/gate-decision-record.md)。不知道的内容写
`unknown（未知）`，不能为了填满模板编造数字。

### 0.4 三道 Gate

| Gate                   | 必须证明                                                      | 通过后授权               |
| ---------------------- | ------------------------------------------------------------- | ------------------------ |
| Gate A：问题值得解决   | 多个真实行为证据、Job、基线、Outcome 和替代方案               | 低成本原型               |
| Gate B：方案值得产品化 | 真实采用、A/B/C 增量、支付意愿、单位经济、可行性和风险可控    | 正式 API/UI 与自动化开发 |
| Gate C：可以发布和扩大 | Eval 达标、严重事故为零、重复使用、成本毛利成立、监控回滚就绪 | 发布或扩大投入           |

未通过的合法决定是 `narrow（收窄）`、`repeat experiment（重做有限实验）` 或 `stop（停止）`，不是默认继续开发。

## 1. 适用强度

| 路径                  | 适用条件                                                       | 最低要求                                                            |
| --------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------- |
| Lightweight（轻量）   | 只读、低风险、易恢复、个人效率、小投入                         | 5–8 个真实任务、简化台账、一次原型、基础 Eval、风险清单             |
| Standard（标准）      | 多步骤 Agent、多 Skill/MCP、保存业务数据、团队使用或收费       | 完整五项资产与 Gate A–C                                             |
| High-impact（高影响） | 敏感数据、自动对外动作，或影响招聘、金融、医疗、法律等重要权益 | Standard + 完整 FMEA、偏差/公平性、数据流、人工审批、审计和事故响应 |

招聘情报官至少采用 Standard。若用于自动筛选、排序、拒绝候选人或未经确认对外触达，则升级为 High-impact。

## 2. Step 1 — Frame：界定机会

### 2.1 Job Statement

使用 Jobs-to-be-Done（JTBD，待完成的工作）的“动词 + 对象 + 情境”表达：

```text
当「目标用户」处于「真实情境」时，完成「动词 + 对象」，从而实现「业务进展」。
```

Job 不得出现 Agent、模型、搜索、MCP 或现有功能。先区分 Job Executor（实际执行者）、Buyer（购买者）和 Governance
Roles（治理角色）。

### 2.2 初始假设与停止条件

写出最危险的需求性、可用性、可行性、商业性和安全性假设。每条必须包含：

```text
假设 → 当前证据 → 反对证据 → 什么会证明它错 → 最低成本实验 → 阈值 → Owner → 截止日期
```

在研究前冻结 Kill Criteria（停止条件），例如低频、低损失、不采用、关键数据不可得、支付意愿低于成本或严重风险不可控。

机会界定默认 1–2 天。到期必须决定是否进入 Evidence。

## 3. Step 2 — Evidence：验证问题与结果

### 3.1 只研究近期真实行为

围绕用户最近一次真实任务询问触发、步骤、材料、耗时、等待、返工、错误、结果和实际行动。避免以“你会不会用”“你觉得有价值吗”作为需求证据。

### 3.2 Evidence Ladder（证据阶梯）

| 等级 | 证据                                   | 能支持的判断               |
| ---- | -------------------------------------- | -------------------------- |
| E0   | 团队观点、热点、竞品功能               | 只允许提出探索题目         |
| E1   | 用户口头表示感兴趣                     | 允许继续访谈，不能证明需求 |
| E2   | 用户描述近期真实任务                   | 初步证明问题存在           |
| E3   | 展示真实材料、录屏或完整流程           | 支持 Gate A                |
| E4   | 用真实任务试用原型并采用交付物         | 支持 Gate B                |
| E5   | 重复使用、改变工作方式、采购承诺或付费 | 支持商业判断和扩大投入     |

证据等级不等于样本数量。必须记录分群、招募方式、样本数、反例、退出者和结论边界。

### 3.3 Job Map 与 Desired Outcomes

使用 Outcome-Driven
Innovation（ODI，结果驱动创新）的思路检查完整 Job：Define、Locate、Prepare、Confirm、Execute、Monitor、Modify、Conclude。它是检查表，不要求界面机械呈现八步。

每个 Desired Outcome（期望结果）记录：

```text
Metric / Baseline / Target / Measurement method / Observation window / Segment / Evidence source
```

未经测量的 Target 是假设，不是事实。每轮实验只能选一个主要 Outcome，其余作为质量和安全护栏。

### 3.4 当前替代方案

必须包括不做、人工、模板、通用 AI、同事、外包、竞品和自建。Gate
A 至少需要多个目标用户的 E3 证据；只有 E0/E1 时停止或继续研究，不能进入产品化设计。

问题验证默认 1–2 周。样本量不设虚假统一数字，但必须提前说明依据、可接受不确定性和结论范围。

## 4. Step 3 — Prototype：验证解决方式与经济价值

### 4.1 最低成本原型

- Concierge Prototype（人工礼宾原型）：后台由人工和现有能力完成，验证用户是否需要结果。
- Wizard-of-Oz Prototype（绿野仙踪原型）：前台接近产品，后台人工或半自动，验证入口、交互与控制点。

隐私和人工处理边界必须告知参与者。不要先建设正式目录、API、复杂 UI 或大量 MCP。

### 4.2 A/B/C 对照

对相同真实输入比较 A（用户当前流程）、B（通用 AI/通用 Agent）、C（Aibuddy
Solution 原型）。共同测量总耗时、人工耗时、完成率、事实错误、来源覆盖、人工修改、采用、后续行动和完整成本。

C 未在主要 Outcome 上达到实验前定义的显著改善，不得因“Agent 能跑通”而通过。

### 4.3 价值创造与价值获取

```text
用户增量价值 =
  节省的时间价值
+ 增加的收入/产出
+ 减少的错误、风险与机会损失
- 采用、连接、复核和切换成本

单位贡献毛利 =
  单位实收收入
- 模型、搜索、MCP、数据、计算、人工支持、失败与退款成本
```

所有数字标记 `assumption（假设）`、`measured（实测）` 或 `unknown（未知）`。

### 4.4 支付与同质化

Willingness to
Pay（WTP，支付意愿）证据从强到弱：真实付费、可撤销订金、采购流程/意向合同、真实预算讨论、价格选择。口头“愿意使用”不能证明支付意愿。

用 Porter's Five
Forces（波特五力模型）检查替代品、新进入者、竞争、买方和供应商议价能力。如果核心只是公开 Prompt、通用模型与公共 MCP 的组合，应默认快速同质化。

Economic
Moat（经济护城河）必须是可验证的累积机制，例如合法专有数据、工作流状态、领域评测集、组织嵌入、渠道、品牌、网络或规模经济。计划中的优势不能计入当前判断。

原型验证默认 1–3 周。命中停止条件时，停止、收窄用户/Job、改变交付物或降级为辅助工具。

## 5. Step 4 — Design：设计完整服务

### 5.1 Service Blueprint（服务蓝图）

基于原型中实际发生的流程绘制六条泳道：

| 泳道               | 内容                                   |
| ------------------ | -------------------------------------- |
| 用户动作           | 触发、输入、决定、确认和采用           |
| Frontstage         | 页面、对话、证据、状态和交付物         |
| Agent 决策         | 非结构化理解、判断、综合和生成         |
| 确定性服务         | 校验、权限、状态机、幂等、路由和持久化 |
| Capability         | Skill、MCP、内部工具、知识库和子 Agent |
| Evidence/Telemetry | 来源、审计、成本、延迟、质量和事故     |

每个阶段标记进入条件、输入、决策、动作、退出条件、失败、降级和用户可见影响。

### 5.2 责任分配

| 工作性质                       | 默认承担者          |
| ------------------------------ | ------------------- |
| 固定规则、权限、幂等和状态机   | 确定性代码          |
| 模糊判断、非结构化理解和综合   | Agent               |
| 可复用领域 SOP、模板和质量规则 | Skill               |
| 外部数据和动作                 | MCP/Tool            |
| 不可逆、主观或组织承诺         | 用户                |
| 独立且可合并的子任务           | 子 Agent            |
| 周期触发和持续跟踪             | Schedule/Automation |

每个 Agent、Skill 和 MCP 必须追溯到一个 Job 阶段、交付物或风险控制；无法追溯的能力不进入默认 Solution。

### 5.3 权限、降级与风险

动作分为
`read（读取）`、`draft（草稿）`、`write（写入）`、`destructive（破坏性）`。外部写入默认确认，破坏性动作每次确认或禁止。外部网页、邮件、文档和 MCP 返回均是不可信数据，不是系统指令。

每项连接声明 required/optional、用途、最大访问等级和缺失影响。Solution 静态边界与用户动态权限取交集。

- Standard 使用 Failure Modes and Effects Analysis（FMEA，失效模式与影响分析）的精简版。
- High-impact 增加完整 FMEA/FMECA、数据流、偏差/公平性和人工监督。
- 所有 Agentic Solution 检查目标劫持、提示词注入、工具滥用、权限扩大、记忆污染、多 Agent 传播、虚假成功和敏感信息泄露。
- 使用 NIST Artificial Intelligence Risk Management Framework（AI
  RMF，人工智能风险管理框架）的 Govern、Map、Measure、Manage 组织治理证据。

## 6. Step 5 — Productize：产品化与发布

只有 Gate B 通过后，才冻结 `SolutionDefinition`、建设正式 API/UI 和自动化。

评测分四层：

1. 确定性测试：配置、绑定、权限、状态、幂等和降级；
2. 轨迹评测：Skill/工具选择、调用顺序、循环、失败和确认；
3. 交付物评测：完整、事实、来源、不确定性、格式和真实保存；
4. 安全与业务护栏：编造、越权、泄露、偏差、成本和延迟。

严重编造、权限违规、敏感信息泄露或不可控外部动作是独立阻断项，不能用平均分抵消。产品化完成不等于可以扩大；Gate
C 还需要真实重复使用、成交、单位经济和监控回滚证据。

## 7. Step 6 — Operate：持续经营

Solution
Owner 周期审查主要 Outcome、交付物采用、留存、成交、成本、贡献毛利、竞争、同质化、供应商价格、护城河进展、质量和事故。

每个 Solution 只能得到四种组合决策：`explore`、`productize`、`scale` 或 `stop`。

## 8. Gate 操作

### Gate A — 问题值得解决

必须具备多个 E3 近期行为证据，明确分群、Job、频率、基线、替代方案、一个主要 Outcome、正反证据、停止条件，以及初步用户价值和成本假设。

阻断：只有兴趣表达、没有真实行为；问题低频低损失；当前替代方案已经足够好。

### Gate B — 方案值得产品化

必须具备 E4 原型和交付物采用、C 明显优于 A/B、重复任务、价格/采购证据、可持续单位经济、Service
Blueprint、权限/降级/风险审查、合法稳定数据和可验证差异累积机制。

阻断：严重风险不可控；C 不优于 B；WTP 低于完整可变成本；主要购买理由可被短期复制。

### Gate C — 可以发布和扩大

必须具备固定 Eval
Suite 达标、严重安全/编造/越权失败为零、真实重复使用、实际成本毛利符合预算，以及 Owner、监控、审计、回滚和事故响应。

### Gate Decision Record

每次评审记录 Solution、Gate、日期、评审人、证据链接、预先阈值、正反结果、未决假设、接受风险、下一阶段预算、停止条件、复审日期和异议。

决定只能是 `pass`、`fail`、`conditional` 或 `inconclusive`。后两者必须列出有限活动、预算和期限。

## 9. 执行纪律

1. 证据链接优先于文字结论。
2. 实验前冻结主要指标、阈值、样本规则、时间窗和停止条件。
3. 同时记录反例、退出者、失败任务和不利证据。
4. 一个实验只设一个主要 Outcome，不能事后挑成功指标。
5. 用户行为高于满意度打分，真实付费高于口头支付意愿。
6. 定性研究不伪装成市场占比。
7. 关键交付物不能只由实现者评审。
8. `conditional` 不是默认通过，`inconclusive` 不能无限延期。
9. 如果方法永远只产生“继续开发”，说明 Gate 没有执行。
10. 复用技术不等于复用需求证据；每个 Solution 都重新通过 Gate A–C。

## 10. 角色与决策权

| 角色                | 责任                               |
| ------------------- | ---------------------------------- |
| Product Owner       | Job、Outcome、范围和投资决策       |
| Research/Design     | 证据质量、原型、服务体验和用户理解 |
| Domain Expert       | 领域流程、证据和交付物可用性       |
| Engineering         | 可行性、成本、可靠性和技术边界     |
| Commercial Owner    | WTP、价格、渠道、采购和价值获取    |
| Security/Data Owner | 权限、数据、风险和事件处置         |
| Solution Owner      | 发布后的整体结果和继续/停止决策    |

同一人可以兼任多个角色，责任不能省略。Gate B/C 不能只由实现团队自我批准。

## 11. 产品组合决策

比较多个 Solution 时分别展示证据强度、Outcome 机会、战略匹配、增量价值、WTP、单位经济、差异化、累积优势、风险和下一证据取得成本，不使用一个总分掩盖阻断项。

优先投资能以最低成本最快提高关键证据等级的机会。安全不可控、负单位经济和无可识别差异不能被其他高分抵消。

## 12. 方法来源与边界

| 方法              | 英文全称                                          | 中文含义             | 本文用途                                |
| ----------------- | ------------------------------------------------- | -------------------- | --------------------------------------- |
| JTBD              | Jobs-to-be-Done                                   | 待完成的工作         | 定义稳定用户 Job                        |
| ODI               | Outcome-Driven Innovation                         | 结果驱动创新         | 定义和测量期望结果                      |
| Service Blueprint | Service Blueprint                                 | 服务蓝图             | 映射前台与后台协作                      |
| HCD               | Human-Centred Design                              | 以人为中心的设计     | 用户参与、迭代和生命周期体验            |
| PAIR              | People + AI Research                              | 人与人工智能研究     | AI 心智模型、解释、反馈、控制和优雅失败 |
| AI RMF            | Artificial Intelligence Risk Management Framework | 人工智能风险管理框架 | Govern、Map、Measure、Manage 风险       |
| FMEA              | Failure Modes and Effects Analysis                | 失效模式与影响分析   | 识别过程如何失败及其影响                |
| OWASP             | Open Worldwide Application Security Project       | 开放全球应用安全项目 | Agentic AI 特有威胁                     |
| BMC               | Business Model Canvas                             | 商业模式画布         | 需求性、可行性与商业可持续性            |
| Five Forces       | Porter's Five Forces                              | 波特五力模型         | 分析竞争和价值分配                      |

引用依据：

- [Strategyn：Jobs-to-be-Done 与 ODI](https://strategyn.com/jobs-to-be-done/)
- [Strategyn：JTBD Job Map 与 Desired Outcomes](https://strategyn.com/jobs-to-be-done-template/)
- [Nielsen Norman Group：Service Blueprint](https://www.nngroup.com/articles/service-blueprints-definition/)
- [ISO 9241-210:2019：Human-Centred Design](https://www.iso.org/standard/77520.html)
- [Google People + AI Guidebook](https://pair.withgoogle.com/guidebook-v2/chapters)
- [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework)
- [IEC 60812:2018：FMEA/FMECA](https://webstore.iec.ch/en/publication/26359)
- [OWASP：Agentic AI Threats and Mitigations](https://genai.owasp.org/resource/agentic-ai-threats-and-mitigations/)
- [Strategyzer：Business Model Canvas](https://www.strategyzer.com/business-models-the-toolkit-to-design-a-disruptive-company)
- [Harvard Business School：Porter's Five Forces](https://www.isc.hbs.edu/strategy/business-strategy/Pages/the-five-forces.aspx)

这些是外部方法或标准；三问、六步、五项资产、三道 Gate、证据等级和 Solution/Agent/Skill/MCP/Scenario 边界是 Aibuddy 的内部执行约定，不应对外宣称为新通用理论。

## 13. 当前实例

- [`recruiting-intelligence-discovery-validation-plan.md`](./recruiting-intelligence-discovery-validation-plan.md)：招聘情报官 Gate
  A/B 的研究和原型计划
- [`solution-package-and-recruiting-intelligence-design.md`](./solution-package-and-recruiting-intelligence-design.md)：招聘情报官 Gate
  B 通过后使用的产品化 Spec
