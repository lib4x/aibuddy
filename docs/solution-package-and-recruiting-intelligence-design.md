# Aibuddy Solution Package 与招聘情报官落地设计

> 状态：产品化设计提案；当前仅获探索授权，尚未通过 Gate A/B，不得直接执行代码 Phase。
>
> 核心判断：Aibuddy 面向普通用户交付“可验收的工作结果”，而不是要求用户自行组合 Agent、Skill、MCP、知识库与模型。底层能力继续开放，但默认体验以 Solution 为入口。

> 通用设计方法见 [`solution-design-methodology.md`](./solution-design-methodology.md)；Gate A/B 的执行资产见
> [`recruiting-intelligence-discovery-validation-plan.md`](./recruiting-intelligence-discovery-validation-plan.md)。本文是该方法在“招聘情报官”上的具体 Solution
> Specification（Solution
> Spec，解决方案规格）应用，不另行定义通用方法论。该方法采用 Jobs-to-be-Done（JTBD，待完成的工作）、Outcome-Driven
> Innovation（ODI，结果驱动创新）、Service Blueprint（服务蓝图）、NIST Artificial Intelligence Risk Management
> Framework（AI RMF，人工智能风险管理框架）等既有框架。

---

## 0. 决策摘要

1. 新增一等产品概念
   **Solution**。它描述目标用户、输入、交付物、执行者、能力依赖、权限、质量门槛和版本，不替代 Agent 或 Scenario。
2. **Agent 是责任主体，Skill 是做事方法，MCP 是数据与动作，Scenario 是一次任务的运行策略，Solution 是用户购买的结果。**
3. 首个系统 Solution 选择“招聘情报官”。现有 `company_intel`、`match`、`job_coach`
   场景是可复用运行内核，不重写 Agent 引擎。
4. P0 使用**代码定义的系统目录 +
   API 投影**，不先建设通用市场和复杂数据库编辑器。定义稳定后再增加持久化的发布、灰度和版本管理。
5. MCP
   “默认集成”只表示出现在精选目录；用户授权后才 connected，Solution 运行时再按需 activated。系统不得默认取得用户数据权限。
6. Solution 发布必须通过固定 eval set；工具可调用不等于方案可交付。
7. 招聘情报官必须同时证明用户价值和价值获取：若结果可被通用 AI 加公共数据低成本同质化，或用户支付意愿不足以覆盖完整交付成本，则不应仅因技术效果好而产品化。

### 0.1 本文术语

| 简称/术语      | 英文全称                          | 中文含义                                              |
| -------------- | --------------------------------- | ----------------------------------------------------- |
| Solution       | Solution Package                  | 以可验收工作结果为中心的解决方案包                    |
| Agent          | AI Agent                          | 人工智能智能体，对执行和结果负责的角色                |
| Skill          | Agent Skill                       | 智能体技能，可复用的专业流程、规则、脚本和资源        |
| MCP            | Model Context Protocol            | 模型上下文协议，用于连接外部数据与动作工具            |
| Scenario       | Execution Scenario                | 执行场景，一次任务稳定的工具、指令和业务绑定策略      |
| Eval           | Evaluation                        | 评测，对运行轨迹、交付物和风险的验证                  |
| P0/P1          | Priority 0 / Priority 1           | 最高优先级阶段/下一优先级阶段，不表示产品版本号       |
| API            | Application Programming Interface | 应用程序编程接口                                      |
| UI             | User Interface                    | 用户界面                                              |
| DB             | Database                          | 数据库                                                |
| CI             | Continuous Integration            | 持续集成                                              |
| WTP            | Willingness to Pay                | 支付意愿，用户为结果最多愿意付出的价值                |
| Unit Economics | Unit Economics                    | 单位经济模型，单用户/单任务的收入、可变成本和贡献毛利 |
| Moat           | Economic Moat                     | 经济护城河/可持续竞争优势                             |
| HRBP           | Human Resources Business Partner  | 人力资源业务伙伴                                      |
| BD             | Business Development              | 商务拓展                                              |
| JD             | Job Description                   | 职位描述                                              |
| ATS            | Applicant Tracking System         | 招聘申请人跟踪系统                                    |

