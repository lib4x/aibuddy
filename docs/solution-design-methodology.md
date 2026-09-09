# Aibuddy Solution 设计方法

> 状态：团队方法规范。所有系统 Solution 在进入实现前都应完成本文要求的设计资产。
>
> 本文不是一套新发明的通用理论。它把已有且可引用的方法组合成适合 Agent 产品的实施流程，并明确 Aibuddy 自己增加的工程约定。

---

## 0. 结论与方法来源

目前没有一个被行业普遍接受的单一框架，能够完整覆盖以下全部问题：

- 用户为什么需要一个 Solution；
- 怎样定义可衡量的结果；
- 用户、Agent、确定性代码和外部服务如何协作；
- 如何设计 AI 的解释、反馈、控制和失败体验；
- 如何治理模型风险、工具权限和外部内容；
- 如何用离线评测与线上指标决定是否发布。

因此 Aibuddy 不另造一套声称普适的“Agent Solution 理论”，而采用下列成熟方法的组合：

| 设计问题 | 采用的方法 | 在 Aibuddy 中的用途 |
| --- | --- | --- |
| 用户真正要完成什么 | Jobs-to-be-Done（JTBD，待完成的工作） | 定义目标用户、核心 Job 和使用情境 |
| 怎样衡量做得更好 | Outcome-Driven Innovation（ODI，结果驱动创新）的 Desired Outcomes（期望结果） | 定义用户可感知、可度量的成功标准 |
| 工作怎样分阶段 | JTBD Job Map（工作地图） | 描述与具体产品方案无关的用户工作步骤 |
| 前台与后台如何协作 | Service Blueprint（服务蓝图） | 映射用户动作、界面、Agent、代码、Skill、MCP 与支持流程 |
| AI 体验怎样以人为中心 | ISO 9241-210、Google People + AI Guidebook（人与人工智能指南） | 定义成功、心智模型、解释、反馈、控制和优雅失败 |
| AI 风险怎样治理 | NIST Artificial Intelligence Risk Management Framework（NIST AI RMF，美国国家标准与技术研究院人工智能风险管理框架） | 按 Govern、Map、Measure、Manage 管理全生命周期风险 |
| 过程可能怎样失效 | IEC 60812 Failure Modes and Effects Analysis（FMEA，失效模式与影响分析）/ Failure Modes, Effects and Criticality Analysis（FMECA，失效模式、影响与危害度分析） | 系统识别失效模式、影响、原因、检测和处置 |
| Agent/MCP 有哪些特有威胁 | Open Worldwide Application Security Project（OWASP，开放全球应用安全项目）的 Agentic AI 指南 | 补充目标劫持、工具滥用、外部内容注入和权限升级等威胁 |
| 用户价值能否变成企业价值 | Business Model Canvas（商业模式画布）与 Value Proposition Canvas（价值主张画布） | 检查需求性、可行性、商业可持续性、收入和成本结构 |
| 行业价值最终由谁获得 | Porter's Five Forces（波特五力模型） | 检查替代品、新进入者、竞争者、买方和供应商怎样分配价值 |

外部依据：

