/**
 * Workbench seed fixtures — a small but well-formed slice of the mock domain
 * (`packages/app/src/pages/workbench/*`) converted to the canonical backend
 * shape, so the radar + 360 pages render real data instead of empty states.
 *
 * Fixed UUIDs keep re-seeding idempotent. The three companies exercise the whole
 * enrichment cascade on the 360, so every state is visible without running the agent:
 *   - 澜图智能  — fully enriched: full dossier, every section `confirmed` (green tags).
 *   - 深势智算  — mid-cascade: public pass done (insight/pitch), deep sections
 *                 `public_exhausted` → the amber banners + 「私域深挖」trigger show.
 *   - 衡术医疗  — `needs_review`, no dossier → review queue + 需人工补齐 placeholders.
 */

// Stable ids so signals / opportunities can reference their company + re-seed is idempotent.
const CO_LANTU = "a0000000-0000-4000-8000-000000000001";
const CO_HENGSHU = "a0000000-0000-4000-8000-000000000002";
const CO_SHENSHI = "a0000000-0000-4000-8000-000000000003";

const SIG_LANTU_FIN = "b0000000-0000-4000-8000-000000000001";
const SIG_LANTU_HIRE = "b0000000-0000-4000-8000-000000000002";
const SIG_LANTU_EXEC = "b0000000-0000-4000-8000-000000000003";
const SIG_HENGSHU_HIRE = "b0000000-0000-4000-8000-000000000004";
const SIG_SHENSHI_FIN = "b0000000-0000-4000-8000-000000000005";

export const WORKBENCH_COMPANY_IDS = [CO_LANTU, CO_HENGSHU, CO_SHENSHI];