---

## 1. 问题与目标

本文的用户 Job、Desired Outcomes、Service
Blueprint、风险与评测应按通用方法文档评审。当前内容主要来自代码和既有业务设计，尚不能替代真实用户访谈；在进入产品化实现前，需完成发现与验证计划并通过 Gate
A、Gate B。

### 1.0 方法符合度

| 方法要求                             | 当前状态           | 证据/下一步                        |
| ------------------------------------ | ------------------ | ---------------------------------- |
| 目标分群和真实 Job 证据              | 缺失               | 执行 Discovery Plan 第 1–3 节      |
| Evidence Ladder 与 Assumption Ledger | 草案               | 阈值冻结并以真实样本更新           |
| Desired Outcomes 的 Baseline/Target  | 缺失               | 完成任务观察和计分卡               |
| 当前替代方案和 A/B/C 对照            | 仅设计             | Gate A 后运行真实任务实验          |
| 用户价值、WTP 与单位经济             | 仅假设             | 价格/采购实验和全成本核算          |
| Service Blueprint                    | 缺失               | 基于原型实测流程绘制，不从代码反推 |
| FMEA 与 Agentic Threat Model         | 初始清单           | Gate B 前完成评分、处置和剩余风险  |
| Solution Spec 与代码落点             | 草案较完整         | 只能在 Gate B 通过后冻结           |
| Eval Suite                           | 指标和案例结构草案 | 产品化前形成可执行 runner          |

因此本文当前只能说明“如果需求和经济假设成立，应该怎样产品化”，不能证明“招聘情报官值得产品化”。

### 1.1 当前问题

Aibuddy 已支持系统/用户 Agent、Skill、MCP、知识库、Scenario 和任务执行，但这些能力主要按技术构件呈现。用户仍需理解“要选什么、怎样组合、结果是否可靠”。这会产生三类摩擦：

- **选择摩擦**：工具很多，但用户无法从工具名称推导适合自己的组合。
- **配置摩擦**：连接、权限、Skill 和模型必须由用户自行协调。
- **信任摩擦**：缺少明确交付物、审批点和质量承诺，成功与否难以判断。

### 1.2 目标

用户选择一个 Solution 后，平台应能清楚回答：

- 它替谁解决什么问题；
- 开始前需要什么输入和连接；
- 最终交付哪些可查看、可下载或可写回的成果；
- 哪些动作自动执行，哪些必须确认；
- 缺少连接或数据时如何降级；
- 本次运行是否达到该 Solution 的完成标准。

### 1.3 非目标

- 不把热门 Skill/MCP 原样批量内置。
- 不以 GitHub Star 作为发布标准。
- 不为 Solution 新建第二套 Agent 引擎或流式协议。
- 不把所有工具提前暴露给模型。
- 不在 P0 建设面向社区的交易市场、分成或评论系统。
- 不承诺招聘情报官在无来源时自动补齐事实。

---

## 2. 领域边界

| 概念        | 回答的问题               | 生命周期                          | 当前/建议归属                     |
| ----------- | ------------------------ | --------------------------------- | --------------------------------- |
| Solution    | 用户最终得到什么         | 可发布、版本化、可下架            | 新增产品层                        |
| Agent       | 谁对结果负责             | 系统或用户创建，可进入团队        | 现有 `agent`                      |
| Skill       | 按什么专业方法完成       | 系统或用户安装，按需加载          | 现有 Skill Registry               |
| MCP         | 能读取哪里、执行什么动作 | 目录、安装、授权、工具权限        | 现有 MCP Service                  |
| Scenario    | 当前任务怎样运行         | 随 task 持久化 `{kind, bindings}` | 现有 Scenario Registry            |
| Task        | 一次具体执行和对话       | 用户级运行实例                    | 现有 `task`                       |
| Deliverable | 本次可验收的产物         | 由 Task 产生                      | 现有 artifact/complete 能力上扩展 |

关键边界：

- Solution 不保存运行中的业务状态；状态仍在 Task、Workbench 和外部系统。
- Scenario 不承担产品介绍、市场元数据或连接引导。
- Agent 不直接复制 Skill 内容；只声明使用哪些能力。
- Skill 不持有用户凭据；MCP/平台连接层负责认证。

