/**
 * Career / matching seed fixtures — a small slice so the 职途 Career pages render
 * real data end-to-end without running the agent first:
 *   - one self-owned candidate (attached to the admin user at seed time),
 *   - three job postings hung off the workbench seed companies (澜图 / 衡术),
 *   so the job list is populated and "生成分析" has a real (candidate, job) pair.
 *
 * The candidate is Jonathan's REAL résumé (ported from the aibuddy-web /resume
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
 * The demo self-owned résumé — Jonathan's real profile, ported from aibuddy-web's
 * `resume-data.ts`. `ownerUserId` is attached at seed time (the admin user's id is
 * generated per seed, so it can't be a static constant here). Skill levels are
 * inferred (the source résumé lists skills without scores) → `skillsInferred`.
 */
export const CAREER_CANDIDATE = {
  id: "e0000000-0000-4000-8000-000000000001",
  name: "Jonathan",
  headline: "AI & Agent 工程师 · 全栈 / 平台",
  currentCompany: "科锐国际",
  gender: "male",
  age: 38,
  city: "苏州",
  years: 13,
  func: "AI Agent 工程",
  industry: "AI Agent",
  phone: "137 0512 8899",
  email: "jonathan@aibuddy.day",
  wechat: "jonathan_ai",
  summary:
    "2023 年开始投入 AI 工程化，从招聘场景里的简历智能助手、语义匹配系统，逐步走向 ReAct、Agent 工程化落地和 Agent Harness。关注点不是单次模型调用，而是把 LLM 能力落到可观测、可恢复、可预算的工程闭环。具备 13 年全栈工程经验，长期负责 Java / Spring 后端、TypeScript / React 前端、平台架构演进和小团队交付。",
  experience: [
    {
      period: "2023.06 – 至今",
      company: "科锐国际",
      title: "AI / Agent 工程师",
      department: "研发",
      summary:
        "围绕招聘业务中的内容生成、语义检索和 Agent 工程化，按阶段推进 AI 能力从业务辅助工具走向可复用的 Agent 应用能力。",
      stack: ["Agent", "MCP", "Agent Skills", "Vercel AI SDK", "RAG", "Prompt"],
      projects: [
        "2023 年，建设简历智能助手，覆盖简历解析、内容改写、JD 对齐和多端实时输出，提升招聘顾问处理候选人材料的效率",
        "2024 年，建设语义匹配系统，将关键词检索扩展为 Embedding、BM25、规则召回与 rerank 组合，提高人岗匹配的可解释性和召回质量",
        "2025 年，从 ReAct 原型探索推进到 Agent 工程化落地，整合 Sandbox、MCP、Skills、知识 / 记忆和浏览器自动化能力，提供统一执行入口",
        "2026 年，将 Agent 工程实践整理为 aibuddy 开源项目与公开文档，沉淀运行时、上下文系统和 Harness 工程设计经验",
      ],
    },
    {
      period: "2020.12 – 2023.06",
      company: "科锐国际",
      title: "高级全栈工程师",
      department: "研发",
      summary: "参与一站式招聘平台的核心架构演进，负责服务拆分、领域分层和关键链路性能优化。",
      stack: ["Spring Cloud", "整洁架构", "性能调优", "Elasticsearch", "灰度发布"],
      projects: [
        "主导部分业务从单体迁移到 Spring Cloud 微服务，按适配、应用、领域、基础设施四层梳理模块边界",
        "基于 Elasticsearch 重构推荐和分发逻辑，推动人均曝光、点击率、沟通转化等核心指标提升 25%+",
        "参与建立 CFD 虚拟团队协作机制和 LightMerge 多分支方案，系统故障 MTTR 降低约 20%",
      ],
    },
    {
      period: "2018.09 – 2020.12",
      company: "华尔英赛",
      title: "技术负责人",
      summary: "从 0→1 搭建跨境电商 ERP 技术体系，负责团队组建、系统架构和外部平台数据集成。",
      stack: ["Java", "Spring Boot", "模块化单体", "React", "ERP 对接", "团队管理"],
      projects: [
        "组建技术团队并负责日常技术交付，搭建 Spring Boot 模块化单体后端，按采购、库存、订单、财务等业务域拆分 20+ 模块",
        "统一 Amazon、Walmart、百胜 ERP、自研 ERP 和独立站等 5+ 系统的数据模型，减少多平台重复录入和人工对账",
        "整理研发成果并主导申请 20+ 软件著作权，配合公司完成国家高新技术企业申报",
      ],
    },
    {
      period: "2016.11 – 2018.09",
      company: "智慧芽",
      title: "高级后端工程师",
      summary: "负责 SaaS 平台基础能力建设，重点投入用户中心、权限体系和表单引擎中台化。",
      stack: ["用户中心", "表单引擎中台化", "Spring Cloud", "Kafka", "最终一致性"],
      projects: [
        "建设用户中心能力，统一登录、组织架构和权限模型，支撑 10+ 子系统的身份识别与授权",
        "主导表单引擎中台化重构，统一配置、渲染和接入流程，支撑 50+ 业务表单快速上线",
        "参与 10+ 核心服务的 Spring Cloud 拆分，通过 Kafka 和补偿机制处理跨服务最终一致性问题",
      ],
    },
    {
      period: "2014.07 – 2016.11",
      company: "海贝网络科技（益进）",
      title: "全栈工程师",
      summary: "负责移动 APP 后端从 0 到上线，并逐步补齐搜索、缓存和发布链路等工程能力。",
      stack: ["PHP", "APP 后端", "Elasticsearch", "Docker", "Jenkins", "Redis"],
      projects: [
        "独立负责移动 APP 后端从 0 到上线，2 个月内交付认证、内容、搜索、通知等核心模块",
        "接入 Elasticsearch 支撑内容搜索，并通过 Docker 容器化与 Jenkins CI/CD 打通提交到发布链路",
        "为高频接口接入 Redis 缓存，降低热点请求延迟并提升接口稳定性",
      ],
    },
    {
      period: "2013.01 – 2014.07",
      company: "育儿网",
      title: "全栈工程师",
      summary: "从市场活动页和社区互动功能起步，完整参与前端页面、接口开发和上线联调。",
      stack: ["PHP", "jQuery", "活动页开发", "评论系统"],
      projects: [
        "独立完成市场活动页从需求、切图、交互到接口联调的完整交付",
        "开发评论、点赞、分享等互动功能，并与论坛团队对接评论系统",
      ],
    },
  ],
  education: [{ school: "华侨大学", degree: "数学 · 本科", year: "" }],
  skillsInferred: true,
  skills: [
    { name: "Agent Harness", level: 92 },
    { name: "Agent", level: 90 },
    { name: "MCP", level: 86 },
    { name: "RAG", level: 85 },
    { name: "ReAct", level: 84 },
    { name: "Prompt", level: 84 },
    { name: "Java", level: 90 },
    { name: "Spring Cloud / Boot", level: 90 },
    { name: "TypeScript", level: 88 },
    { name: "React", level: 86 },
    { name: "Elasticsearch", level: 82 },
    { name: "Kafka", level: 80 },
  ],
  highlights: [
    "招聘场景 AI 落地四连跳：简历智能助手(2023) → 语义匹配系统(2024) → Agent 工程化(2025) → Agent Harness(2026)",
    "主导单体到 Spring Cloud 微服务迁移与 ES 重构，核心指标提升 25%+、系统 MTTR 降低约 20%",
    "13 年全栈工程：Java / Spring 后端 + TypeScript / React 前端 + 平台架构与小团队交付",
    "开源 aibuddy，沉淀长任务 Agent 的状态管理、上下文预算、恢复机制与可观测设计",
  ],
  certifications: [],
  languages: [],
  tags: ["Agent Harness", "长任务 Agent", "RAG", "MCP", "全栈", "从 0 到 1", "平台架构"],
  aiPortrait:
    "13 年全栈工程转型 AI / Agent 工程，擅长把 LLM 能力落到可观测、可恢复、可预算的工程闭环；从简历助手到 Agent Harness 连续四年演进，平台架构与小团队交付经验扎实。",
  intent: "high",
  source: "self",
  status: "ready",
};

/**
 * Pooled candidates (not self-owned) — so the 人才库 list renders the résumé-timeline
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