- [Strategyn：Jobs-to-be-Done 与 ODI](https://strategyn.com/jobs-to-be-done/)
- [Strategyn：JTBD Job Map 与 Desired Outcomes](https://strategyn.com/jobs-to-be-done-template/)
- [Nielsen Norman Group：Service Blueprint 定义](https://www.nngroup.com/articles/service-blueprints-definition/)
- [ISO 9241-210:2019：交互系统的人本设计](https://www.iso.org/standard/77520.html)
- [Google People + AI Guidebook](https://pair.withgoogle.com/guidebook-v2/chapters)
- [NIST AI Risk Management Framework](https://www.nist.gov/itl/ai-risk-management-framework)
- [NIST AI RMF Playbook](https://www.nist.gov/itl/ai-risk-management-framework/nist-ai-rmf-playbook)
- [IEC 60812:2018：FMEA/FMECA](https://webstore.iec.ch/en/publication/26359)
- [OWASP：Agentic AI Threats and Mitigations](https://genai.owasp.org/resource/agentic-ai-threats-and-mitigations/)
- [Strategyzer：Business Model Canvas](https://www.strategyzer.com/business-models-the-toolkit-to-design-a-disruptive-company)
- [Strategyzer：Desirability、Feasibility 与 Viability 假设验证](https://www.strategyzer.com/library/how-to-systematically-reduce-the-risk-uncertainty-of-new-ideas)
- [Harvard Business School：Porter's Five Forces](https://www.isc.hbs.edu/strategy/business-strategy/Pages/the-five-forces.aspx)

### 0.1 哪些是外部方法，哪些是内部约定

必须避免把内部工作流程包装成外部公认标准：

- JTBD、ODI、Service Blueprint、ISO 9241-210、NIST AI RMF、FMEA 和 OWASP 是引用的方法或标准。
- `SolutionDefinition`、Solution Canvas、四道决策门、能力追踪矩阵以及 Agent/Skill/MCP/Scenario 的边界，是 Aibuddy 为落地这些方法制定的内部规范。
- 对外可以说“基于 JTBD、Service Blueprint 和 NIST AI RMF 设计”，不应说“Aibuddy 发明了新的通用 Solution 方法论”。

### 0.2 术语与缩写表

首次阅读时以本表为准；正文在首次出现后使用简称。

| 简称/术语 | 英文全称 | 中文含义 | 本文中的作用 |
| --- | --- | --- | --- |
| JTBD | Jobs-to-be-Done | 待完成的工作/用户要完成的任务 | 把分析单位从产品功能转为用户工作 |
| ODI | Outcome-Driven Innovation | 结果驱动创新 | 用可衡量的期望结果识别未满足需求 |
| Job | Job-to-be-Done | 用户要完成的一项工作 | 不等同于职位，也不等同于产品功能 |
| Job Executor | Job Executor | 工作执行者 | 实际完成这项工作的人 |
| Job Statement | Job Statement | 工作陈述 | 用稳定、与实现无关的方式描述 Job |
| Job Map | Job Map | 工作地图 | 描述完成一项 Job 的通用阶段 |
| Desired Outcome | Desired Outcome | 期望结果 | 用户衡量工作是否完成得更好的标准 |
| Service Blueprint | Service Blueprint | 服务蓝图 | 映射用户可见交互和后台协作过程 |
| Frontstage | Frontstage | 前台/用户可见部分 | 页面、对话、确认与交付物 |
| Backstage | Backstage | 后台/用户不可见部分 | Agent、服务、数据、工具与支持流程 |
| HCD | Human-Centred Design | 以人为中心的设计/人本设计 | 贯穿系统生命周期理解用户、验证设计 |
| PAIR | People + AI Research | 人与人工智能研究 | Google 的人本 AI 设计方法与实践集合 |
| NIST | National Institute of Standards and Technology | 美国国家标准与技术研究院 | AI RMF 的发布机构 |
| AI RMF | Artificial Intelligence Risk Management Framework | 人工智能风险管理框架 | 用 Govern、Map、Measure、Manage 治理风险 |
| FMEA | Failure Modes and Effects Analysis | 失效模式与影响分析 | 分析过程如何失败及其影响和控制 |
| FMECA | Failure Modes, Effects and Criticality Analysis | 失效模式、影响与危害度分析 | 在 FMEA 基础上进一步评估危害程度 |
| IEC | International Electrotechnical Commission | 国际电工委员会 | IEC 60812 标准的发布组织 |
| ISO | International Organization for Standardization | 国际标准化组织 | ISO 9241-210、ISO/IEC 42001 等标准的发布组织 |
| OWASP | Open Worldwide Application Security Project | 开放全球应用安全项目 | 提供应用与 Agentic AI 安全风险指南 |
| Agentic AI | Agentic Artificial Intelligence | 智能体式人工智能 | 能规划、调用工具并执行多步动作的 AI 系统 |
| MCP | Model Context Protocol | 模型上下文协议 | 连接外部数据源和动作工具的开放协议 |
| Skill | Agent Skill | 智能体技能 | 可复用的专业流程、规则、脚本和资源包 |
| SOP | Standard Operating Procedure | 标准作业程序 | Skill 中可沉淀的稳定工作流程 |
| API | Application Programming Interface | 应用程序编程接口 | 软件系统之间的调用边界 |
| Eval | Evaluation | 评测 | 对轨迹、交付物、风险和业务结果的验证 |
| Fallback | Fallback | 降级方案 | 能力缺失或失败时仍可安全提供的替代路径 |
| WTP | Willingness to Pay | 支付意愿 | 用户为获得结果最多愿意付出的价值 |
| Value Creation | Value Creation | 价值创造 | Solution 相对替代方案新增的总价值 |
| Value Capture | Value Capture | 价值获取 | Aibuddy 能以收入、毛利、留存等方式保留的价值 |
| Unit Economics | Unit Economics | 单位经济模型 | 单用户或单次任务的收入、可变成本和贡献毛利 |
| BMC | Business Model Canvas | 商业模式画布 | 描述客户、价值主张、渠道、收入、成本和关键资源等商业逻辑 |
| Porter's Five Forces | Porter's Five Forces | 波特五力模型 | 分析行业竞争结构与价值如何在参与者之间分配 |
| Moat | Economic Moat | 经济护城河/可持续竞争优势 | 使差异化价值不容易被复制或竞争耗散的机制 |
| Evidence Ladder | Evidence Ladder | 证据阶梯/证据等级 | 区分团队观点、用户表态、真实行为和持续采用的可信度 |
| Assumption Ledger | Assumption Ledger | 假设台账 | 记录假设、证据、证伪条件、实验和决策 |
| Concierge Prototype | Concierge Prototype | 人工礼宾原型 | 先由人工完成后台工作，低成本验证用户是否需要结果 |
| Wizard-of-Oz Prototype | Wizard-of-Oz Prototype | 绿野仙踪原型 | 用户看到近似产品体验，后台暂由人工或半自动方式完成 |
| Kill Criteria | Kill Criteria | 停止条件 | 预先约定哪些证据出现时停止、缩小或改变方案 |

---

## 1. 总体流程

每个 Solution 按以下顺序设计：

```text
观察真实工作并建立证据等级
  → 提出初始 Job/Outcome 假设
  → 写证伪条件与停止条件
  → 验证 Problem 并校准 Job
  → 定义和验证 Desired Outcomes
  → 定义交付物和证据标准
  → 绘制 Job Map
  → 用低成本原型和对照组验证 Solution
  → 绘制完整 Service Blueprint
  → 分配人、Agent、代码、Skill、MCP 的责任
  → 设计权限、控制和降级
  → 执行 FMEA 与 Agentic Threat Modeling
  → 在实现前定义 Eval Suite
  → 通过探索门、问题门、方案门、发布门
  → 上线后持续 Measure 与 Manage
```

这是一条从结果向能力倒推的路径。禁止从“我们已经有哪个 MCP/Skill”出发拼 Solution，现有能力只能影响实现成本，不能反过来定义用户 Job。

### 1.1 五类验证不能相互替代

| 验证类型 | 英文 | 核心问题 | 最低证据 |
| --- | --- | --- | --- |
| 问题验证 | Problem Validation | 问题是否真实、频繁且足够严重 | 最近真实任务及其过程材料 |
| 结果验证 | Outcome Validation | 目标结果是否真的改善用户工作 | 基线、目标和用户采用证据 |
| 方案验证 | Solution Validation | 用户是否理解并愿意采用这种解决方式 | 真实任务原型，而非意向评价 |
| 商业验证 | Business Validation | 价值能否覆盖成本并形成重复使用或付费 | 留存、复用、承诺或付费证据 |
| 可行性验证 | Feasibility Validation | 数据、模型、权限、成本与延迟能否稳定交付 | 技术实验、风险评测和预算数据 |

Agent Eval 只能证明系统在样本上怎样运行，不能证明用户有这个问题；用户说“有兴趣”也不能证明方案可行。五类验证必须分别给出结论。

### 1.2 阶段纪律

- Problem Validation 未通过，不制作完整 Service Blueprint。
- Solution Validation 未通过，不冻结产品级 `SolutionDefinition`。
- 只有 Gate 2 通过才授权产品化开发；此前只授权研究、数据探索和低成本原型。
- 任何阶段命中 Kill Criteria，都必须停止、缩小目标群体/Job 或改变交付物，不能默认转为“继续优化 Prompt”。

### 1.3 怎样实际使用本文

每个阶段必须有输入、产物、责任人与明确决策。没有产物链接或证据位置的 Gate 不得通过。

| 阶段 | 必要输入 | 必交产物 | 主责 | 决策 |
| --- | --- | --- | --- | --- |
| Gate 0 前 | 战略问题、初始观察 | 一页 Opportunity Brief、研究预算和最早停止条件 | Product Owner | 是否允许探索 |
| Gate 0→1 | 真实用户与近期任务 | Research Evidence、Assumption Ledger、Job Map、Outcome 基线 | Product + Research/Design + 领域专家 | 问题是否成立 |
| Gate 1→2 | 真实任务和当前替代方案 | 原型实验卡、A/B/C 结果、价格实验、经济模型、初版 Blueprint | Product + Design + Engineering + Commercial Owner | 方案是否值得产品化 |
| Gate 2→3 | 已冻结 Solution Spec | Eval & Risk Plan、FMEA、威胁模型、单位经济结果、上线与回滚计划 | Engineering + Product + Security/Data Owner | 是否发布 |
| 发布后 | 线上使用与事故数据 | 周期 Review、假设更新、版本决策和下架记录 | Solution Owner | 扩大、维持、修改或下架 |

角色可由同一人兼任，但责任不能消失：

- `Product Owner` 对 Job、Outcome、范围和投资决策负责；
- `Research/Design` 对证据质量、原型和用户可理解性负责；
- `Domain Expert` 对领域流程、证据与交付物可用性负责；
- `Engineering` 对可行性、成本、可靠性和技术边界负责；
- `Commercial Owner` 对价格、渠道、采购和价值获取负责；
- `Security/Data Owner` 对权限、数据、风险和事件处置负责；
- `Solution Owner` 对发布后的整体结果负责。

### 1.4 Gate Decision Record（决策记录）

每次 Gate 评审必须保存同一结构的记录：

```text
Solution / Gate / date / reviewers
Decision: pass | fail | conditional | inconclusive
Evidence links and evidence levels
Thresholds fixed before the experiment
Observed results, including negative evidence and exceptions
Unresolved assumptions and accepted risks
Budget and scope authorized for the next stage
Kill Criteria and next review date
Decision owner and dissenting opinions
```

`conditional` 只能授权明确列出的有限活动，并给出到期时间；不能等同于默认通过。`inconclusive` 必须说明是补样本、改实验还是停止，不能反复收集直到得到想要的答案。

### 1.5 技术价值不等于企业价值

技术先进、任务成功和公司价值是三个不同命题：

```text
技术能力
  → 是否改善用户 Outcome（价值创造）
  → 用户是否采用并愿意付费（价值验证）
  → Aibuddy 是否能在竞争中保留收入与毛利（价值获取）
  → 这种获取是否可持续（公司价值）
```

同质化供给充分、切换成本极低且竞争者能快速复制时，即使 Solution 创造了用户价值，利润也可能被价格竞争、模型供应商、渠道或客户议价能力拿走。Harvard Business School 对波特五力的说明强调，行业结构决定经济价值如何在参与者之间分配，新进入者、替代品、竞争和强势买方都会压低利润潜力。

因此每个 Solution 必须同时证明：

- **有效性**：真实改善核心 Desired Outcome；
- **稀缺性**：相同结果不是由大量同质化方案低成本提供；
- **价值获取**：用户愿意付费，且价格高于完整边际交付成本；
- **可防御性**：随使用积累的优势不容易被复制或迁移；
- **可扩张性**：新增收入不要求近似同比增加人工交付成本。

---

## 2. 第一步：建立证据与可证伪假设

### 2.1 Evidence Ladder（证据阶梯）

| 等级 | 证据 | 可以支持的判断 |
| --- | --- | --- |
| E0 | 团队观点、行业热点、竞品功能 | 只允许提出探索题目 |
| E1 | 用户表示感兴趣、认可概念 | 可以继续访谈，不能证明需求 |
| E2 | 用户描述最近发生的真实任务及痛点 | 初步支持问题存在 |
| E3 | 用户展示真实文档、表格、消息、录屏或完整流程 | 支持进入问题验证评审 |
| E4 | 用户投入时间，用真实任务试用原型并采用交付物 | 支持方案验证 |
| E5 | 用户重复使用、改变工作方式、承诺采购或付费 | 支持商业验证 |

证据等级不代表样本数量。一个 E4 样本不能代表整个目标群体；每项结论还必须记录样本数、分群、招募方式和反例。

Gate 1 原则上至少需要多个目标用户的 E3 证据。只有 E0/E1 的想法不能进入产品化设计。

### 2.2 Assumption Ledger（假设台账）

每个 Solution 从探索开始维护假设台账：

| 字段 | 含义 |
| --- | --- |
| `assumption` | 我们相信什么，必须是可被推翻的陈述 |
| `type` | desirability、usability、feasibility、viability 或 safety |
| `evidence` | 当前支持和反对证据 |
| `evidenceLevel` | E0–E5 |
| `risk` | 假设错误的影响 |
| `falsification` | 什么观察会证明或强烈表明它错误 |
| `experiment` | 最低成本的验证方式 |
| `threshold` | 通过、失败和无结论的量化边界 |
| `deadline` | 必须得出决策的日期 |
| `owner` | 决策责任人 |
| `decision` | pending、passed、failed 或 inconclusive |

假设不能写成无法失败的愿景。例如“用户希望更高效”不可证伪；“目标招聘顾问每周至少两次收集目标公司情报，当前单次中位耗时超过 45 分钟”可以验证。

### 2.3 Kill Criteria（停止条件）

在实验开始前写停止条件，避免沉没成本改变判断。通用类别包括：

- 目标用户近期实际执行该 Job 的比例低于阈值；
- 当前耗时、风险或不满意度明显低于预期；
- 原型交付物采用率低于阈值；
- 用户仍需重新完成大部分工作；
- 关键数据无法合法、稳定或经济地取得；
- 重复使用、付费或组织采购意愿达不到阈值；
- 单次成本、延迟或人工介入使方案不具备可持续性；
- 无法把严重安全风险降低到发布标准。

命中停止条件后的合法决策只有：停止、缩小用户分群、缩小 Job、改变交付物或降级为辅助工具。继续投入必须产生新的证据和新的评审决策。

### 2.4 防止“验证”被做成论证

- 在实验开始前冻结主要指标、阈值、样本规则、观察窗口和停止条件；
- 同时记录支持证据、反对证据、退出者和未完成任务，不能只展示成功案例；
- 用户主动行为的权重高于满意度打分，真实付费/采购承诺高于“愿意付费”的口头回答；
- 不允许在同一批结果出来后改变主要指标或用户分群；如需改变，建立新实验版本；
- Agent 输出质量的评审者不能只由实现者担任；关键案例需要领域专家或目标用户复核；
- 样本量不设一个适用于所有 Solution 的虚假统一数字，但必须在实验前说明选择依据、可接受不确定性和结论边界；
- 定性研究用于发现 Job、语言和未知变量，不应伪装成市场占比；量化结论需要匹配的抽样和统计设计。

---

## 3. 第二步：用 Jobs-to-be-Done（JTBD，待完成的工作）定义用户工作

### 3.1 定义 Job Executor 与情境

至少区分：

- `job executor`：实际完成工作的人；
- `purchase decision maker`：决定是否采用或付费的人；
- `support/governance roles`：提供数据、审批、合规或运营支持的人。

不要用宽泛画像代替 Job。例如“HR 用户”不是 Job，“评估某个目标公司是否值得投入招聘资源”才是。

### 3.2 Job Statement

采用 JTBD 的“动词 + 对象 + 情境限定”格式：

```text
在「情境」下，完成「动词 + 对象」，从而实现「业务进展」。
```

要求：

- 描述用户要完成的工作，而不是当前产品功能；
- 不出现 Agent、MCP、搜索、模型等实现词；
- 在技术变化后仍然成立；
- 范围足够完整，能产生可复用需求，但不能大到无法验收。

招聘情报官示例：

> 当招聘顾问决定是否开发一个目标公司时，建立可信的公司与招聘态势判断，从而决定投入优先级和下一步行动。

### 3.3 Job Map

可参考 ODI 的通用八步：Define、Locate、Prepare、Confirm、Execute、Monitor、Modify、Conclude。Aibuddy 不要求界面机械展示八步，但设计者必须检查是否遗漏了准备、确认、监控和收尾。

招聘情报官映射示例：

| Job Map 阶段 | 用户工作 |
| --- | --- |
| Define | 明确研究哪家公司、目的和决策范围 |
| Locate | 找到内部档案、公开来源、职位和历史信号 |
| Prepare | 判断已有信息、缺口、可信度和研究顺序 |
| Confirm | 核对公司身份、关键冲突和人工锁定字段 |
| Execute | 补充档案、识别招聘信号、形成判断 |
| Monitor | 观察职位、组织与业务信号变化 |
| Modify | 根据新证据修订结论和优先级 |
| Conclude | 保存可追溯档案并决定下一步动作 |

### 3.4 Desired Outcome（期望结果）

Outcome 应描述用户衡量工作好坏的指标，而不是某个功能。建议使用方向明确的表达：

```text
最小化/最大化「可度量对象」在「情境」下的「时间、概率、数量、准确度或成本」。
```

示例：

- 最小化判断目标公司是否值得继续开发所需的时间；
- 最小化重要结论缺少可靠来源的比例；
- 最小化重复收集已经确认信息的次数；
- 最大化下一步行动被招聘顾问直接采用的比例。

设计阶段先通过访谈和真实任务定性发现 Outcome；当要决定市场优先级时，再按 ODI 思路调查其重要度和当前满意度。不要伪造未经用户研究支持的量化需求。

每个进入决策门的 Outcome 还必须记录：

```text
Metric：衡量什么
Baseline：当前基线
Target：期望目标
Measurement method：怎样测量
Observation window：观察周期
Segment：适用用户分群
Evidence source：证据来源
```

示例：“减少研究时间”不足以通过评审；应表达为“每周开发两个以上新客户的猎头顾问，形成初步公司判断的中位耗时从 55 分钟降到 15 分钟以内，同时关键事实来源覆盖率不低于 95%，连续观察两周”。数字在验证前是目标，不得写成已证实事实。

### 3.5 当前替代方案与对照组

必须研究用户现在怎样完成 Job，包括：不做、人工、模板、搜索引擎、通用 AI、同事、外包和竞品。Solution 必须说明自己在哪个核心 Outcome 上明显优于当前替代方案。

验证至少比较：

```text
A：用户当前流程
B：通用 AI/通用 Agent
C：Aibuddy Solution 原型
```

比较总耗时、人工耗时、事实错误、来源覆盖、人工修改量、采用率和总成本。没有对照组时，“Agent 完成了任务”不能证明 Solution 创造了增量价值。

### 3.6 经济价值假设

每个 Solution 在 Gate 1 前建立粗略价值模型，在 Gate 2 前用真实实验校准：

```text
用户增量价值 =
  节省的时间价值
+ 增加的收入/产出
+ 减少的错误、风险与机会损失
- 采用、连接、复核和切换成本

Aibuddy 单位贡献毛利 =
  单位实收收入
- 模型推理成本
- 搜索/MCP/外部 API 成本
- 存储与计算可变成本
- 单位人工交付和支持成本
- 退款、失败与风险准备
```

模型中所有数字都必须标记 `assumption`、`measured` 或 `unknown`，不能以虚假精度包装未知信息。

### 3.7 同质化与竞争结构检查

使用 Porter's Five Forces（波特五力模型）检查价值会被谁拿走：

| 竞争力量 | Solution 必须回答 |
| --- | --- |
| 替代品威胁 | 用户用通用 AI、模板、人工或竞品能否得到近似结果？ |
| 新进入者威胁 | 竞争者复制同一 Agent、Skill 和 MCP 组合需要多久、多少钱？ |
| 现有竞争强度 | 市场是否主要按价格竞争，差异能否被用户识别和验证？ |
| 买方议价能力 | 客户是否能轻易切换、压价或自行搭建？ |
| 供应商议价能力 | 模型、搜索、数据和 MCP 供应商能否抬价或直接进入市场？ |

如果核心能力只是公开 Prompt、通用模型和同一批公共 MCP 的组合，应默认它会迅速同质化。此时不能把“技术复杂”当作 Moat（经济护城河）。

### 3.8 可防御性假设

可持续差异必须来自真实累积机制，而不是形容词。可验证的候选包括：

- 专有且合法获得的数据或反馈闭环；
- 深度嵌入工作流产生的状态、审计和协作网络；
- 随使用提高质量的领域评测集与经过验证的流程；
- 组织级权限、治理、部署和可靠性能力；
- 品牌、渠道、分销或生态位置；
- 规模经济或显著更低的单位交付成本；
- 真实迁移成本，但不能依赖恶意锁定或阻止数据导出。

每项 Moat 假设都必须写入 Assumption Ledger：当前证据、复制时间、复制成本、优势增长机制和失效条件。尚未形成的护城河只能叫“计划建立的优势”，不能计入当前估值判断。

### 3.9 价值获取门槛

Gate 2 前至少验证：

- 用户不是只称赞，而是投入真实任务、持续使用或做出采购承诺；
- WTP（Willingness to Pay，支付意愿）来自价格实验、付费试点、意向合同或真实预算讨论；
- 与免费/低价替代品相比仍有清楚的购买理由；
- 单位贡献毛利在保守情景下为正，或有可信的规模改善路径；
- 获客、实施、支持和合规成本没有被遗漏；
- 模型或数据供应商涨价后，价值不会全部转移给上游。

“用户节省了很多时间，因此一定愿意按该价值付费”不是有效推论；价值创造和价值获取必须分别验证。

---

## 4. 第三步：定义交付物和证据标准

### 4.1 交付物优先

每个 Solution 必须有一个主要交付物，最多有少量辅助交付物。没有可验收交付物的 Solution 通常只是聊天角色。

每项交付物记录：

- 内容与格式；
- 消费者和使用场景；
- 必需或可选；
- 保存位置；
- 一次性、持续更新或周期生成；
- 完整性、事实性、时效性和可执行性标准。

### 4.2 证据状态

生成内容不能统一视为事实。设计时至少区分：

```ts
type EvidenceStatus = "sourced" | "inferred" | "user_confirmed" | "missing";
type FreshnessStatus = "fresh" | "stale" | "unknown";
type ConflictStatus = "none" | "conflicting";
```

这组类型是 Aibuddy 的内部实现约定，不是 JTBD 或 NIST 的标准字段。其目的在于让可信度可保存、可展示、可评测。

可靠完成度不能等同于字段填满率：诚实的 `missing` 优于无依据的“完整答案”。

---

## 5. 第四步：用 Service Blueprint（服务蓝图）设计完整服务

Service Blueprint 区分用户可见的 frontstage 和不可见的 backstage。对 Aibuddy，建议使用六条泳道：

| 泳道 | 内容 |
| --- | --- |
| 用户 Job/动作 | 用户此刻要完成什么、输入或决定什么 |
| Frontstage | 页面、对话、交付物、连接和确认体验 |
| Agent 决策 | 需要模型处理的模糊判断与内容综合 |
| 确定性服务 | 状态机、权限、校验、持久化、幂等和路由 |
| Capability | Skill、MCP、内部工具、知识库和子 Agent |
| Evidence/Telemetry | 来源、审计、步骤、成本、延迟和评测信号 |

每个阶段同时定义：

- 进入条件；
- 输入与当前状态；
- 需要做出的决策；
- 可执行动作；
- 用户可见反馈；
- 退出条件；
- 失败与降级路径。

Blueprint 必须表达服务协作，不应退化为工具调用时序图。具体 API/工具时序可以在技术设计中另画。

---

## 6. 第五步：分配人、Agent 与系统责任

### 6.1 责任分配原则

| 工作性质 | 默认承担者 |
| --- | --- |
| 固定校验、权限、幂等、状态机 | 确定性代码 |
| 非结构化理解、路径判断、信息综合 | Agent |
| 可复用领域 SOP、模板、质量检查表 | Skill |
| 外部系统数据和动作 | MCP/Tool |
| 不可逆、主观或代表组织承诺的决定 | 用户 |
| 大量独立且可合并的子任务 | 子 Agent |
| 周期触发和持续跟踪 | Schedule/Automation |

### 6.2 判断是否应由 Agent 承担

满足越多项，越适合 Agent：

- 输入非结构化或不完整；
- 存在多个合理路径，需要结合上下文判断；
- 结果可以依据 rubric 评测；
- 错误可检测、可恢复或可由人复核；
- Agent 带来的收益高于延迟、成本和不确定性。

规则固定且结果唯一时优先使用普通代码。高风险且难以验证的步骤，不因“模型能力强”而自动授权。

### 6.3 能力追踪矩阵

每项 Agent、Skill、MCP 必须追溯到某个工作阶段、交付物或风险控制：

| 工作阶段 | 用户 Outcome | 所需能力 | 实现 | 缺失影响 | 降级 |
| --- | --- | --- | --- | --- | --- |
| 获取公司事实 | 缩短查证时间 | 公网研究 | 搜索工具 | 覆盖下降 | 分析已有数据并声明范围 |
| 保存档案 | 降低重复劳动 | Workbench | 内部工具 | 无持久成果 | 阻止完整交付 |
| 候选人触达 | 缩短行动时间 | 邮件 | MCP | 不能发送 | 只生成草稿 |

不能被追溯的默认能力不得进入 Solution。GitHub Star、流行度和技术新颖度只能作为候选发现信号。

---

## 7. 第六步：按人本 AI 原则设计交互

ISO 9241-210 要求在交互系统生命周期中采用人本设计；Google PAIR 将 AI 产品设计具体拆成用户需求与成功定义、数据与评测、心智模型、解释与信任、反馈与控制、错误与优雅失败。Aibuddy 将这些要求落实为：

### 7.1 启动前

- 用结果描述 Solution，而不是罗列技术构件；
- 说明需要读取的数据和可能执行的动作；
- 说明哪些能力受限、哪些连接缺失；
- 给用户符合实际的自动化预期。

### 7.2 运行中

- 对关键事实展示来源、时间和不确定性；
- 用户能看见当前阶段、已完成内容和待决事项；
- 反馈应说明会改变本次结果、长期偏好还是都不会改变；
- 不用频繁确认打断低风险工作。

### 7.3 失败时

- 说明失败在哪一步及其对交付物的影响；
- 保留已经验证和保存的进展；
- 给出重试、补连接、人工完成或缩小范围的路径；
- 绝不以流畅文本掩盖工具失败。

### 7.4 人工介入条件

只在以下情况默认要求用户介入：

- 不可逆、对外或代表组织承诺的动作；
- 多个合理选项涉及业务取舍；
- 关键事实无法从已授权能力获得；
- 风险政策要求人工审批。

---

## 8. 第七步：治理风险与失效模式

### 8.1 使用 NIST Artificial Intelligence Risk Management Framework（AI RMF，人工智能风险管理框架）

每个 Solution 都按四个函数维护证据：

| 函数 | Solution 设计问题 | 最低产物 |
| --- | --- | --- |
| Govern | 谁负责、什么政策适用、何时下架 | owner、版本、发布门、事件响应人 |
| Map | 谁受影响、在哪个情境使用、有哪些数据和风险 | context map、数据/工具边界、受影响角色 |
| Measure | 怎样检测质量、安全、偏差和失败 | eval suite、指标、阈值、人工复核规则 |
| Manage | 怎样处置、降级、监控和改进 | mitigation、fallback、监控、回滚和复盘 |

NIST AI RMF 是风险管理框架，不替代产品发现或具体 Agent 架构设计。

### 8.2 使用 Failure Modes and Effects Analysis（FMEA，失效模式与影响分析）

对关键工作阶段维护以下字段：

```text
功能/阶段
→ 失效模式
→ 局部和最终影响
→ 潜在原因
→ 现有预防控制
→ 现有检测控制
→ 严重度、发生可能性、可检测性
→ 处置与责任人
```

风险排序用于决定处理优先级，但不能只依赖一个乘积数字；严重度极高的权限越界或对外误操作，即使发生概率低，也需要独立发布门。

### 8.3 Agent/MCP 威胁补充

FMEA 之外，按 OWASP Agentic 指南至少检查：

- 外部内容导致目标或指令被劫持；
- Agent 使用超出任务范围的工具；
- MCP 工具升级后权限语义改变；
- 记忆或知识库被污染；
- 多 Agent 委派扩大权限或传播错误；
- 工具部分失败但 Agent 宣称成功；
- 重复、失控或不可逆动作；
- 敏感信息通过提示、日志或工具参数泄露。

---

## 9. 第八步：用低成本原型验证解决方式

在建设正式 API、目录、复杂 UI 或新增 MCP 前，优先使用真实任务验证交付物价值。

### 9.1 Concierge Prototype（人工礼宾原型）

用户提交真实任务，团队在后台用人工、现有 Agent 和少量脚本完成。用户看到真实交付物，但团队暂不自动化不稳定步骤。它验证的是：

- 用户是否真的提交任务；
- 交付物是否被采用；
- 哪些信息和判断真正重要；
- 用户是否愿意再次使用；
- 稳定流程是否已经出现。

### 9.2 Wizard-of-Oz Prototype（绿野仙踪原型）

提供接近正式产品的前台体验，后台暂由人工或半自动方式完成。它适合验证入口、交互、控制点和用户心智模型，但必须告知参与者试验涉及人工处理数据的事实和边界，不能以研究为由隐瞒隐私相关处理。

### 9.3 实验卡

每次原型实验必须在开始前记录：

```text
Hypothesis：要验证的假设
Segment：目标用户分群
Real task：使用什么真实任务
Current alternative：当前方案
Prototype：最低成本方案
Primary metric：主要指标
Guardrail metrics：质量与安全护栏
Pass / fail / inconclusive threshold：三类判断边界
Kill Criteria：停止条件
Sample and window：样本和观察周期
Owner and decision date：责任人与决策日期
```

禁止只问“你会不会使用”或让用户给 Demo 打分。优先观察是否提供真实输入、是否使用交付物、是否减少重复工作以及是否主动带来下一次任务。

---

## 10. 第九步：评测先于产品化实现

在开发开始前同时建立 Eval Plan。评测分四层：

### 10.1 确定性测试

- 定义和版本是否合法；
- required bindings/connections 是否校验；
- 权限是否正确取交集；
- 状态、幂等和恢复是否正确；
- 缺能力时是否按定义降级。

### 10.2 轨迹评测

- 是否加载正确 Skill；
- 是否先读状态再行动；
- 工具是否必要且参数正确；
- 是否出现循环或重复调用；
- 风险动作是否经过规定的控制点；
- 工具失败是否被正确处理。

### 10.3 交付物评测

- 必需内容是否完整；
- 事实是否有依据；
- 推断和缺失是否明确；
- 格式是否可直接使用；
- 是否真正保存或交付；
- 是否满足用户 Desired Outcomes 的代理指标。

### 10.4 业务评测

- 交付物采用率；
- 完成 Job 所需时间变化；
- 人工修改量；
- 后续行动接受率；
- 撤销、投诉和事故率；
- 留存和重复运行率。
- WTP、实际成交价格和付费转化；
- 单位贡献毛利与人工服务占比；
- 相对免费/低价替代品的胜率；
- 获客、实施、支持成本和回收周期；
- 供应商涨价或竞争降价后的压力测试结果。

前三层回答“能否发布”，第四层回答“是否值得继续投资”。

### 10.5 对照评测

对照组使用相同输入、质量约束和观察窗口。至少报告 A（当前流程）、B（通用 AI）和 C（Aibuddy Solution）在以下指标的差异：

- 总完成时间与人工操作时间；
- 任务完成率和交付物采用率；
- 事实错误、来源覆盖与人工修改量；
- 外部动作撤销率和安全事件；
- 模型、工具、人工与外部 API 的总成本。

C 未在至少一个核心 Desired Outcome 上明显优于 A/B 时，不应以“技术上可运行”为理由发布。显著改善的阈值必须在实验前写入假设台账，不能在看到结果后调整。

---

## 11. Solution Canvas

每个 Solution 在写技术方案前填写以下 Canvas：

```text
1. Job executor / buyer / governance roles
2. 行为证据、证据等级、样本与反例
3. Assumption Ledger 与 Kill Criteria
4. Job statement 与使用情境
5. 当前替代方案和主要摩擦
6. Job Map
7. Desired Outcomes、Baseline、Target 与验证方式
8. 主要和辅助交付物
9. 事实、推断、确认、缺失和时效规则
10. Service Blueprint
11. 人、Agent、代码、Skill、MCP 的责任分配
12. 必需/可选连接、权限和降级
13. 关键失效模式与 Agentic threats
14. 原型实验卡与 A/B/C 对照组
15. Eval set、指标和发布门槛
16. 预计耗时、模型/API/人工成本和用户价值
17. WTP、定价实验、收入模型与单位贡献毛利
18. 替代品、波特五力与同质化风险
19. Moat 假设、复制时间/成本与累积机制
20. Owner、版本、回滚与持续监控
```

Canvas 是内部交付模板；其中每一部分都应能追溯到前述外部方法或明确的 Aibuddy 工程约束。

---

## 12. 四道决策门

### Gate 0：允许探索

- 明确初始目标用户和待探索 Job；
- 至少有 E0/E1 证据支持投入有限研究；
- 与 Aibuddy 战略和能力范围相关；
- 写明研究预算、期限、责任人和最早 Kill Criteria。

通过只授权访谈、工作观察、数据探索和低成本原型，不授权产品化开发。

### Gate 1：问题与结果成立

- 多个目标用户提供至少 E3 级的近期行为证据；
- Job 频率、当前基线和不满意度达到预设阈值；
- Job Map、Desired Outcomes、用户分群和当前替代方案明确；
- Assumption Ledger 包含证伪条件、反对证据和 Kill Criteria；
- 有证据说明结果价值可能覆盖连接、运行和工作改变成本。
- 已列出免费/付费替代品，核心差异不是单纯技术堆叠；
- 已建立用户增量价值、WTP 和单位成本的初始可证伪假设。

通过后只授权 Concierge/Wizard-of-Oz 原型和必要的技术探针，不授权完整产品化开发。

### Gate 2：解决方式与服务可行

- 目标用户用真实任务试用原型并达到 E4；
- 交付物采用率和重复使用信号达到实验前阈值；
- C 相比当前流程 A 和通用 AI B 在核心 Outcome 上明显改善；
- Service Blueprint 和责任边界完整；
- 必需数据、工具和权限可获得；
- 关键事实可验证；
- 高风险动作有控制和审计；
- 失败有可信降级路径；
- 可以建立代表真实任务和失败边界的黄金案例；
- 成本、延迟与人工介入存在可持续路径。
- 已通过真实价格或采购实验验证 WTP，而非只问“是否愿意使用”；
- 保守情景下单位贡献毛利为正，或规模改善路径有实测证据；
- 已完成波特五力与同质化检查，并明确至少一种可验证的差异累积机制；
- Solution 的主要购买理由不依赖可被竞争者短期复制的 Prompt、模型或公共 MCP 组合。

通过后才授权冻结 `SolutionDefinition`、建设正式 API/UI 和产品化自动化。未通过时应停止、缩小范围或改变交付物，不用更多提示词掩盖结构性缺口。

### Gate 3：可以发布

- 固定 eval suite 达到门槛；
- 严重安全、编造和越权失败为零；
- 成本与延迟在预算内；
- 真实试用用户能够理解边界、采用交付物并出现重复使用；
- 已配置监控、回滚、版本和事故响应。
- 真实成交/承诺、留存和单位经济结果没有触发商业 Kill Criteria；
- 发布后的竞争、价格、供应商成本和差异化监控责任人明确。

通过后才能把状态从 `draft` 改为 `published`。

---

## 13. 评审与文档结构

每个 Solution 至少维护三份逻辑资产，可根据规模存入一个或多个文件：

```text
Discovery Evidence + Assumption Ledger
  → 问题是否真实，什么证据会证明我们错了

Solution Canvas + Prototype Experiment
  → 期望结果是否重要，解决方式是否被真实采用

Solution Spec + Service Blueprint
  → 交付什么、怎样协作、如何降级

Eval & Risk Plan
  → 怎样证明有效、怎样防止和处置失败
```

评审角色至少包括产品、领域专家、设计、工程和安全/数据责任人。涉及对外写入、敏感数据或高影响决策时，必须增加对应业务 owner 和合规评审。

---

## 14. 用于产品组合决策

本文不仅判断单个 Solution 是否可做，也用于比较多个机会。组合评审不使用一个看似精确的总分掩盖关键失败项，而分别展示：

| 维度 | 关键问题 |
| --- | --- |
| Evidence Strength | 需求证据达到 E 几，反例和不确定性是什么？ |
| Outcome Opportunity | Job 是否高频/高损失，当前满意度是否低？ |
| Strategic Fit | 是否利用 Aibuddy 已有资产并强化长期定位？ |
| Incremental Value | 相比人工和通用 AI 改善多少？ |
| WTP / Revenue | 谁付费、为什么付费、预算和采购路径是什么？ |
| Unit Economics | 保守情景下贡献毛利和人工占比如何？ |
| Differentiation | 用户能否识别差异，竞争者多久能复制？ |
| Accumulating Advantage | 使用是否增强数据、流程、评测、分销或组织嵌入？ |
| Risk / Compliance | 错误影响、数据权限和治理成本多高？ |
| Time to Evidence | 用多低成本、多快能取得下一等级证据？ |

产品组合优先顺序遵循：先选择**能最快获得关键证据**的机会，而不是先选择开发工作量最大或技术最炫的机会。任何严重安全失败、负单位经济或无可识别差异，都作为独立阻断项，不能被其他维度的高分抵消。

季度组合评审对每个 Solution 只能给出四种投资决策：

- `explore`：投入研究预算以提高证据等级；
- `productize`：Gate 2 已通过，投入产品化建设；
- `scale`：Gate 3 已通过且线上经济/留存成立，扩大投入；
- `stop`：停止、下架或仅保留为内部/辅助能力。

---

## 15. 对招聘情报官的应用

招聘情报官的具体定义、权限、交付物、Scenario 映射、评测指标和代码落点见：

- [`docs/solution-package-and-recruiting-intelligence-design.md`](./solution-package-and-recruiting-intelligence-design.md)

后续完善该方案时，先补齐本方法要求的七项上游证据：

1. 招聘顾问/猎头近期真实任务、过程材料、样本与反例；
2. Evidence Ladder 评级和 Assumption Ledger；
3. 带 Baseline、Target、分群和测量方式的 Desired Outcomes；
4. 当前人工流程 A、通用 AI 方案 B 与 Aibuddy 原型 C 的对照设计；
5. Concierge/Wizard-of-Oz 原型实验卡、通过阈值与 Kill Criteria；
6. 六泳道 Service Blueprint；
7. FMEA 与 OWASP Agentic 威胁清单。

招聘情报官当前可进入 Gate 0 探索，但现有代码和内部业务判断不等于 Gate 1/2 已通过。完成这些资产并依次通过 Gate 1、Gate 2 后，才能冻结 `SolutionDefinition` 和进入产品化实现。