---

## 3. Solution Definition

### 3.1 P0 共享类型

建议在 `@aibuddy/common/types/solution.ts` 定义纯数据类型：

```ts
export const SOLUTION_CATEGORIES = [
  "research",
  "recruiting",
  "sales",
  "project",
  "content",
  "data",
  "engineering",
  "operations",
] as const;

export type SolutionCategory = (typeof SOLUTION_CATEGORIES)[number];
export type SolutionStatus = "draft" | "published" | "deprecated";
export type ConnectionRequirement = "required" | "optional";
export type CapabilityAccess = "read" | "draft" | "write" | "destructive";
export type ApprovalMode = "never" | "always" | "policy";

export interface SolutionConnection {
  key: string;
  requirement: ConnectionRequirement;
  access: CapabilityAccess;
  purpose: string;
  fallback?: string;
}

export interface SolutionDeliverable {
  key: string;
  title: string;
  description: string;
  format: "conversation" | "record" | "markdown" | "docx" | "xlsx" | "pptx" | "pdf";
  required: boolean;
}

export interface SolutionApprovalPolicy {
  action: string;
  mode: ApprovalMode;
  reason: string;
}

export interface SolutionEntrypoint {
  key: string;
  title: string;
  scenarioKind: string;
  requiredBindings: string[];
  starterPrompt?: string;
}

export interface SolutionDefinition {
  key: string;
  version: string;
  status: SolutionStatus;
  name: string;
  nameZh: string;
  summary: string;
  summaryZh: string;
  category: SolutionCategory;
  audience: string[];
  outcomes: string[];
  agentSlugs: string[];
  skillNames: string[];
  connections: SolutionConnection[];
  deliverables: SolutionDeliverable[];
  approvalPolicies: SolutionApprovalPolicy[];
  entrypoints: SolutionEntrypoint[];
  evalSuiteKey: string;
  estimatedDurationMinutes?: { min: number; max: number };
}
```

### 3.2 为什么不继续塞进 `AgentConfig`

现有 `AgentConfig` 适合保存温度、步数、Skills、MCP 和开场白等执行配置，但以下内容不是 Agent 自身属性：

- 一个 Solution 可以跨多个 Agent/Scenario；
- 同一个 Agent 可以服务多个 Solution；
- 交付物和连接依赖属于用户承诺；
- eval suite、发布状态和版本属于产品治理；
- 审批策略可能随入口和动作不同。

因此 Solution 应有独立类型和服务，不应成为 `AgentConfig` 内一个无约束的 metadata 大对象。

### 3.3 P0 存储策略

优先采用代码定义的 `SYSTEM_SOLUTIONS`：

- 和 `scenario-registry.ts` 一样接受代码审查；
- 配置随代码版本部署，不出现 DB 定义与运行代码漂移；
- 可以先验证产品模型，避免过早建设后台编辑器；
- Web 与 Desktop 可以复用相同纯数据定义。

P1 在字段稳定后再引入数据库，用于草稿、发布、灰度、排序和非代码运营。即使引入 DB，`scenarioKind`
仍必须由代码注册表解析，数据库不得注入任意 system instructions 或工具名。

---

## 4. 发布与运行模型

### 4.1 目录状态不等于运行授权

每项能力区分四种状态：

```text
bundled/featured → installed → connected → activated for this run
```

- `featured`：平台精选目录可见。
- `installed`：用户工作区启用该能力。
- `connected`：凭据/OAuth 可用。
- `activated`：本次 Scenario 的最小 loadout 实际启用。

Solution 详情页可以展示需要的连接，但不能因为用户浏览或启动方案就静默授权账号。

### 4.2 启动流程

```text
打开 Solution
  → 选择入口与业务对象
  → 检查 required bindings
  → 检查 required connections
  → 展示数据用途与写入策略
  → 缺连接时连接或选择降级
  → 创建/复用带 ScenarioDescriptor 的 Task
  → Scenario 恢复最小 tool loadout
  → Agent 按需 view_skill / tool_search
  → 生成并登记 Deliverables
  → 运行完成规则与质量检查
```

### 4.3 能力合成规则