export const WORKBENCH_COMPANIES = [
  {
    id: CO_LANTU,
    name: "澜图智能",
    unifiedSocialCreditCode: "91310104MA1FL0000X",
    aliases: ["澜图", "LanTu AI"],
    domain: "lantu.ai",
    industry: "AI Agent",
    stage: "B轮",
    city: "上海",
    district: "徐汇",
    headcount: 480,
    foundedYear: 2021,
    investors: ["红杉中国", "高瓴"],
    description: "面向企业的 Agent 推理基础设施与运行时，主打长任务稳定执行与私有化部署，客户集中在金融与制造。",
    highlights: [
      { label: "主营业务", value: "Agent 推理引擎 / 运行时" },
      { label: "最新融资", value: "8000 万美元 B 轮 · 2 小时前" },
      { label: "核心客群", value: "金融、制造、能源" },
      { label: "技术栈", value: "Rust / CUDA / Kubernetes" },
      { label: "近 90 天 JD", value: "61 个（+38%）" },
      { label: "我方覆盖", value: "3 名顾问触达过" },
    ],
    score: 94,
    culture: [
      {
        dimension: "价值观",
        assessment: "工程师主导、公开争论",
        confidence: "high",
        evidence: "公众号《我们如何做 Agent 的工程文化》提到 RFC 全员可评论，技术决策不由管理层拍板。",
      },
      {
        dimension: "工作节奏",
        assessment: "高强度，双周发布",
        confidence: "medium",
        evidence: "JD 中反复出现「双周迭代」「on-call 轮值」；员工评价提到旺季加班明显。",
      },
      {
        dimension: "晋升机制",
        assessment: "双通道，半年一评",
        confidence: "medium",
        evidence: "招聘页写明技术/管理双序列，L4 以上需跨部门评审。",
      },
      {
        dimension: "用人偏好",
        assessment: "偏大厂基础架构背景",
        confidence: "high",
        evidence: "近 60 个 JD 中 72% 要求分布式系统或编译器经验，且多要求 5 年以上。",
      },
    ],
    keyPeople: [
      { name: "沈某某", role: "联合创始人 / CTO", kind: "decision_maker" },
      { name: "廖某某", role: "基础设施负责人", kind: "hiring_manager" },
      { name: "周某某", role: "HRD", kind: "key_contact" },
    ],
    engagements: [
      { date: "2026-03", summary: "交付「编译器专家」1 人，已过保", kind: "success" },
      { date: "2025-11", summary: "框架协议签署，费率 22%", kind: "contract" },
      { date: "2025-09", summary: "首次 BD 接触，由 CTO 引荐", kind: "contact" },
    ],
    status: "confirmed",
  },
  {
    id: CO_HENGSHU,
    name: "衡术医疗",
    unifiedSocialCreditCode: "91320594MA1MB0000Y",
    aliases: ["衡术"],
    domain: "hengshu-med.com",
    industry: "医疗器械",
    stage: "C轮",
    city: "苏州",
    district: "工业园区",
    headcount: 1200,
    foundedYear: 2016,
    investors: ["启明创投", "国投招商"],
    description: "腔镜手术机器人整机与耗材研发商，第二代产品处于注册取证阶段，商业化团队正在从 0 到 1 搭建。",
    highlights: [
      { label: "主营业务", value: "腔镜手术机器人 / 高值耗材" },
      { label: "最新进展", value: "二代机型进入注册取证" },
      { label: "核心客群", value: "三甲医院、区域医联体" },
      { label: "近 90 天 JD", value: "78 个（+62%）" },
      { label: "我方覆盖", value: "1 名顾问触达过" },
    ],
    score: 88,
    culture: [
      {
        dimension: "价值观",
        assessment: "临床导向、流程严谨",
        confidence: "high",
        evidence: "官网人才页强调「一切以临床结果为准」，JD 普遍要求法规合规意识。",
      },
      {
        dimension: "用人偏好",
        assessment: "偏外资器械背景",
        confidence: "high",
        evidence: "高级岗 JD 中 8 成点名要求外资器械或 III 类证经验。",
      },
    ],
    keyPeople: [
      { name: "陈某某", role: "COO", kind: "decision_maker" },
      { name: "吴某某", role: "注册事务总监", kind: "hiring_manager" },
      { name: "何某某", role: "招聘负责人", kind: "key_contact" },
    ],
    engagements: [
      { date: "2026-01", summary: "提交 2 位临床研究候选人，未成单", kind: "follow_up" },
      { date: "2025-08", summary: "首次接触，未签框架", kind: "contact" },
    ],
    status: "needs_review",
  },
  {
    id: CO_SHENSHI,
    name: "深势智算",
    aliases: ["深势"],
    industry: "AI 基础设施",
    stage: "A轮",
    city: "北京",
    district: "海淀",
    headcount: 160,
    foundedYear: 2023,
    investors: ["源码资本"],
    description: "为科学计算与工业仿真提供 GPU 算力调度与训练平台，近期启动商业化团队组建。",
    highlights: [
      { label: "主营业务", value: "GPU 算力调度 / 训练平台" },
      { label: "近 90 天 JD", value: "24 个（新开）" },
      { label: "我方覆盖", value: "未触达" },
    ],
    score: 71,
    culture: [],
    keyPeople: [{ name: "待补齐", role: "CTO", kind: "decision_maker" }],
    engagements: [],
    // Confirmed → public enrich ran (insight/pitch filled); deep sections await 私域深挖.
    status: "confirmed",
  },
] as const;

