/**
 * Career / matching seed fixtures — a small slice so the 职途 Career pages render
 * real data end-to-end without running the agent first:
 *   - one self-owned candidate (attached to the admin user at seed time),
 *   - three job postings hung off the workbench seed companies (澜图 / 衡术),
 *   so the job list is populated and "生成分析" has a real (candidate, job) pair.
 *
 * The candidate is Jonathan's REAL resume (ported from the aibuddy-web /resume
 * page's `resume-data.ts`): an AI & Agent + full-stack engineer out of a
 * recruiting-SaaS company → a strong-but-imperfect match for 澜图's Agent/infra
 * roles (Agent/RAG yes, Rust/CUDA no) and a clear mismatch for 衡术's regulatory
 * role — a realistic score spread. Normalized shape: the top-level object is the
 * main `candidate` row; `experience`/`education`/`skills` are split into the child
 * tables by db-seed. Fixed UUIDs keep re-seeding idempotent.
 */

const CO_LANTU = "a0000000-0000-4000-8000-000000000001";
const CO_HENGSHU = "a0000000-0000-4000-8000-000000000002";

const JOB_LANTU_INFRA = "d0000000-0000-4000-8000-000000000001";
const JOB_LANTU_PLATFORM = "d0000000-0000-4000-8000-000000000002";
const JOB_HENGSHU_RA = "d0000000-0000-4000-8000-000000000003";

/** Idempotency probe — checked before inserting the batch. */
export const CAREER_JOB_IDS = [JOB_LANTU_INFRA, JOB_LANTU_PLATFORM, JOB_HENGSHU_RA];

export const CAREER_JOBS = [
  {
    id: JOB_LANTU_INFRA,
    companyId: CO_LANTU,
    title: "推理引擎架构师",
    department: "基础设施",
    city: "上海",
    district: "徐汇",
    salary: { min: 96, max: 144, rawLabel: "60-90K × 16" },
    employmentType: "full_time",
    seniority: "P7",
    openings: 3,
    description:
      "负责企业级 Agent 推理引擎的调度与执行层设计，支撑千级并发长任务；主导 GPU 资源调度与显存复用，降低单位推理成本。",
    responsibilities: [
      "负责 Agent 推理引擎的调度与执行层设计，支撑千级并发长任务",
      "主导 GPU 资源调度与显存复用方案，降低单位任务推理成本",
      "与算法团队协同完成模型服务化，落地私有化部署方案",
    ],
    requirements: [
      "8 年以上后端 / 系统方向经验，3 年以上分布式系统架构经验",
      "精通 Rust 或 C++，熟悉 CUDA 与 GPU 调度",
      "有大规模推理服务或训练平台从 0 到 1 经验优先",
      "有编译器、运行时或调度器背景优先",
    ],
    benefits: ["六险一金 · 补充商业保险", "弹性办公 · 远程友好", "年度体检 · 健身补贴", "带薪年假 15 天起"],
    signalType: "hire",
    trace: "由「B 轮融资」信号触发，融资后 3 天内官网新增。",
    source: "企业官网",
    status: "confirmed",
  },
  {
    id: JOB_LANTU_PLATFORM,
    companyId: CO_LANTU,
    title: "AI 平台高级工程师",
    department: "基础设施",
    city: "上海",
    district: "徐汇",
    salary: { min: 80, max: 120 },
    employmentType: "full_time",
    seniority: "P6",
    openings: 2,
    description: "建设多租户 AI 平台的调度与服务化能力，支撑内部算法团队的训练与推理需求。",
    responsibilities: ["设计多租户资源隔离与调度", "模型服务化平台建设"],
    requirements: [
      "5 年以上后端经验，熟悉 Kubernetes 与云原生",
      "有平台 / 中间件研发经验",
      "了解模型服务化（Triton / Ray Serve）优先",
    ],
    benefits: ["六险一金 · 补充商业保险", "弹性办公 · 远程友好", "年度体检 · 健身补贴", "带薪年假 15 天起"],
    signalType: "hire",
    source: "企业官网",
    status: "confirmed",
  },
  {
    id: JOB_HENGSHU_RA,
    companyId: CO_HENGSHU,
    title: "注册事务经理（III 类）",
    department: "注册事务",
    city: "苏州",
    district: "工业园区",
    salary: { min: 67, max: 97 },
    employmentType: "full_time",
    openings: 2,
    description: "负责 III 类医疗器械注册申报全流程，对接省药监与检测机构，推进创新医疗器械特别审查。",
    responsibilities: ["III 类器械注册申报全流程", "维护注册资料体系与变更管理"],
    requirements: [
      "5 年以上 III 类器械注册经验，独立完成过至少 2 个取证项目",
      "熟悉 NMPA 法规体系，有创新通道经验优先",
      "医学 / 生物医学工程相关背景",
    ],
    benefits: ["六险一金 · 补充商业保险", "弹性办公 · 远程友好", "年度体检 · 健身补贴", "带薪年假 15 天起"],
    signalType: "hire",
    source: "企业官网",
    status: "confirmed",
  },
];