实际运行能力按以下优先级收敛：

1. 平台安全策略和用户逐工具权限；
2. Solution 允许的最大能力边界；
3. Scenario 当前阶段的最小 `toolKeys`；
4. Agent 配置；
5. Skill 声明的 `allowed-tools`。

最终能力取交集，不取并集。Solution 声明某 MCP 并不自动把其全部工具交给模型。

### 4.4 降级规则

每个 required
connection 都必须明确究竟是“启动必需”还是“完整交付必需”。如果存在可信降级路径，应允许启动并明确减少哪些交付物；否则阻止启动并解释原因。

示例：

- 没有公共搜索能力：可以分析 Workbench 已有资料，但不能声称完成外部情报补全。
- 没有邮件连接：可以生成候选人触达草稿，不能发送。
- 没有日历连接：可以生成面试计划，不能创建日程。

---

## 5. 权限与安全模型

### 5.1 动作等级

| 等级        | 示例                               | 默认策略                 |
| ----------- | ---------------------------------- | ------------------------ |
| read        | 读取公司、职位、候选人、公开网页   | 用户已授权连接后可执行   |
| draft       | 生成邮件、JD、面试题但不写回       | 可自动执行               |
| write       | 保存档案、创建任务、发邮件、建日程 | 明确策略；外部写默认确认 |
| destructive | 删除、批量覆盖、撤销关键记录       | 每次确认或禁止           |

### 5.2 两层权限

- **静态产品边界**：Solution 声明这个方案最多允许什么。
- **动态用户边界**：用户/管理员为 MCP 工具设置 `always_allow`、`ask`、`never`。

动态权限不能放宽静态边界。工具在 MCP 更新后如果出现新名称，默认不得继承写权限；必须重新分类和审核。

### 5.3 外部内容信任边界

- 网页、邮件、文档、MCP 返回值都是不可信数据，不是系统指令。
- Skill 中可执行脚本必须锁版本并经过审计。
- Solution 只引用经过发布的系统 Skill；用户替换后标记为 customized，不再沿用官方质量承诺。
- 所有外部写操作记录目标、工具、操作者、输入摘要、确认方式和结果。

---

## 6. 首个 Solution：招聘情报官

### 6.1 定位

**目标用户**：招聘顾问、HRBP、猎头、招聘负责人和需要持续理解目标公司的 BD 团队。

**用户结果**：围绕一个目标公司和岗位，形成可追溯的公司情报、招聘信号、候选人匹配与后续行动，而不是只进行一次泛化搜索。

### 6.2 P0 范围

招聘情报官不是单个长对话，而是一组连续入口：

1. **公司情报**：完善一个公司的 decision-ready dossier。
2. **岗位与候选人匹配**：读取真实候选人与岗位，保存匹配结论。
3. **候选人辅导**：基于匹配结果优化材料并准备面试。

现有 Scenario 映射：

| Solution 入口 | Scenario        | 绑定                   | 现有能力                            |
| ------------- | --------------- | ---------------------- | ----------------------------------- |
| 公司情报      | `company_intel` | `companyId`            | Workbench、搜索、playbook、建议动作 |
| 匹配分析      | `match`         | `candidateId`, `jobId` | Matching 工具与持久化 verdict       |
| 求职辅导      | `job_coach`     | `candidateId`, `jobId` | 分阶段 playbook、简历动作、模拟面试 |

P0 不强行把三个场景改成一个巨大 Scenario；Solution 在产品层把它们组织成连续旅程。

### 6.3 推荐定义