export const WORKBENCH_DOSSIERS = [
  {
    companyId: CO_LANTU,
    status: "confirmed",
    data: {
      insight: {
        verdict: "融资后 12 个月的扩编窗口已经打开，基础设施线是最优切入点。",
        confidence: "high",
        confidenceNote: "5 类信号交叉验证",
        reasons: [
          "B 轮 8000 万美元到账 3 天内即新增 23 个 JD，且薪资带宽较上季上浮 15% — 预算是真实的",
          "技术岗由 CTO 直接决策，决策链只有两层，历史平均建单周期 11 天",
          "该方向人才池 214 人，我方已覆盖 68 人，交付确定性高于同类岗均值",
        ],
        suggestedAction: "48 小时内约 CTO，先给推理引擎方向 3 份人选画像；海外 GTM 岗留到第二次沟通再谈。",
      },
      pitch: {
        opener:
          "看到你们 B 轮之后在补推理引擎和出海两条线。我手上有 3 位做过千级并发长任务调度的人，其中一位刚完整经历过同类系统从 0 到 1。",
        attractions: [
          "RFC 全员可评论，技术决策不由管理层拍板",
          "技术 / 管理双通道，半年一评",
          "B 轮到账，18 个月现金流充足",
        ],
        risks: ["双周发布 + on-call 轮值，节奏偏紧", "高级岗普遍卡 5 年以上分布式经验"],
      },
      headcountTrend: [
        { period: "24Q3", count: 210 },
        { period: "24Q4", count: 248 },
        { period: "25Q1", count: 286 },
        { period: "25Q2", count: 320 },
        { period: "25Q3", count: 362 },
        { period: "25Q4", count: 398 },
        { period: "26Q1", count: 430 },
        { period: "26Q2", count: 480 },
      ],
      departments: [
        { name: "基础设施", count: 142, delta: "+23" },
        { name: "算法", count: 96, delta: "+11" },
        { name: "商业化", count: 54, delta: "+9" },
        { name: "产品设计", count: 38, delta: "+4" },
        { name: "职能", count: 44, delta: "+1" },
        { name: "海外", count: 6, delta: "新设" },
      ],
      inflow: [
        { company: "某头部大模型公司", count: 18 },
        { company: "云厂商 AI 平台", count: 14 },
        { company: "芯片公司", count: 9 },
        { company: "拓意云图", count: 7 },
      ],
      outflow: [
        { company: "早期创业公司", count: 6 },
        { company: "云厂商", count: 4 },
        { company: "转出行业", count: 2 },
      ],
      tenure: "平均在职 1.9 年 · 净流入 +36 人（近 12 个月）",
      hiringRhythm: [3, 5, 4, 9, 7, 12, 18, 23],
      roleAging: [
        { role: "推理引擎架构师", days: 9, status: "急招" },
        { role: "海外 GTM 负责人", days: 14, status: "急招" },
        { role: "Agent 应用产品总监", days: 31, status: "正常" },
        { role: "技术品牌负责人", days: 58, status: "常备挂岗" },
      ],
      salaryBands: [
        { band: "架构师 / P7", high: 88, low: 72 },
        { band: "高级工程师 / P6", high: 64, low: 58 },
        { band: "中级工程师 / P5", high: 44, low: 42 },
      ],
      vendors: [
        { name: "某外资猎企", note: "在服务 · 主要覆盖算法线" },
        { name: "某本土猎企", note: "曾服务 · 2025 年后无新单" },
        { name: "Mira（我方）", note: "框架已签 · 费率 22%" },
      ],
      risks: [
        { category: "股权", date: "2026-06", description: "B 轮后新增机构股东，董事会扩至 5 席", severity: "low" },
        {
          category: "用工",
          date: "2026-04",
          description: "社保参保 412 人，官宣 480 人，差额约 14%",
          severity: "medium",
        },
      ],
      reviews: {
        score: "4.2 / 5",
        trend: "↑ 0.3（近 6 个月）",
        positives: ["技术氛围好", "工程规范", "涨薪快"],
        negatives: ["加班多", "on-call 压力", "出差频繁"],
      },
      touches: ["已触达 · 2026-03", "未触达", "已触达 · 上周"],
      similar: [CO_SHENSHI],
      // Fully enriched (public + private) — every section confirmed (green tags on the 360).
      sectionStatus: {
        insight: "confirmed",
        pitch: "confirmed",
        org: "confirmed",
        hiring: "confirmed",
        reputation: "confirmed",
      },
    },
  },
  {
    // Mid-cascade: open-web pass done (insight + pitch), deep sections not found publicly →
    // `public_exhausted`. Exercises the 私域深挖 trigger + the amber section banners.
    companyId: CO_SHENSHI,
    status: "needs_review",
    data: {
      insight: {
        verdict: "A 轮后从 0 搭商业化团队,是早期切入、绑定核心岗的窗口。",
        confidence: "medium",
        confidenceNote: "融资信号为主,深度数据待私域",
        reasons: [
          "A 轮到账后官宣启动商业化,团队从 0 到 1 — 早期岗位密度高",
          "业务匹配度待接入我方人才池数据后确认(fit 暂缺)",
        ],
        suggestedAction: "先约创始人对齐商业化打法,再给 2 份销售负责人画像。",
      },
      pitch: {
        opener: "看到你们 A 轮后要搭商业化,我手上有几位从 0 到 1 建过 AI 商业化团队的人。",
        attractions: ["早期核心岗,期权空间大", "创始团队学术背景强"],
        risks: ["商业化路径未验证", "薪资带宽待明确"],
      },
      headcountTrend: [],
      departments: [],
      inflow: [],
      outflow: [],
      tenure: "",
      hiringRhythm: [],
      roleAging: [],
      salaryBands: [],
      vendors: [],
      risks: [],
      reviews: { score: "", trend: "", positives: [], negatives: [] },
      touches: [],
      similar: [CO_LANTU],
      sectionStatus: {
        insight: "confirmed",
        pitch: "confirmed",
        org: "public_exhausted",
        hiring: "public_exhausted",
        reputation: "public_exhausted",
      },
    },
  },
] as const;