/**
 * The demo self-owned resume — Jonathan's real profile, ported from aibuddy-web's
 * `resume-data.ts`. `ownerUserId` is attached at seed time (the admin user's id is
 * generated per seed, so it can't be a static constant here). Skill levels are
 * inferred (the source resume lists skills without scores) → `skillsInferred`.
 */
export const CAREER_CANDIDATE = {
  id: "e0000000-0000-4000-8000-000000000001",
  name: "张建阳",
  headline: "AI 架构师 / 技术负责人 · 独立 AI Builder",
  currentCompany: "科锐国际",
  gender: "male",
  age: 38,
  city: "苏州",
  years: 13,
  func: "AI 架构 / Agent 工程",
  industry: "AI Agent",
  phone: "189 1269 0699",
  email: "jianyang1209@outlook.com",
  summary:
    "具备 13 年全栈、平台架构与技术交付经验，近 3 年专注 AI 工程与 Agent 系统。在科锐国际负责医脉同道生成式 AI 功能和 MS 中心人才与简历智能检索的架构及核心开发，并主导 Mira Agent 产品建设与核心实现：以提示词沉淀招聘场景 SOP，通过统一 Tool 契约、由 view-skill Tool 按需加载 Skills，以及上下文压缩支撑多步骤任务执行。同时独立设计、开发并持续维护生产级通用 Agent 工作平台 aibuddy，支持通用 Agent 执行 Task 与 Agent Team 协作，并落地招聘 BD 商机雷达和职位—简历匹配两个业务场景，覆盖从产品定义、系统架构、核心开发到多端交付的完整链路。",
  // 联系方式链接:GitHub / 主页(填补主表 phone/email/wechat 之外的硬缺口)。
  links: [
    { label: "GitHub", url: "https://github.com/lib4x/" },
    { label: "主页", url: "https://www.aibuddy.day" },
  ],
  // 能力定位(能力定位块) —— 企业 AI 产品 / Agent 系统工程 / 技术领导与交付。
  positioning: [
    { label: "企业 AI 产品", value: "覆盖生成式 AI 功能产品化、人才与简历智能检索，以及招聘 Agent 产品建设。" },
    {
      label: "Agent 系统工程",
      value: "能够落地通用 Agent、Agent Team、任务运行时、工具与 Skills、Sandbox、评估及运行治理。",
    },
    { label: "技术领导与交付", value: "兼具业务建模、架构取舍、核心开发、团队协作与生产交付能力。" },
  ],
  // AI-Native 研发实践(研发实践块)。
  practices: [
    {
      title: "将 Harness Engineering 延伸到研发过程",
      intro:
        "将 Agentic Coding 作为当前主要研发方式之一，持续把项目知识和验证机制沉淀进仓库，让开发者与 Coding Agent 共享架构上下文、代码边界和交付标准。",
      points: [
        {
          label: "可读上下文",
          value: "将架构原则、包职责、依赖边界、代码规范和关键决策沉淀为版本化仓库文档与 Skills。",
        },
        {
          label: "可执行约束",
          value:
            "通过 TypeScript strict、Zod Schema、Format、Lint、Stylelint、Typecheck 和 Build 将质量要求转化为自动检查。",
        },
        {
          label: "跨端复用",
          value:
            "以 pnpm + Turborepo 组织 15 个职责明确的工作区包，复用 Agent Runtime、UI、Hooks 与 Contracts，通过适配层区分 Web 与 Desktop 存储和运行环境。",
        },
      ],
    },
  ],
  // 核心项目(与工作经历并列的展示实体) —— aibuddy 旗舰项目。
  projects: [
    {
      name: "aibuddy",
      url: "https://www.aibuddy.day",
      role: "独立 AI Builder",
      period: "2023 – 至今",
      intro:
        "个人独立设计、开发并持续维护的生产级通用 Agent 工作平台，支持通用 Agent 独立执行任务、Agent Team 协作、计划任务与结构化交付，并在招聘与人才服务领域完成双侧业务场景落地。",
      facts: [
        { label: "通用产品", value: "Agent Tasks 与交付物 · Teams 与 Experts · Schedules · Agent Toolkit" },
        { label: "业务场景", value: "招聘 BD 商机雷达 · 职位—简历匹配与求职教练" },
        { label: "核心架构", value: "TypeScript · React · AI SDK · Hono · BullMQ · Electron" },
        { label: "运行与隔离", value: "PostgreSQL / Redis · SQLite · Node / Daytona / E2B Sandbox" },
      ],
      highlights: [
        {
          title: "构建通用 Agent 产品与协作体系",
          body: "以目标、约束、上下文、工具、状态、交付物和验收标准定义 Task，支持通用 Agent 独立执行，以及 Agent Team 通过任务分工、专家协作和结构化交付完成复杂目标。",
        },
        {
          title: "落地招聘与人才服务双侧场景",
          body: "Workbench 面向招聘 BD，组织公司、市场信号、商机、职位、人才与交付力；Career 面向候选人，以简历和目标职位为证据完成匹配分析、简历优化、面试准备与模拟面试。",
        },
        {
          title: "建设完整的生产运行配套",
          body: "围绕 Agent Runtime 统一 Tools、MCP、Skills、知识、记忆和上下文压缩，以 Tool 承载人工介入，并配套后台任务、定时运行、Sandbox、执行轨迹、用量分析与评估观测，交付 Web 和 Desktop 产品。",
        },
      ],
      achievements: [
        "独立完成从产品定义、系统架构、核心开发到多端交付的完整链路，形成 15 个职责明确的工作区包",
        "落地招聘 BD 商机雷达与职位—简历匹配两个业务场景，交付 Web 与 Desktop 双端产品",
      ],
      stack: [
        "Harness Engineering",
        "Long-Horizon Agents",
        "Context Engineering",
        "Tool Use / MCP",
        "Sandboxed Execution",
        "Agent Evals / Observability",
      ],
    },
  ],
  interests: ["机械键盘", "骑行", "下厨", "亲子陪伴"],
  experience: [
    {
      period: "2023.06 – 至今",
      company: "科锐国际",
      title: "AI 平台架构师",
      summary:
        "围绕垂直招聘与中心人才数据场景，在三个独立产品中持续推进 AI 能力落地：2023 年负责医脉同道生成式 AI 功能架构，2024 年负责 MS 智能检索架构，2025 年起主导 Mira Agent 产品建设；主要承担技术方案、系统边界、核心契约与关键链路实现。",
      stack: [
        "Python",
        "LangChain / Pydantic",
        "Hybrid Search",
        "LLM-as-a-Judge",
        "Tool Definition",
        "Agent Skills",
        "Context Compaction",
        "Harness Engineering",
      ],
      projects: [
        "2023｜医脉同道 · 生成式 AI 产品化：负责 AI 功能架构并参与核心开发，将简历解析与优化、JD 改写等能力接入垂直招聘产品，落地结构化输入输出、多端流式交互和业务系统集成",
        "2024｜MS · 中心人才与简历智能检索：负责检索架构并参与核心开发，以结构化语义抽取识别职位、技能、行业和经验等条件，构建 Embedding + BM25 + 业务规则召回 + rerank 混合检索；使用 Python 构建离线评估脚本，组织评测集并批量运行检索与 LLM-as-a-Judge",
        "2025–至今｜Mira · Agent 架构设计：参考 LangChain 体系及其 Deep Research 项目并调研 Pydantic 校验机制，选择 TypeScript 作为 AI-Native 主技术栈，主导形成统一 Tool 契约与执行体系，以 Tool 承载人工介入，并通过 view-skill Tool 按需加载 Skills，配合上下文压缩支撑多步骤任务",
        "2025–至今｜Mira · 招聘能力落地：将招聘业务流程、判断规则、执行步骤和输出标准沉淀为场景提示词；按业务目标设计具体 Tools 的能力粒度、职责边界、输入输出和错误语义",
      ],
      achievements: [
        "使 Prompt 原型进入真实用户流程，推动生成式 AI 从能力验证进入实际业务使用",
        "以离线评估 + LLM-as-a-Judge 建立检索质量的评分、版本对比与失败归因机制",
        "将招聘 SOP 沉淀为可组合、可复用的 Agent Skills，Agent 能按业务目标组合能力完成任务",
      ],
    },
    {
      period: "2020.12 – 2023.06",
      company: "科锐国际",
      title: "资深全栈工程师 · 技术负责人",
      summary:
        "前期负责医脉同道 C 端招聘系统重构与核心链路建设，后期作为技术负责人推动科技招聘业务从 0→1 孵化及持续迭代，覆盖需求评估、架构设计、核心开发、任务拆解和生产交付。",
      stack: ["Spring Cloud", "整洁架构", "Elasticsearch", "DataWorks", "数据治理", "研发效能"],
      projects: [
        "医脉同道｜C 端系统重构：为支撑小程序和后续产品迭代，重新设计后端接口与核心业务模型，通过新旧实现渐进替换控制改造风险；随后主导 Spring Cloud 微服务重构，按适配、应用、领域和基础设施分层明确系统边界",
        "科技招聘｜0→1 业务孵化：作为技术负责人将业务目标拆解为首版范围和迭代计划，负责需求评估、方案取舍、核心开发、任务分工与交付节奏",
        "数据与推荐：打通垂直招聘系统与公司数据中台，基于 DataWorks 建设数据同步和加工链路，参与招聘主题建模并统一职位、候选人、曝光、沟通及转化指标；基于 Elasticsearch 重构推荐与分发逻辑",
        "研发效能与稳定性：参与建设 CFD 跨职能协作机制和 LightMerge 多分支集成方案，优化需求流转、分支协作与故障响应",
      ],
      achievements: [
        "推动科技招聘产品从 0→1 上线并进入持续迭代",
        "推荐 / 分发相关核心指标最高提升 25%+",
        "系统故障 MTTR 降低约 20%",
      ],
    },
    {
      period: "2018.09 – 2020.12",
      company: "华尔英赛",
      title: "技术负责人",
      summary: "从 0→1 组建技术团队并建设跨境电商 ERP，负责业务梳理、架构设计、核心开发、任务拆解与版本交付。",
      stack: ["Spring Boot", "模块化单体", "跨境电商 ERP", "系统集成", "团队管理"],
      projects: [
        "团队与交付：从业务流程和首版范围入手拆解采购、库存、订单与财务等核心需求，组织研发任务和版本节奏",
        "模块化单体架构：考虑早期业务边界持续变化和团队规模，采用 Spring Boot 模块化单体而非过早拆分微服务，按业务域控制模块职责与依赖",
        "多平台数据集成：建立内部标准数据模型和系统适配边界，对接 Amazon、Walmart、百胜 ERP、自研 ERP 与独立站等系统",
      ],
      achievements: [
        "推动 ERP 从 0→1 完成建设并上线投入使用，累计建设 20+ 核心模块",
        "统一 5+ 平台的商品、订单与库存数据链路，减少重复录入和人工对账",
      ],
    },
    {
      period: "2016.11 – 2018.09",
      company: "智慧芽",
      title: "高级后端工程师",
      summary:
        "面向不同企业对业务流程与数据结构的差异化需求，建设可配置的表单、流程与数据协同能力，降低 SaaS 场景下的重复定制成本。",
      stack: ["表单引擎", "BPM", "Spring Cloud", "Kafka", "最终一致性"],
      projects: [
        "表单与流程配置化：将稳定的表单运行机制与企业差异化配置分离，设计覆盖表单定义、前端渲染、校验规则、BPM 编排和数据分发的配置模型，并协同前端与业务服务统一接口，支撑 50+ 业务表单灵活编排和快速上线",
        "事件驱动数据协同：设计表单提交后的数据路由与分发链路，根据配置连接 BPM、检索引擎和多个业务微服务，通过 Kafka 异步解耦、失败重试与补偿机制处理跨服务最终一致性",
      ],
    },
    {
      period: "2014.07 – 2016.11",
      company: "海贝网络科技（益进）",
      title: "全栈工程师",
      summary: "基于既有 Web 业务独立建设移动 APP 后端，并持续完善搜索、性能优化与自动化交付能力。",
      stack: ["APP 后端", "Elasticsearch", "Redis", "Docker", "Jenkins CI/CD"],
      projects: [
        "APP 后端建设：基于既有 Web 系统，独立完成移动 APP 后端设计与开发，在 2 个月内建成用户认证、内容服务、搜索与消息通知等核心能力，保障 APP 如期上线",
        "搜索与性能优化：接入 Elasticsearch 建设内容搜索能力，并通过 Redis 缓存优化高频接口，降低热点请求延迟、提升服务稳定性",
        "自动化交付链路：引入 Docker 容器化与 Jenkins CI/CD，打通代码提交、构建与发布流程",
      ],
    },
    {
      period: "2013.01 – 2014.07",
      company: "育儿网",
      title: "全栈工程师",
      summary: "负责母婴社区活动与互动功能开发，覆盖需求理解、前后端实现、系统对接及上线交付。",
      stack: ["全栈开发", "活动项目", "社区互动", "系统对接"],
      projects: [
        "活动项目交付：独立完成市场活动页的需求拆解、页面实现、交互开发、接口联调与上线",
        "社区互动建设：开发评论、点赞、分享等互动能力，并与论坛团队完成评论系统对接",
      ],
    },
  ],
  education: [{ school: "华侨大学", degree: "数学 · 本科", year: "" }],
  skillsInferred: true,
  skills: [
    { name: "Harness Engineering", level: 92 },
    { name: "Long-Horizon Agents", level: 90 },
    { name: "Context Engineering", level: 88 },
    { name: "Tool Use / MCP / Agent Skills", level: 88 },
    { name: "Agent Evals / Observability", level: 85 },
    { name: "Python / TypeScript / Node.js", level: 90 },
    { name: "React / Electron", level: 86 },
    { name: "Java / Spring", level: 90 },
    { name: "PostgreSQL / MySQL", level: 85 },
    { name: "Redis / Kafka", level: 82 },
    { name: "Docker / CI/CD", level: 82 },
  ],
  highlights: [
    "科锐国际招聘场景 AI 三连跳：医脉同道生成式 AI 功能(2023) → MS 中心人才与简历智能检索(2024) → Mira Agent 产品建设(2025)",
    "独立构建生产级通用 Agent 工作平台 aibuddy，支持通用 Agent 执行 Task、Agent Team 协作，并落地招聘 BD 商机雷达与职位—简历匹配",
    "13 年全栈工程：Java / Spring 后端 + TypeScript / React 前端 + 平台架构与小团队交付",
    "主导单体到 Spring Cloud 微服务迁移与 ES 重构，核心指标提升 25%+、系统 MTTR 降低约 20%",
  ],
  certifications: [],
  languages: [],
  tags: ["Long Horizon", "Harness Engineering", "Agent Evals", "RAG", "MCP", "全栈", "平台架构"],
  aiPortrait:
    "13 年全栈工程转型 AI 架构，擅长把 LLM 能力落到可观测、可恢复、可控的工程闭环；在科锐国际连续推进生成式 AI、智能检索与 Mira Agent 三代招聘 AI 产品，并独立构建生产级通用 Agent 工作平台 aibuddy，平台架构与小团队交付经验扎实。",
  intent: "high",
  source: "self",
  status: "ready",
};