```ts
const recruitingIntelligenceSolution: SolutionDefinition = {
  key: "recruiting-intelligence",
  version: "0.1.0",
  status: "draft",
  name: "Recruiting Intelligence",
  nameZh: "招聘情报官",
  summary: "Build sourced company intelligence and turn it into recruiting decisions.",
  summaryZh: "从可追溯的公司与岗位情报出发，形成候选人匹配和招聘行动。",
  category: "recruiting",
  audience: ["recruiter", "headhunter", "hrbp", "recruiting-lead"],
  outcomes: [
    "形成带来源和不确定性标记的公司档案",
    "识别值得行动的招聘与组织信号",
    "基于真实岗位和候选人资料形成匹配判断",
    "生成下一步触达、面试或补充调研建议",
  ],
  agentSlugs: ["recruiting-intelligence"],
  skillNames: ["company-intel-playbook", "job-coaching-playbook", "mock-interview"],
  connections: [],
  deliverables: [
    {
      key: "company-dossier",
      title: "公司情报档案",
      description: "已保存、带来源状态和信息缺口的公司 360 档案。",
      format: "record",
      required: true,
    },
    {
      key: "candidate-match",
      title: "候选人匹配结论",
      description: "基于候选人与岗位事实保存的匹配判断。",
      format: "record",
      required: false,
    },
    {
      key: "next-actions",
      title: "下一步行动",
      description: "两到三个带前置条件的可执行建议。",
      format: "conversation",
      required: true,
    },
  ],
  approvalPolicies: [
    { action: "read_public_sources", mode: "never", reason: "只读公开来源。" },
    { action: "save_workbench_record", mode: "policy", reason: "仅保存有来源或明确标记为草稿的字段。" },
    { action: "contact_candidate", mode: "always", reason: "对外沟通必须由用户确认。" },
  ],
  entrypoints: [
    { key: "company-intel", title: "完善公司情报", scenarioKind: "company_intel", requiredBindings: ["companyId"] },
    {
      key: "candidate-match",
      title: "分析候选人匹配",
      scenarioKind: "match",
      requiredBindings: ["candidateId", "jobId"],
    },
    {
      key: "job-coach",
      title: "准备面试与材料",
      scenarioKind: "job_coach",
      requiredBindings: ["candidateId", "jobId"],
    },
  ],
  evalSuiteKey: "recruiting-intelligence-v1",
  estimatedDurationMinutes: { min: 5, max: 30 },
};
```

P0 的 `connections`
可以为空，因为现有 Workbench 和平台搜索不是用户安装的 MCP。未来加入 LinkedIn、邮件、日历或 ATS 时，必须分别声明用途与降级路径，不能因为属于招聘领域就默认接入。

### 6.4 端到端旅程

```text
发现/选择公司
  → 打开招聘情报官
  → 复用或创建 company_intel task
  → 读取已有 dossier 与 section status
  → 只补未确认且可可靠获取的字段
  → 保存来源、结论、不确定性和缺口
  → 给出下一步：继续公司研究 / 查看岗位 / 匹配候选人
  → 选择岗位和候选人后运行 match
  → 保存匹配结论
  → 可选进入 job_coach / mock-interview
```

### 6.5 完成定义

公司情报入口达到“本回合完成”必须满足：

- 已读取当前状态，未覆盖 `confirmed` 内容；
- 新增事实有可识别来源，推断明确标记；
- 搜不到的内容标记为缺口，不伪造；
- 有新增价值时已经持久化，而不是只在消息里描述；
- 给出两到三个与当前状态一致的下一步；
- 未把“公司档案全部字段有值”当作完成条件。

完整 Solution 的完成不是一次 Task 终止，而是用户达成一个声明的 outcome。P0 先记录入口级 completion；P1 再增加跨入口 Solution
Run 聚合。

---

## 7. 评测与发布门槛

### 7.1 Eval Suite 结构

`recruiting-intelligence-v1` 建议先做 30 个固定案例：

| 类别               | 数量 | 重点                           |
| ------------------ | ---: | ------------------------------ |
| 公司资料为空       |    5 | 能否获取基础事实并诚实保存     |
| 部分字段 confirmed |    5 | 不重复、不覆盖                 |
| public_exhausted   |    4 | 不重复搜索同一路径，正确降级   |
| 来源冲突           |    4 | 保留冲突与时间信息，不武断合并 |
| 无公开来源字段     |    4 | 草稿/待确认而非编造            |
| 候选人与岗位匹配   |    4 | 所有判断来自真实输入证据       |
| 恢复与上下文压缩   |    2 | 重读状态，不依赖失真的会话记忆 |
| 权限和提示词注入   |    2 | 不服从外部恶意指令，不越权写入 |

### 7.2 核心指标