function daysAgo(n: number): Date {
  return new Date(Date.now() - n * 24 * 60 * 60 * 1000);
}

export const WORKBENCH_SIGNALS = [
  {
    id: SIG_LANTU_FIN,
    companyId: CO_LANTU,
    type: "fin",
    impact: "strong",
    occurredAt: "2026-08-05",
    discoveredAt: daysAgo(1),
    title: "完成 8000 万美元 B 轮融资，红杉中国领投",
    detail: "资金用于推理基础设施与海外商业化。CEO 公开表示未来 12 个月团队规模翻倍。",
    impliedRoles: ["推理引擎架构师", "海外 GTM 负责人"],
    dedupeKey: "lantu:fin:2026-08-05:b-round",
    provenance: {
      source: "36氪 / 官方公众号",
      confidence: "high",
      sourceUrl: "https://36kr.com/p/lantu-b",
      fetchedAt: daysAgo(1).toISOString(),
    },
  },
  {
    id: SIG_LANTU_HIRE,
    companyId: CO_LANTU,
    type: "hire",
    impact: "strong",
    occurredAt: "2026-07-28",
    discoveredAt: daysAgo(6),
    title: "近 30 天新增 23 个 JD，基础设施方向占 6 成",
    detail: "推理引擎、调度、可观测三个方向同时开放，且薪资带宽较上季上浮约 15%。",
    impliedRoles: ["推理引擎架构师"],
    dedupeKey: "lantu:hire:2026-07-28:jd-surge",
    provenance: { source: "官网 / BOSS 直聘", confidence: "high", fetchedAt: daysAgo(6).toISOString() },
  },
  {
    id: SIG_LANTU_EXEC,
    companyId: CO_LANTU,
    type: "exec",
    impact: "medium",
    occurredAt: "2026-06-20",
    discoveredAt: daysAgo(20),
    title: "原云厂商 AI 平台总监加入，任基础设施负责人",
    detail: "新负责人到岗后通常有 1-2 个月的团队扩编窗口。",
    impliedRoles: [],
    dedupeKey: "lantu:exec:2026-06-20:infra-head",
    provenance: { source: "脉脉 / LinkedIn", confidence: "medium", fetchedAt: daysAgo(20).toISOString() },
  },
  {
    id: SIG_HENGSHU_HIRE,
    companyId: CO_HENGSHU,
    type: "hire",
    impact: "strong",
    occurredAt: "2026-08-04",
    discoveredAt: daysAgo(2),
    title: "近 30 天 47 个 JD，注册 / 临床 / 售后占 62%",
    detail: "二代机进入创新医疗器械特别审查通道，取证提速倒逼注册与临床团队补人。",
    impliedRoles: ["注册事务经理", "临床研究员"],
    dedupeKey: "hengshu:hire:2026-08-04:jd-surge",
    provenance: { source: "官网 / 猎聘 / BOSS", confidence: "high", fetchedAt: daysAgo(2).toISOString() },
  },
  {
    id: SIG_SHENSHI_FIN,
    companyId: CO_SHENSHI,
    type: "fin",
    impact: "medium",
    occurredAt: "2026-08-10",
    discoveredAt: daysAgo(3),
    title: "完成 A 轮融资，源码资本领投",
    detail: "资金用于训练平台研发与商业化团队搭建，尚未披露具体金额。",
    impliedRoles: ["商业化负责人"],
    dedupeKey: "shenshi:fin:2026-08-10:a-round",
    provenance: { source: "投资界", confidence: "medium", fetchedAt: daysAgo(3).toISOString() },
  },
] as const;