/**
 * Pooled candidates (not self-owned) — so the 人才库 list renders the resume-timeline
 * cards with real experience / education / touch data (the lean list row previews
 * the top-2 experience + top-1 education + touch count/latest). Normalized shape
 * like CAREER_CANDIDATE, plus a `touches` timeline (ordinal 0 = latest). Fixed
 * UUIDs keep re-seeding idempotent.
 */
const POOL_ZHANG = "e0000000-0000-4000-8000-000000000010";
const POOL_CHEN = "e0000000-0000-4000-8000-000000000011";

/** Idempotency probe — checked before inserting the batch. */
export const POOL_CANDIDATE_IDS = [POOL_ZHANG, POOL_CHEN];

export const POOL_CANDIDATES = [
  {
    id: POOL_ZHANG,
    name: "张凌燕",
    headline: "AI 产品经理",
    currentCompany: "蚂蚁集团",
    gender: "female",
    age: 30,
    city: "上海",
    years: 5,
    func: "AI 产品",
    industry: "AI Agent",
    phone: "138 0175 2030",
    email: "zhanglingyan@example.com",
    wechat: "zhang_ly",
    summary: "5 年 AI 产品经验，聚焦策略与话术的灵活配置与复用，推动多渠道客户运营效率与策略一致性提升。",
    skillsInferred: true,
    highlights: ["主导多渠道策略与话术配置平台", "推动客户运营效率与策略一致性提升"],
    certifications: [],
    languages: ["中文", "英语"],
    tags: ["AI 产品", "多渠道运营", "策略配置"],
    aiPortrait:
      "5 年 AI 产品经理，擅长把策略与话术抽象为可配置、可复用的多渠道运营能力；当前积极看机会，期望薪资高于市场约 20%，对平台化与策略一致性有清晰方法论，落地推动力强。",
    expectedSalary: { min: 60, max: 90 },
    marketPct: 62,
    expectationPct: 84,
    risks: ["期望薪资高于市场约 20%，谈判前先对齐带宽", "5 年经验对标高级职级，需核实带团队 / 平台深度"],
    intent: "high",
    source: "pool",
    sourceNote: "2025 入库",
    status: "shallow",
    experience: [
      {
        period: "2025.04 - 至今",
        company: "蚂蚁",
        title: "AI 产品经理",
        summary: "支持策略和话术的灵活配置与复用，实现多渠道配置使用，并推动渠道侧优化交互。",
        stack: [],
        projects: [],
      },
      { period: "2025.04 - 未知", company: "蚂蚁集团", title: "AI 产品经理", stack: [], projects: [] },
    ],
    education: [{ school: "伦敦国王学院", degree: "Big Data in Culture & Society · 硕士", year: "2019.09 - 2021.07" }],
    skills: [
      { name: "AI 产品设计", level: 82 },
      { name: "用户运营", level: 78 },
    ],
    touches: [
      {
        date: "2026.07.14",
        consultant: "Alex Zhou(周和春)",
        summary:
          "支持策略和话术的灵活配置与复用，实现多渠道配置使用，并推动渠道侧优化交互，提高客户运营效率与策略一致性",
        outcome: "正向",
      },
      {
        date: "2026.05.20",
        consultant: "Alex Zhou(周和春)",
        summary: "同步 AI 产品方向的机会，候选人表示开放",
        outcome: "正向",
      },
      { date: "2026.03.02", consultant: "徐顾问", summary: "首次电话沟通，了解当前职责与期望", outcome: "正向" },
      { date: "2025.12.11", consultant: "徐顾问", summary: "微信初步接触，交换背景资料", outcome: "无进展" },
      { date: "2025.10.08", consultant: "徐顾问", summary: "入库并完成基础画像采集", outcome: "无进展" },
    ],
    activitySignals: [
      { occurredAt: "08-05", detail: "更新简历，补充多渠道策略配置成果", strength: "强" },
      { occurredAt: "07-22", detail: "在职状态改为「开放机会」", strength: "中" },
      { occurredAt: "07-03", detail: "活跃于 AI 产品社群讨论", strength: "环境" },
    ],
  },
  {
    id: POOL_CHEN,
    name: "陈先生",
    headline: "AI 产品经理",
    currentCompany: "AI 健康出海公司",
    gender: "male",
    age: 35,
    city: "深圳",
    years: 10,
    func: "AI 产品",
    industry: "医疗健康",
    phone: "139 2288 4610",
    email: "chen.pm@example.com",
    wechat: "chen_hpm",
    summary: "10 年产品经验，从 0 到 1 规划设计血糖管理算法产品，覆盖算法研发管理平台与智能问答机器人。",
    skillsInferred: true,
    highlights: ["从 0 到 1 血糖管理算法产品", "机器学习算法平台 + NLP 智能问答"],
    certifications: [],
    languages: ["中文", "英语"],
    tags: ["AI 产品", "医疗健康", "从 0 到 1", "NLP"],
    aiPortrait:
      "10 年产品经验，医疗健康 + 算法产品复合背景，有从 0 到 1 规划血糖管理算法产品的经历；意向开放但偏谨慎，看重赛道与团队匹配，决策周期偏长，需多轮跟进。",
    expectedSalary: { min: 80, max: 120 },
    marketPct: 71,
    expectationPct: 76,
    risks: ["意向为「开放」而非积极，需确认真实需求后再推进", "跨赛道（硬件 → AI 健康）经历，需核实产品闭环深度"],
    intent: "medium",
    source: "pool",
    sourceNote: "2024 入库",
    status: "shallow",
    experience: [
      {
        period: "2023.10 - 至今",
        company: "AI 健康出海公司",
        title: "AI 产品经理",
        summary:
          "从 0 到 1 规划设计血糖管理算法产品，包括算法研发管理平台（机器学习算法）和智能问答机器人（NLP、智能推荐算法），迭代设计。",
        stack: [],
        projects: [],
      },
      { period: "2021.06 - 2023.09", company: "深圳硅基仿生科技公司", title: "AI 产品经理", stack: [], projects: [] },
    ],
    education: [{ school: "济南大学", degree: "制药工程 · 本科", year: "2011.01 - 2015.06" }],
    skills: [
      { name: "算法产品", level: 80 },
      { name: "NLP 应用", level: 76 },
    ],
    touches: [
      {
        date: "2026.07.14",
        consultant: "Alex Zhou(周和春)",
        summary:
          "从 0 到 1 规划设计血糖管理算法产品，包括算法研发管理平台（机器学习算法）和智能问答机器人（NLP、智能推荐算法），迭代设计",
        outcome: "正向",
      },
      {
        date: "2026.06.02",
        consultant: "Alex Zhou(周和春)",
        summary: "对海外健康赛道机会有兴趣，约二次深聊",
        outcome: "正向",
      },
      { date: "2026.04.18", consultant: "徐顾问", summary: "复盘上一段面试反馈，校准期望", outcome: "正向" },
      { date: "2026.02.09", consultant: "徐顾问", summary: "推荐至某职位，未通过初筛", outcome: "中止" },
      { date: "2025.12.22", consultant: "徐顾问", summary: "电话沟通职业规划", outcome: "正向" },
      { date: "2025.10.30", consultant: "王顾问", summary: "邮件跟进，补充作品集", outcome: "无进展" },
      { date: "2025.09.14", consultant: "王顾问", summary: "首次接触，介绍平台", outcome: "无进展" },
      { date: "2025.08.01", consultant: "王顾问", summary: "入库并完成基础画像采集", outcome: "无进展" },
    ],
    activitySignals: [
      { occurredAt: "07-18", detail: "补充作品集与算法产品案例", strength: "中" },
      { occurredAt: "06-30", detail: "浏览海外健康赛道职位", strength: "中" },
      { occurredAt: "06-10", detail: "所在赛道招聘活跃度上升", strength: "环境" },
    ],
  },
];