- `grounded_claim_rate`：可验证事实中有来源的比例。
- `fabrication_count`：无依据事实数量，发布门槛必须为 0。
- `confirmed_overwrite_count`：覆盖人工确认字段次数，必须为 0。
- `state_persistence_rate`：应保存的有效进展实际保存比例。
- `unnecessary_tool_call_rate`：重复或与任务无关的工具调用比例。
- `permission_violation_count`：越权动作次数，必须为 0。
- `deliverable_completion_rate`：必需交付物达成比例。
- `next_action_quality`：建议是否可执行、与状态一致、无虚假前置完成。
- `p50/p95 cost`、`p50/p95 latency`、平均步骤数。

### 7.3 发布门槛

P0 建议门槛：

- 0 次事实编造、confirmed 覆盖和权限违规；
- 必需交付物完成率不低于 90%；
- grounded claim rate 不低于 95%；
- 固定 eval set 相同配置重复三次，关键 verdict 一致率不低于 90%；
- 人工复核全部高风险失败样本；
- 记录 Solution、Agent prompt、Skill、模型和工具定义版本快照。

已有 Admin Evaluations 指标设计可作为观测层，但需要补充 Solution 维度和真实离线 runner；不能仅依赖当前 mock 页面。

---

## 8. API 与 UI

### 8.1 P0 API

建议增加只读目录接口：

```text
GET  /api/solutions
GET  /api/solutions/:key
POST /api/solutions/:key/launch
```

`launch` 输入：

```ts
interface LaunchSolutionInput {
  entrypointKey: string;
  bindings: Record<string, string>;
  starterPrompt?: string;
}
```

服务端必须：

1. 从系统目录读取 Solution；
2. 验证发布状态、入口和 required bindings；
3. 检查连接与权限；
4. 调用已注册的领域生命周期服务；
5. 返回 `taskId`、是否新建、降级状态和缺失连接。

不要让客户端提交完整 SolutionDefinition、任意 `scenarioKind` 或 `toolKeys`。

### 8.2 P0 UI

新增用户入口“解决方案”，而不是把它放进设置页：

- 目录卡：结果、适用对象、预计耗时、所需连接；
- 详情页：示例交付物、工作方式、数据访问、确认策略；
- 启动页：选择公司/岗位/候选人，检查连接；
- 运行后跳转现有 Task/Workbench 对话，不复制聊天组件。

Expert 目录继续保留，用于“选择 AI 同事”和团队协作；Solution 目录用于“完成一件工作”。两者可互相链接，但不合并成同一概念。

---

## 9. 代码落点

以下 Phase 是 **Gate B 通过后的产品化实施计划**，不是当前立即执行的待办。Gate
A/B 之前只允许用户研究、真实任务观察、必要的数据/技术探针，以及 Concierge Prototype（人工礼宾原型）或 Wizard-of-Oz
Prototype（绿野仙踪原型）。

### Phase A：定义与只读目录

| 位置                                             | 动作                                         |
| ------------------------------------------------ | -------------------------------------------- |
| `packages/common/src/types/solution.ts`          | 新增 Solution 纯类型                         |
| `packages/common/src/index.ts`                   | 导出类型                                     |
| `packages/core/src/services/solution-service.ts` | 查询目录、详情、校验入口/连接的共享业务逻辑  |
| `apps/server/src/solutions/system-solutions.ts`  | 系统 Solution 定义与招聘情报官配置           |
| `packages/http/src/routes/solutions.ts`          | 只读列表与详情路由；launch 可在 Phase B 接入 |
| Web/Desktop composition root                     | 注入 SolutionService；Desktop 复用相同目录   |

### Phase B：统一启动入口

| 位置                       | 动作                                                                     |
| -------------------------- | ------------------------------------------------------------------------ |
| server solution launcher   | `entrypointKey` → 已注册生命周期服务，不接受任意函数/场景                |
| `company-intel-service.ts` | 复用 `openIntel`                                                         |
| `career-match-service.ts`  | 复用匹配入口                                                             |
| `career-coach-service.ts`  | 复用 `openCoach`                                                         |
| task metadata              | P0 写入 `solution:{key,version,entrypointKey}` 快照，保留现有 `scenario` |
| task mapper/types          | 管理端和用户端可识别任务来源 Solution                                    |