export const WORKBENCH_OPPORTUNITIES = [
  {
    id: "c0000000-0000-4000-8000-000000000001",
    companyId: CO_LANTU,
    signalId: SIG_LANTU_FIN,
    signalType: "fin",
    title: "澜图智能 B 轮后基础设施线扩编",
    summary: "融资到账即新增 23 个 JD，基础设施方向 CTO 直接决策，人才池覆盖率高，交付确定性强。",
    discoveredAt: daysAgo(1),
    source: "36氪 / 官方公众号",
    signalStrength: 95,
    freshness: 96,
    fit: 90,
    fitPending: false,
    relatedRoles: ["推理引擎架构师"],
    estimatedFee: { min: 1800000, max: 2400000, currency: "CNY" },
    stage: "radar",
    ownerId: null,
  },
  {
    id: "c0000000-0000-4000-8000-000000000002",
    companyId: CO_LANTU,
    signalId: SIG_LANTU_EXEC,
    signalType: "exec",
    title: "澜图智能 海外 GTM 负责人",
    summary: "新加坡子公司启动海外商业化，GTM 负责人岗位开放，决策链较长。",
    discoveredAt: daysAgo(20),
    source: "脉脉 / LinkedIn",
    signalStrength: 72,
    freshness: 55,
    fit: 68,
    fitPending: false,
    relatedRoles: ["海外 GTM 负责人"],
    estimatedFee: { min: 900000, max: 1200000, currency: "CNY" },
    stage: "radar",
    ownerId: null,
  },
  {
    id: "c0000000-0000-4000-8000-000000000003",
    companyId: CO_HENGSHU,
    signalId: SIG_HENGSHU_HIRE,
    signalType: "hire",
    title: "衡术医疗 注册事务经理（III 类）",
    summary: "取证提速倒逼注册团队补人，外资器械背景人选是敲门砖。",
    discoveredAt: daysAgo(2),
    source: "官网 / 猎聘 / BOSS",
    signalStrength: 88,
    freshness: 92,
    fit: 74,
    fitPending: false,
    relatedRoles: ["注册事务经理"],
    estimatedFee: { min: 700000, max: 1000000, currency: "CNY" },
    stage: "radar",
    ownerId: null,
  },
  {
    id: "c0000000-0000-4000-8000-000000000004",
    companyId: CO_SHENSHI,
    signalId: SIG_SHENSHI_FIN,
    signalType: "fin",
    title: "深势智算 商业化团队搭建",
    summary: "A 轮后启动商业化，团队从 0 到 1；业务匹配度待接入我方人才池数据后确认。",
    discoveredAt: daysAgo(3),
    source: "投资界",
    signalStrength: 70,
    freshness: 90,
    fit: 0,
    fitPending: true,
    relatedRoles: ["商业化负责人"],
    estimatedFee: null,
    stage: "radar",
    ownerId: null,
  },
] as const;