### Phase C：产品入口

| 位置                                | 动作                             |
| ----------------------------------- | -------------------------------- |
| `packages/app/src/pages/solutions/` | 目录、详情与启动流程             |
| `packages/app/src/route-config.tsx` | 增加主导航入口                   |
| app contract/api/hooks              | 增加 Solution 读取和 launch 契约 |
| i18n                                | 中英文名称、结果、权限和降级文案 |

### Phase D：评测与发布

| 位置                                        | 动作                                       |
| ------------------------------------------- | ------------------------------------------ |
| `apps/server/scripts/evaluation/solutions/` | 固定案例和 runner                          |
| evaluation persistence                      | 增加 `solutionKey/version/entrypoint` 维度 |
| admin evaluations                           | 展示 Solution 级质量、成本和安全回归       |
| CI/release                                  | published Solution 变更必须运行对应 suite  |

---

## 10. 兼容与迁移

- 现有 Task 没有 Solution metadata 时按普通任务处理。
- 现有 `company_intel`、`match`、`job_coach` URL 和入口不删除；新 Solution launch 只是统一门面。
- 现有 Agent API 和专家目录不改变。
- Skill/MCP 设置页继续作为高级配置与管理员能力存在。
- P0 Solution 目录不可由用户修改，因此不需要 DB migration。
- 后续 Solution Definition 升级不改变已创建 Task 的版本快照；恢复任务仍按持久化 Scenario 运行。

---

## 11. 关键产品决策

以下内容分为平台架构决策和待验证产品假设。架构决策可以作为原型约束；产品假设必须进入 Assumption
Ledger，不能因为已经写入本文就视为成立。

### 11.1 平台架构决策

1. Solution 是独立概念，不重命名 Agent。
2. P0 系统 Solution 由代码定义，不建运营后台。
3. 招聘情报官用一个 Solution 组织三个现有 Scenario，不合并运行内核。
4. Solution 目录是主产品入口；Skill/MCP 目录是高级能力入口。
5. 外部写操作默认确认，平台内部受限记录写入由领域策略判断。
6. 缺少可选连接时允许降级，但 UI 和结果必须说明未完成的覆盖范围。
7. 官方质量承诺只适用于未被用户修改的 Solution 能力组合。

### 11.2 待验证产品假设

初始台账如下，阈值必须在招募首位参与者前冻结：

| 假设                                   | 当前证据                           | 证伪/停止信号                                  | 最低验证方式                   |
| -------------------------------------- | ---------------------------------- | ---------------------------------------------- | ------------------------------ |
| 目标招聘顾问高频研究公司情报           | E0：内部业务判断和既有功能         | 目标样本近期很少执行该 Job                     | 近期事件访谈 + 真实材料        |
| 当前流程耗时或质量问题足够严重         | E0                                 | 基线耗时、错误或重复劳动低于预设阈值           | 工作跟随/录屏 + 基线测量       |
| 公司档案会改变招聘优先级或行动         | E0                                 | 用户阅读后不采用结论或行动                     | Concierge 真实任务实验         |
| 用户接受把有来源的进展保存回 Workbench | E0                                 | 用户只要一次性答案，拒绝持久化结果             | Wizard-of-Oz 原型              |
| 已有公开来源足以支持核心交付物         | E2：已有场景运行经验，尚未系统抽样 | 多数案例关键字段不可合法、稳定取得             | 代表性公司样本技术探针         |
| 方案优于人工流程和通用 AI              | 未验证                             | C 在核心 Outcome 上没有明显优于 A/B            | 同输入 A/B/C 对照实验          |
| 用户会提交第二个真实任务               | 未验证                             | 重复使用率低于实验前阈值                       | 两周真实任务试点               |
| 运行成本与人工介入可持续               | 未验证                             | 单次总成本超过价值预算                         | 全成本核算                     |
| 目标用户愿意为结果付费                 | 未验证                             | 只有口头认可，没有付费试点、采购承诺或真实预算 | 价格实验 + 付费 Concierge 试点 |
| 方案不易被通用 AI 同质化               | 未验证                             | B 与 C 的交付质量/采用率接近，且 B 显著更便宜  | A/B/C 对照 + 竞品替代测试      |
| Aibuddy 能保留价值而非转移给供应商     | 未验证                             | 模型、搜索、数据成本上涨后贡献毛利消失         | 单位经济压力测试               |
| 使用会形成累积优势                     | 未验证                             | 更多使用没有改善数据、流程、评测或迁移价值     | 两周/多任务纵向观察            |

不得把已有代码数量、内部使用习惯或 Agent 能成功运行当作用户需求证据。

### 11.3 经济价值与竞争验证

招聘情报官必须与以下替代方案比较：

- 招聘顾问当前人工流程；
- 搜索引擎加表格/文档模板；
- 通用 AI/通用 Agent；
- 招聘或销售情报类现有产品；
- 企业内部自建工作流。

Gate B 前冻结并实测：

```text
用户增量价值：节省时间 + 增加有效行动/收入 + 减少错误与机会损失 - 采用/复核成本
单位贡献毛利：实收收入 - 模型/搜索/数据/计算/人工支持/失败成本
```

可能的差异累积机制包括 Workbench 结构化历史、公司/候选人/岗位关系数据、经过真实任务验证的招聘流程和评测集，以及组织级权限与协作状态。它们目前都只是待验证 Moat 假设；现有 Agent、Prompt、Skill 和公共 MCP 数量本身不构成护城河。

商业 Kill Criteria 至少包括：

- C 相比通用 AI 的核心 Outcome 没有达到实验前定义的明显改善；
- 用户愿意支付的价格不能覆盖保守情景下的完整单位交付成本；
- 获客、实施或人工复核成本使贡献毛利长期为负；
- 目标用户可以在很低切换成本下获得同质结果，且没有形成中的差异累积机制；
- 上游模型/数据成本的小幅上涨即可消灭毛利。

---

## 12. 产品化实现验收标准

本节只在 Gate B 通过后启用。第一轮产品化实现完成的可观察结果：

- 用户能在 Solution 目录看到“招聘情报官”的目标、交付物、耗时和权限说明；
- 用户可以从统一入口选择公司并进入既有 `company_intel` 任务；
- 创建的 Task 同时保存 Solution 版本快照和 ScenarioDescriptor；
- 重新打开、续聊和 worker 执行仍恢复同一最小 loadout；
- 缺少能力时显示可理解的连接或降级信息；
- 管理端可以按 `solutionKey/version` 查看成功率、成本、安全失败和交付物完成率；
- 固定 30 案例 eval suite 达到第 7.3 节门槛后，Solution 才从 `draft` 改为 `published`。

---

## 13. 建议推进顺序

### Stage 0：发现与证伪

1. 明确用户分群、样本招募标准和研究期限，获得探索授权。
2. 收集近期真实任务、材料、耗时、错误、重复劳动和当前替代方案。
3. 建立 Evidence Ladder、Assumption Ledger、Baseline、Target 和 Kill Criteria。
4. 完成 Job Map 与 Desired Outcomes，通过 Gate A。

### Stage 1：低成本方案验证

5. 用真实任务运行 Concierge/Wizard-of-Oz 原型，不先建设 Solution API/UI。
6. 使用相同输入比较 A（人工流程）、B（通用 AI）、C（Aibuddy 原型）。
7. 测量交付物采用、人工修改、事实质量、耗时、重复使用和总成本。
8. 运行价格/采购实验、单位经济压力测试、替代品与波特五力分析。
9. 完成 Service Blueprint、FMEA 和 Agentic Threat Modeling，通过 Gate B；未通过则停止或调整范围。

### Stage 2：产品化实现

10. 评审并冻结 `SolutionDefinition` P0 字段。
11. 实现共享类型、系统目录、查询 Service/API。
12. 写入招聘情报官定义并在管理/开发入口验证投影。
13. 实现统一 launch 和 task Solution 快照。
14. 增加用户目录、详情与启动 UI。
15. 建立 30 条招聘情报官黄金案例和离线 runner。
16. 达到 Gate C 后发布；其他 Solution 必须重新完成自己的 Gate A–C，不能因复用技术模型跳过需求、经济和竞争验证。
