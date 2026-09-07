/**
 * 工作台（商机 360）数据层 —— 与设计稿逐字段一致。
 *
 * 目前是本地常量；接后端时把 OPPS / COMPANIES / JOBS 换成 TanStack Query 的
 * 返回，页面与 VM 层不需要改动。
 */

export type SigKey = "fin" | "hire" | "exec" | "biz" | "bid" | "risk" | "brand";
export type Fresh = "today" | "week" | "month";
export type RoleKey = "bd" | "lead" | "deliver" | "exec";
export type Density = "compact" | "comfy" | "full";

/**
 * 采不到、待人工补齐的字段哨兵 —— 语义上区别于 "—"（已知为空）。
 * 文本字段填 TBD；图表 / 列表字段留空数组，由 VM + 卡片渲染成「需人工补齐」占位。
 */
export const TBD = "需人工补齐";

export const SIG: Record<SigKey, { n: string; c: string }> = {
  fin: { n: "融资", c: "#2563eb" },
  hire: { n: "招聘激增", c: "#16a34a" },
  exec: { n: "高管变动", c: "#4f6bff" },
  biz: { n: "新业务/新址", c: "#52525b" },
  bid: { n: "招投标/资质", c: "#ca8a04" },
  risk: { n: "裁员/舆情", c: "#dc2626" },
  brand: { n: "雇主品牌", c: "#71717a" },
};

export interface CultureDim {
  dim: string;
  tag: string;
  /** Localized confidence display, e.g. "高" — shown as the tag label. */
  conf: string;
  /** Raw confidence key — drives the tag color (real/backend path only; mock omits → neutral). */
  confLevel?: "high" | "medium" | "low";
  evidence: string;
}

export interface CompanyPerson {
  initial: string;
  name: string;
  role: string;
  tag: string;
}

export interface TimelineEvent {
  date: string;
  type: SigKey;
  impact: string;
  source: string;
  title: string;
  body: string;
  jobs: string[];
  /** 溯源原文 URL(真实信号的 provenance.sourceUrl);mock 无。有则时间轴显示「原文」外链。 */
  url?: string;
}

/** 展示型公司引用 —— id 可选：母公司未必是我们跟进的商机 */
export interface CompanyRef {
  name: string;
  /** 母公司也在 COMPANIES 里时填写 → 头部父子链可点击跳转；否则仅展示 */
  id?: string;
  /** 一行补充，如「创业板 300124 · 深圳」 */
  meta?: string;
}

export interface Company {
  name: string;
  initial: string;
  industry: string;
  stage: string;
  city: string;
  size: string;
  founded: string;
  investors: string;
  /** 系统按信号算出的商机分；真实企业接入信号前为 null（渲染「待评分」） */
  score: number | null;
  desc: string;
  profile: [string, string][];
  culture: CultureDim[];
  people: CompanyPerson[];
  history: { date: string; text: string; tag: string }[];
  timeline: TimelineEvent[];
  /** 母公司 / 集团 —— 顶层法人为空。融资 / 口碑 / 股权等属母公司口径 */
  parent?: CompanyRef;
  relationToParent?: "子公司" | "分公司" | "中国总部" | "生产基地" | "关联公司";
  /** 本条 360 描述的口径，驱动头部标识与口径说明 */
  scope?: "集团" | "主体";
}

export const COMPANIES: Record<string, Company> = {
  c1: {
    name: "澜图智能",
    initial: "澜",
    industry: "AI Agent",
    stage: "B轮",
    city: "上海 · 徐汇",
    size: "480 人",
    founded: "成立于 2021",
    investors: "红杉中国 / 高瓴",
    score: 94,
    desc: "面向企业的 Agent 推理基础设施与运行时，主打长任务稳定执行与私有化部署，客户集中在金融与制造。",
    profile: [
      ["主营业务", "Agent 推理引擎 / 运行时"],
      ["最新融资", "8000 万美元 B 轮 · 2 小时前"],
      ["核心客群", "金融、制造、能源"],
      ["技术栈", "Rust / CUDA / Kubernetes"],
      ["近 90 天 JD", "61 个（+38%）"],
      ["我方覆盖", "3 名顾问触达过"],
    ],
    culture: [
      {
        dim: "价值观",
        tag: "工程师主导、公开争论",
        conf: "高",
        evidence: "公众号《我们如何做 Agent 的工程文化》提到 RFC 全员可评论，技术决策不由管理层拍板。",
      },
      {
        dim: "工作节奏",
        tag: "高强度，双周发布",
        conf: "中",
        evidence: "JD 中反复出现「双周迭代」「on-call 轮值」；员工评价提到旺季加班明显。",
      },
      {
        dim: "晋升机制",
        tag: "双通道，半年一评",
        conf: "中",
        evidence: "招聘页写明技术/管理双序列，L4 以上需跨部门评审。",
      },
      {
        dim: "用人偏好",
        tag: "偏大厂基础架构背景",
        conf: "高",
        evidence: "近 60 个 JD 中 72% 要求分布式系统或编译器经验，且多要求 5 年以上。",
      },
    ],
    people: [
      { initial: "沈", name: "沈某某", role: "联合创始人 / CTO", tag: "决策人" },
      { initial: "廖", name: "廖某某", role: "基础设施负责人", tag: "用人经理" },
      { initial: "周", name: "周某某", role: "HRD", tag: "关键接口" },
    ],
    history: [
      { date: "2026-03", text: "交付「编译器专家」1 人，已过保", tag: "成功" },
      { date: "2025-11", text: "框架协议签署，费率 22%", tag: "合同" },
      { date: "2025-09", text: "首次 BD 接触，由 CTO 引荐", tag: "接触" },
    ],
    timeline: [
      {
        date: "08-05",
        type: "fin",
        impact: "强",
        source: "36氪 / 官方公众号",
        title: "完成 8000 万美元 B 轮融资，红杉中国领投",
        body: "资金用于推理基础设施与海外商业化。CEO 公开表示未来 12 个月团队规模翻倍。",
        jobs: ["推理引擎架构师", "海外 GTM 负责人"],
      },
      {
        date: "08-02",
        type: "brand",
        impact: "中",
        source: "官方公众号",
        title: "发布《我们如何做 Agent 的工程文化》",
        body: "文章披露 RFC 制度、双周发布节奏与技术双通道，可直接作为候选人吸引点。",
        jobs: [],
      },
      {
        date: "07-28",
        type: "hire",
        impact: "强",
        source: "官网 / BOSS 直聘",
        title: "近 30 天新增 23 个 JD，基础设施方向占 6 成",
        body: "推理引擎、调度、可观测三个方向同时开放，且薪资带宽较上季上浮约 15%。",
        jobs: ["推理引擎架构师"],
      },
      {
        date: "07-11",
        type: "biz",
        impact: "中",
        source: "官网",
        title: "新设新加坡子公司，启动海外商业化",
        body: "注册信息显示新加坡实体已成立，官网出现英文版定价页。",
        jobs: ["海外 GTM 负责人"],
      },
      {
        date: "06-20",
        type: "exec",
        impact: "中",
        source: "脉脉 / LinkedIn",
        title: "原云厂商 AI 平台总监加入，任基础设施负责人",
        body: "新负责人到岗后通常有 1-2 个月的团队扩编窗口。",
        jobs: [],
      },
    ],
  },
  c2: {
    name: "衡术医疗",
    initial: "衡",
    industry: "医疗器械",
    stage: "C轮",
    city: "苏州 · 工业园区",
    size: "1200 人",
    founded: "成立于 2016",
    investors: "启明创投 / 国投招商",
    score: 91,
    desc: "腔镜手术机器人整机与耗材研发商，第二代产品处于注册取证阶段，商业化团队正在从 0 到 1 搭建。",
    profile: [
      ["主营业务", "腔镜手术机器人 / 高值耗材"],
      ["最新进展", "二代机型进入注册取证"],
      ["核心客群", "三甲医院、区域医联体"],
      ["产能", "苏州二期基地在建"],
      ["近 90 天 JD", "78 个（+62%）"],
      ["我方覆盖", "1 名顾问触达过"],
    ],
    culture: [
      {
        dim: "价值观",
        tag: "临床导向、流程严谨",
        conf: "高",
        evidence: "官网人才页强调「一切以临床结果为准」，JD 普遍要求法规合规意识。",
      },
      {
        dim: "工作节奏",
        tag: "稳定但取证期高压",
        conf: "中",
        evidence: "员工评价提到注册周期内注册与临床团队常态化加班，其余部门较规律。",
      },
      {
        dim: "晋升机制",
        tag: "资历+项目里程碑",
        conf: "低",
        evidence: "公开信息有限，仅从两则 JD 中看到「随项目里程碑晋级」表述。",
      },
      {
        dim: "用人偏好",
        tag: "偏外资器械背景",
        conf: "高",
        evidence: "高级岗 JD 中 8 成点名要求外资器械或 III 类证经验。",
      },
    ],
    people: [
      { initial: "陈", name: "陈某某", role: "COO", tag: "决策人" },
      { initial: "吴", name: "吴某某", role: "注册事务总监", tag: "用人经理" },
      { initial: "何", name: "何某某", role: "招聘负责人", tag: "关键接口" },
    ],
    history: [
      { date: "2026-01", text: "提交 2 位临床研究候选人，未成单", tag: "跟进" },
      { date: "2025-08", text: "首次接触，未签框架", tag: "接触" },
    ],
    timeline: [
      {
        date: "08-04",
        type: "hire",
        impact: "强",
        source: "官网 / 猎聘 / BOSS",
        title: "近 30 天新增 47 个 JD，注册与临床方向占 6 成",
        body: "注册事务、临床研究、售后工程师三类占 62%，指向二代机取证前扩编。",
        jobs: ["注册事务经理(III类)", "临床研究总监"],
      },
      {
        date: "07-26",
        type: "bid",
        impact: "中",
        source: "省药监公示",
        title: "二代腔镜机器人进入创新医疗器械特别审查程序",
        body: "进入绿色通道意味着取证提速，商业化团队搭建会前置。",
        jobs: [],
      },
      {
        date: "07-15",
        type: "biz",
        impact: "中",
        source: "园区通告",
        title: "苏州二期生产基地封顶，2027 年投产",
        body: "新增产能对应生产、质量、供应链岗位的批量需求。",
        jobs: [],
      },
      {
        date: "06-30",
        type: "exec",
        impact: "中",
        source: "公司公告",
        title: "新任 COO 到岗，来自外资器械头部厂商",
        body: "新 COO 履历偏商业化，预计推动销售与市场团队重构。",
        jobs: ["临床研究总监"],
      },
    ],
  },
  c3: {
    name: "元启智能",
    initial: "元",
    industry: "AI Agent",
    stage: "A+轮",
    city: "北京 · 海淀",
    size: "160 人",
    founded: "成立于 2023",
    investors: "经纬创投",
    score: 87,
    desc: "面向大中型企业的 Agent 应用平台，主打客服与营销场景的落地交付。",
    profile: [
      ["主营业务", "企业级 Agent 应用平台"],
      ["最新进展", "新任 CRO 到岗"],
      ["核心客群", "零售、互联网、地产"],
      ["交付模式", "平台 + 行业解决方案"],
      ["近 90 天 JD", "34 个（+21%）"],
      ["我方覆盖", "未触达"],
    ],
    culture: [
      {
        dim: "价值观",
        tag: "客户第一、结果导向",
        conf: "中",
        evidence: "公众号内容以客户案例为主，几乎不发技术文章。",
      },
      { dim: "工作节奏", tag: "销售驱动，节奏快", conf: "中", evidence: "JD 中强调「适应客户现场」「出差 30%」。" },
      { dim: "晋升机制", tag: "业绩挂钩，季度考核", conf: "中", evidence: "销售岗 JD 明确季度考核与提成阶梯。" },
      {
        dim: "用人偏好",
        tag: "偏 SaaS 大客户销售背景",
        conf: "高",
        evidence: "近期销售岗全部要求 ToB 大客户经验，偏好字节、阿里云背景。",
      },
    ],
    people: [
      { initial: "郑", name: "郑某某", role: "CRO（新任）", tag: "决策人" },
      { initial: "孙", name: "孙某某", role: "解决方案总监", tag: "用人经理" },
      { initial: "马", name: "马某某", role: "HRBP", tag: "关键接口" },
    ],
    history: [{ date: "—", text: "暂无合作记录", tag: "新客" }],
    timeline: [
      {
        date: "08-03",
        type: "exec",
        impact: "强",
        source: "脉脉 / 官方公众号",
        title: "原头部互联网商业化负责人加入，任 CRO",
        body: "新 CRO 上任通常在 60 天内组建自己的销售班底，是典型的建单窗口。",
        jobs: ["大客户销售总监", "解决方案架构师"],
      },
      {
        date: "07-20",
        type: "hire",
        impact: "中",
        source: "BOSS 直聘",
        title: "新增 9 个销售与解决方案岗",
        body: "覆盖华东、华南两个新区域。",
        jobs: ["大客户销售总监"],
      },
      {
        date: "06-18",
        type: "fin",
        impact: "中",
        source: "投资界",
        title: "完成 A+ 轮融资，经纬创投领投",
        body: "金额未披露，用于行业解决方案团队扩张。",
        jobs: [],
      },
    ],
  },
  c4: {
    name: "汇诺生物",
    initial: "汇",
    industry: "创新药",
    stage: "Pre-IPO",
    city: "杭州 · 钱塘",
    size: "890 人",
    founded: "成立于 2015",
    investors: "礼来亚洲 / 国寿基金",
    score: 82,
    desc: "ADC 创新药研发企业，两款管线进入 III 期，正在筹备港股上市。",
    profile: [
      ["主营业务", "ADC 创新药"],
      ["最新进展", "获批 GMP 生产资质"],
      ["管线", "2 款 III 期 / 5 款临床前"],
      ["产能", "苏州二期基地投产"],
      ["近 90 天 JD", "41 个（+18%）"],
      ["我方覆盖", "2 名顾问触达过"],
    ],
    culture: [
      {
        dim: "价值观",
        tag: "科学严谨、长期主义",
        conf: "中",
        evidence: "官网以论文与管线进展为主，几乎不做雇主品牌营销。",
      },
      { dim: "工作节奏", tag: "规律，项目节点前紧张", conf: "中", evidence: "员工评价整体正面，提到临床节点前加班。" },
      { dim: "晋升机制", tag: "职级清晰，年度评审", conf: "中", evidence: "JD 中出现明确职级序列（M/P 双序列）。" },
      { dim: "用人偏好", tag: "偏 MNC 药企背景", conf: "高", evidence: "QA / 工艺岗普遍要求跨国药企 GMP 体系经验。" },
    ],
    people: [
      { initial: "林", name: "林某某", role: "CEO", tag: "决策人" },
      { initial: "贺", name: "贺某某", role: "生产总监", tag: "用人经理" },
      { initial: "曹", name: "曹某某", role: "人力资源总监", tag: "关键接口" },
    ],
    history: [{ date: "2025-12", text: "交付「工艺开发科学家」1 人", tag: "成功" }],
    timeline: [
      {
        date: "08-01",
        type: "bid",
        impact: "中",
        source: "省药监",
        title: "获批 GMP 生产资质，二期基地投产",
        body: "资质落地后生产、质量体系岗位将批量释放。",
        jobs: ["生产质量负责人(QA)", "工艺开发科学家"],
      },
      {
        date: "07-08",
        type: "biz",
        impact: "中",
        source: "公司公告",
        title: "启动港股上市辅导",
        body: "上市前通常补齐财务、IR、合规岗位。",
        jobs: [],
      },
    ],
  },
  c5: {
    name: "康脉数科",
    initial: "康",
    industry: "医疗 AI",
    stage: "A轮",
    city: "深圳 · 南山",
    size: "210 人",
    founded: "成立于 2020",
    investors: "松禾资本",
    score: 78,
    desc: "医疗多模态大模型与 AI 影像产品服务商，主要面向三甲医院影像科。",
    profile: [
      ["主营业务", "医疗大模型 / AI 影像"],
      ["最新进展", "新设智慧影像事业部"],
      ["核心客群", "三甲医院影像科"],
      ["合规", "二类证已获，三类证申报中"],
      ["近 90 天 JD", "27 个（+45%）"],
      ["我方覆盖", "未触达"],
    ],
    culture: [
      { dim: "价值观", tag: "技术与临床双轮", conf: "中", evidence: "官网同时展示论文与临床合作医院列表。" },
      { dim: "工作节奏", tag: "较规律", conf: "低", evidence: "公开评价样本少，暂以行业均值估计。" },
      { dim: "晋升机制", tag: "扁平，无明确序列", conf: "低", evidence: "JD 中未提及职级体系。" },
      { dim: "用人偏好", tag: "偏医工交叉背景", conf: "中", evidence: "算法岗要求医学影像数据经验，非纯 CV 背景。" },
    ],
    people: [
      { initial: "钱", name: "钱某某", role: "CEO", tag: "决策人" },
      { initial: "许", name: "许某某", role: "算法负责人", tag: "用人经理" },
    ],
    history: [{ date: "—", text: "暂无合作记录", tag: "新客" }],
    timeline: [
      {
        date: "07-30",
        type: "biz",
        impact: "中",
        source: "官方公众号",
        title: "发布医疗多模态大模型，新设「智慧影像」事业部",
        body: "新事业部从 0 组建，算法与产品岗位同时开放。",
        jobs: ["医疗算法负责人", "影像产品经理"],
      },
      {
        date: "07-02",
        type: "hire",
        impact: "弱",
        source: "BOSS 直聘",
        title: "新增 6 个算法与标注岗",
        body: "以中初级为主，单价较低。",
        jobs: [],
      },
    ],
  },
  c6: {
    name: "明济医疗",
    initial: "明",
    industry: "医疗器械",
    stage: "已上市",
    city: "常州 · 武进",
    size: "3400 人",
    founded: "成立于 2004",
    investors: "—",
    score: 71,
    desc: "骨科高值耗材上市公司，集采后进入利润承压期，正在做组织架构与业务线调整。",
    profile: [
      ["主营业务", "骨科高值耗材"],
      ["最新进展", "CFO 离任，组织调整"],
      ["核心客群", "医院渠道 / 经销商"],
      ["风险", "集采后毛利承压"],
      ["近 90 天 JD", "19 个（-12%）"],
      ["我方覆盖", "1 名顾问触达过"],
    ],
    culture: [
      { dim: "价值观", tag: "稳健、渠道为王", conf: "中", evidence: "年报与官网语言偏传统制造业，强调渠道网络。" },
      { dim: "工作节奏", tag: "规律，制造业作息", conf: "高", evidence: "员工评价一致提到作息稳定。" },
      { dim: "晋升机制", tag: "论资排辈明显", conf: "中", evidence: "多条评价提到晋升慢、看年限。" },
      { dim: "用人偏好", tag: "偏本地、稳定性优先", conf: "中", evidence: "JD 普遍要求常州或周边居住。" },
    ],
    people: [
      { initial: "高", name: "高某某", role: "董事长", tag: "决策人" },
      { initial: "任", name: "任某某", role: "人力副总", tag: "关键接口" },
    ],
    history: [{ date: "2024-06", text: "交付 1 人，已流失", tag: "风险" }],
    timeline: [
      {
        date: "07-25",
        type: "exec",
        impact: "中",
        source: "上市公司公告",
        title: "CFO 离任，启动新一轮组织架构调整",
        body: "财务与投并购岗位有明确缺口，但决策周期长。",
        jobs: ["财务总监", "投资并购经理"],
      },
    ],
  },
  c7: {
    name: "深栖科技",
    initial: "深",
    industry: "AI Agent",
    stage: "天使+",
    city: "北京 · 朝阳",
    size: "90 人",
    founded: "成立于 2024",
    investors: "个人投资人",
    score: 64,
    desc: "Agent 评测与训练数据服务商，收入以项目制为主。",
    profile: [
      ["主营业务", "Agent 评测 / 训练数据"],
      ["最新进展", "扩招数据评测团队"],
      ["核心客群", "模型厂商"],
      ["风险", "单一大客户依赖"],
      ["近 90 天 JD", "14 个"],
      ["我方覆盖", "未触达"],
    ],
    culture: [
      { dim: "价值观", tag: "务实、交付优先", conf: "低", evidence: "公开信息很少，主要来自 JD 语言风格。" },
      { dim: "工作节奏", tag: "项目制波动大", conf: "低", evidence: "JD 提到「适应项目冲刺」。" },
      { dim: "晋升机制", tag: "未成体系", conf: "低", evidence: "无公开信息。" },
      { dim: "用人偏好", tag: "性价比优先", conf: "中", evidence: "薪资带宽低于同城同岗约 15%。" },
    ],
    people: [{ initial: "邵", name: "邵某某", role: "创始人", tag: "决策人" }],
    history: [{ date: "—", text: "暂无合作记录", tag: "新客" }],
    timeline: [
      {
        date: "07-18",
        type: "hire",
        impact: "弱",
        source: "BOSS 直聘",
        title: "新增 12 个数据标注与评测岗",
        body: "以基础岗为主，费率空间有限。",
        jobs: ["数据评测负责人"],
      },
    ],
  },
  c8: {
    name: "拓意云图",
    initial: "拓",
    industry: "AI Agent",
    stage: "B+轮",
    city: "广州 · 天河",
    size: "300 人",
    founded: "成立于 2020",
    investors: "未披露",
    score: 58,
    desc: "多模态 Agent 平台，近期收缩业务线。",
    profile: [
      ["主营业务", "多模态 Agent 平台"],
      ["最新进展", "传闻优化 15% 员工"],
      ["核心客群", "泛互联网"],
      ["风险", "现金流紧张"],
      ["近 90 天 JD", "6 个（-64%）"],
      ["我方覆盖", "2 名顾问触达过"],
    ],
    culture: [
      { dim: "价值观", tag: "扩张期文化，正在收缩", conf: "中", evidence: "公众号更新停滞，员工评价近 3 个月转负。" },
      { dim: "工作节奏", tag: "不稳定", conf: "中", evidence: "多条评价提到项目频繁调整。" },
      { dim: "晋升机制", tag: "冻结", conf: "中", evidence: "内部帖子提到调薪暂停。" },
      { dim: "用人偏好", tag: "暂停外部招聘", conf: "高", evidence: "官网招聘页岗位数从 34 降至 6。" },
    ],
    people: [{ initial: "梁", name: "梁某某", role: "CEO", tag: "决策人" }],
    history: [{ date: "2025-05", text: "交付 2 人，其中 1 人受裁员影响", tag: "风险" }],
    timeline: [
      {
        date: "07-22",
        type: "risk",
        impact: "反向",
        source: "脉脉 / 内部爆料",
        title: "传闻优化 15% 员工，多模态团队收缩",
        body: "反向信号：暂缓 BD，但可作为人才供给来源，已标记 14 位可接触候选人。",
        jobs: [],
      },
    ],
  },

  // ── 真实企业样本（信号管线接入前，深度数据以「需人工补齐」占位）──
  hcg: {
    name: "汇川技术",
    initial: "汇",
    industry: "工业自动化",
    stage: "已上市 · 创业板 300124",
    city: "深圳",
    size: "2 万余人",
    founded: "成立于 2003",
    investors: "—",
    score: null,
    desc: "工业自动化与新能源领域的平台型企业，工业自动化与数字化、新能源汽车动力两大主业并进，另有智慧电梯与轨交；2025 全年营收 451 亿，并加码人形机器人。",
    scope: "集团",
    profile: [
      ["主营业务", "工业自动化与数字化 / 新能源汽车动力 / 智慧电梯 / 轨交"],
      ["上市 · 员工", "创业板 300124（2010）· 员工 2 万余"],
      ["2025 营收", "451 亿元（+21.8%）· 归母净利 50.5 亿"],
      ["2026 Q1", "营收 101 亿（+13%）· 净利同比 -23.4%"],
      ["近 90 天 JD", "约 4000 个（职友集）"],
      ["我方覆盖", "未触达"],
    ],
    culture: [
      {
        dim: "价值观",
        tag: "华为系 · 专行业、强平台",
        conf: "中",
        evidence: "董事长朱兴明公开主张「顺时代、专行业、强平台」；创始团队多出自华为电气与艾默生。",
      },
      { dim: "工作节奏", tag: TBD, conf: "低", evidence: "公开员工评价样本不足，需人工补齐。" },
      { dim: "晋升机制", tag: TBD, conf: "低", evidence: "需人工补齐。" },
      { dim: "用人偏好", tag: TBD, conf: "低", evidence: "需人工补齐。" },
    ],
    people: [{ initial: "朱", name: "朱兴明", role: "董事长 / 总裁 · 创始人", tag: "决策人" }],
    history: [{ date: "—", text: "暂无合作记录", tag: "新客" }],
    timeline: [
      {
        date: "2026-05",
        type: "biz",
        impact: "强",
        source: "公司公告",
        title: "再投 16 亿建西安西部总部及研发中心，达产年产值约 100 亿",
        body: "新增研发与产能布局，西安成为继深圳、苏州之后的新增用人重镇。",
        jobs: [],
      },
      {
        date: "2026-03",
        type: "hire",
        impact: "强",
        source: "官网 / 校招简章",
        title: "2026 校招重点招机器人 / 电机 / AI 算法，招聘城市含苏州",
        body: "算法（运动控制 / 电机控制 / 机器人 / 视觉 / AI）、嵌入式、功率硬件等方向集中开放；人才观「责任、专业、进取」。",
        jobs: [],
      },
      {
        date: "2026-04",
        type: "biz",
        impact: "中",
        source: "2025 年报 / 2026 一季报",
        title: "2025 营收 451 亿（+21.8%），但 2026Q1 增收不增利、净利同比 -23.4%",
        body: "2025 新能源汽车动力 203 亿（+26%）超工业自动化 222 亿（+19%）；2026Q1 利润承压、应收账款体量较大。",
        jobs: [],
      },
      {
        date: "2026-01",
        type: "biz",
        impact: "中",
        source: "投资者互动平台",
        title: "人形机器人已储备六大核心零部件，1–4 月零组件出货推进",
        body: "自研伺服电机与驱动器为关节控制提供支撑，机器人零组件进入出货阶段。",
        jobs: [],
      },
    ],
  },
  hc: {
    name: "苏州汇川技术",
    initial: "汇",
    industry: "工业自动化",
    stage: "子公司",
    city: "苏州 · 吴中区",
    size: TBD,
    founded: "成立于 2008",
    investors: "—",
    score: null,
    desc: "汇川技术华东生产及研发基地，2008 年成立于苏州吴中区，承接工业自动化产品的研发与制造；二期总面积约 13 万平米。",
    scope: "主体",
    parent: { name: "汇川技术", id: "hcg", meta: "创业板 300124 · 深圳" },
    relationToParent: "子公司",
    profile: [
      ["主营业务", "工业自动化产品研发 / 制造（华东基地）"],
      ["与集团关系", "汇川技术（300124）华东子公司"],
      ["基地", "苏州吴中区 · 二期约 13 万平米"],
      ["法定代表人", "朱兴明"],
      ["近 90 天 JD", "25 个（猎聘）"],
      ["我方覆盖", "未触达"],
    ],
    culture: [
      {
        dim: "价值观",
        tag: "承接集团「专行业、强平台」",
        conf: "低",
        evidence: "沿用集团文化，苏州主体独立材料需人工补齐。",
      },
      { dim: "工作节奏", tag: TBD, conf: "低", evidence: "需人工补齐。" },
      { dim: "晋升机制", tag: TBD, conf: "低", evidence: "需人工补齐。" },
      { dim: "用人偏好", tag: TBD, conf: "低", evidence: "需人工补齐。" },
    ],
    people: [{ initial: "—", name: TBD, role: "苏州主体决策人（待识别）", tag: "决策人" }],
    history: [{ date: "—", text: "暂无合作记录", tag: "新客" }],
    timeline: [
      {
        date: "2026-03",
        type: "hire",
        impact: "中",
        source: "官网 / 校招简章",
        title: "苏州为汇川 2026 校招城市之一，机器人 / 电机 / 嵌入式岗位开放",
        body: "华东基地承接集团机器人与电驱方向的研发 / 制造扩编，苏州为主要用人城市之一。",
        jobs: [],
      },
      {
        date: "2024-12",
        type: "biz",
        impact: "中",
        source: "苏州市政府",
        title: "苏州市委书记会见汇川技术董事长朱兴明",
        body: "地方政企互动，通常伴随本地投资 / 用地 / 扩产的后续动作。",
        jobs: [],
      },
    ],
  },
  phs: {
    name: "飞利浦（苏州）",
    initial: "飞",
    industry: "健康科技",
    stage: "外资 · 中国研发制造基地",
    city: "苏州 · 工业园区",
    size: TBD,
    founded: "苏州基地成立于 1996",
    investors: "—",
    score: null,
    desc: "皇家飞利浦在苏州工业园区的健康科技基地，承接个人健康与医疗系统产品的本地化研发与制造；集团聚焦健康科技主业，推进「在中国、为中国」的本地产能布局。",
    scope: "主体",
    parent: { name: "皇家飞利浦（Royal Philips）", meta: "Euronext / NYSE: PHG · 阿姆斯特丹" },
    relationToParent: "生产基地",
    profile: [
      ["主营业务", "健康科技产品本地化研发 / 制造（个人健康 / 医疗系统）"],
      ["与集团关系", "皇家飞利浦苏州基地（外资）"],
      ["基地", "苏州工业园区"],
      ["法定代表人", TBD],
      ["近 90 天 JD", "18 个（猎聘 / 官网）"],
      ["我方覆盖", "未触达"],
    ],
    culture: [
      {
        dim: "价值观",
        tag: "外资健康科技 · 合规与流程驱动",
        conf: "低",
        evidence: "沿用集团全球质量、合规与 EHS 体系；苏州主体独立文化材料需人工补齐。",
      },
      { dim: "工作节奏", tag: TBD, conf: "低", evidence: "需人工补齐。" },
      { dim: "晋升机制", tag: TBD, conf: "低", evidence: "需人工补齐。" },
      { dim: "用人偏好", tag: TBD, conf: "低", evidence: "需人工补齐。" },
    ],
    people: [{ initial: "—", name: TBD, role: "苏州主体决策人（待识别）", tag: "决策人" }],
    history: [{ date: "—", text: "暂无合作记录", tag: "新客" }],
    timeline: [
      {
        date: "2026-01",
        type: "biz",
        impact: "中",
        source: "飞利浦大中华区 / 公开报道",
        title: "飞利浦深化「在中国、为中国」，苏州基地承接个人健康与医疗系统本地化产能",
        body: "集团加码中国本地研发与制造，苏州工业园区基地为承接主体之一，带动制造与供应链方向用人。",
        jobs: [],
      },
      {
        date: "2025-11",
        type: "hire",
        impact: "中",
        source: "猎聘 / 官网",
        title: "苏州基地开放医疗系统制造、供应链与质量法规方向岗位",
        body: "本地化产能爬坡带来制造工程、供应链计划与质量 / 法规方向的扩编。",
        jobs: [],
      },
      {
        date: "2023-01",
        type: "risk",
        impact: "中",
        source: "集团公告 / 公开报道",
        title: "飞利浦全球重组累计裁员约 1 万人，聚焦健康科技主业",
        body: "受睡眠与呼吸护理业务召回影响，集团 2022–2023 启动全球成本与组织重整；对苏州基地的具体影响需人工核实。",
        jobs: [],
      },
    ],
  },
};

export interface Opp {
  id: string;
  co: string;
  sig: SigKey;
  time: string;
  fresh: Fresh;
  title: string;
  summary: string;
  source: string;
  /** 信号强度 40% */
  s: number;
  /** 时效 25% */
  f: number;
  /** 业务匹配 35% */
  fit: number;
  /** true = 匹配度尚无数据（自家人才池未接），算分时按已有权重归一化 */
  fitPending?: boolean;
  jobs: string[];
  fee: string;
  owner: string;
}

export const OPPS: Opp[] = [
  {
    id: "o1",
    co: "c1",
    sig: "fin",
    time: "2 小时前",
    fresh: "today",
    title: "完成 8000 万美元 B 轮融资，红杉中国领投",
    summary:
      "资金主要用于 Agent 推理基础设施与海外商业化。CEO 公开表示未来 12 个月团队规模翻倍，重点补齐推理引擎与出海 GTM 两条线。",
    source: "36氪 · 官方公众号",
    s: 96,
    f: 98,
    fit: 88,
    jobs: ["j1", "j6", "j7"],
    fee: "预估年费 ¥180-240 万",
    owner: "—",
  },
  {
    id: "o2",
    co: "c2",
    sig: "hire",
    time: "6 小时前",
    fresh: "today",
    title: "近 30 天新增 47 个 JD，注册与临床方向占 6 成",
    summary:
      "官网与主流平台同步放出 47 个岗位，注册事务、临床研究、售后工程师三类占 62%，指向二代腔镜机器人取证前扩编。",
    source: "官网 · 猎聘 · BOSS 直聘",
    s: 94,
    f: 86,
    fit: 92,
    jobs: ["j2", "j4"],
    fee: "预估年费 ¥120-160 万",
    owner: "—",
  },
  {
    id: "o3",
    co: "c3",
    sig: "exec",
    time: "1 天前",
    fresh: "week",
    title: "原头部互联网商业化负责人加入，任 CRO",
    summary: "新 CRO 上任后通常在 60 天内组建自己的销售班底。当前销售与解决方案岗位已开放 9 个，是典型的建单窗口。",
    source: "脉脉 · 官方公众号",
    s: 88,
    f: 92,
    fit: 80,
    jobs: ["j3", "j8"],
    fee: "预估年费 ¥80-110 万",
    owner: "—",
  },
  {
    id: "o4",
    co: "c4",
    sig: "bid",
    time: "3 天前",
    fresh: "week",
    title: "获批 GMP 生产资质，杭州二期基地投产",
    summary: "资质落地后生产与质量体系岗位将批量释放，同时港股上市辅导已启动，财务与合规岗位有补齐需求。",
    source: "省药监公示 · 公司公告",
    s: 80,
    f: 74,
    fit: 90,
    jobs: ["j5", "j9"],
    fee: "预估年费 ¥90-120 万",
    owner: "—",
  },
  {
    id: "o5",
    co: "c5",
    sig: "biz",
    time: "5 天前",
    fresh: "week",
    title: "发布医疗多模态大模型，新设「智慧影像」事业部",
    summary: "新事业部从 0 组建，算法负责人与影像产品经理同时开放，决策链短，适合快速试单。",
    source: "官方公众号",
    s: 76,
    f: 80,
    fit: 78,
    jobs: ["j10"],
    fee: "预估年费 ¥50-70 万",
    owner: "—",
  },
  {
    id: "o6",
    co: "c1",
    sig: "brand",
    time: "3 天前",
    fresh: "week",
    title: "公众号发布《我们如何做 Agent 的工程文化》",
    summary:
      "文章披露 RFC 制度、双周发布节奏与技术双通道。可直接作为候选人吸引点，也说明该公司在主动做雇主品牌，招聘预算充足。",
    source: "官方公众号",
    s: 62,
    f: 88,
    fit: 72,
    jobs: ["j11"],
    fee: "预估年费 ¥40-60 万",
    owner: "—",
  },
  {
    id: "o7",
    co: "c6",
    sig: "exec",
    time: "11 天前",
    fresh: "month",
    title: "CFO 离任，启动新一轮组织架构调整",
    summary: "财务与投并购岗位有明确缺口，但为上市公司，决策周期长、费率空间有限，建议作为长线跟进。",
    source: "上市公司公告",
    s: 72,
    f: 66,
    fit: 74,
    jobs: ["j12"],
    fee: "预估年费 ¥40-55 万",
    owner: "—",
  },
  {
    id: "o8",
    co: "c7",
    sig: "hire",
    time: "18 天前",
    fresh: "month",
    title: "BOSS 直聘新增 12 个数据标注与评测岗",
    summary: "以基础岗为主，单价低、费率空间有限。可用作建立关系的切入口，不建议投入主力资源。",
    source: "BOSS 直聘",
    s: 60,
    f: 70,
    fit: 62,
    jobs: ["j13"],
    fee: "预估年费 ¥15-25 万",
    owner: "—",
  },
  {
    id: "o9",
    co: "c8",
    sig: "risk",
    time: "14 天前",
    fresh: "month",
    title: "传闻优化 15% 员工，多模态团队收缩",
    summary: "反向信号：暂缓 BD 投入。但该公司多模态团队为稀缺人才供给，系统已标记 14 位可接触候选人，建议交付侧跟进。",
    source: "脉脉 · 内部爆料",
    s: 70,
    f: 62,
    fit: 40,
    jobs: ["j14"],
    fee: "人才供给机会",
    owner: "—",
  },
];

/** 职位标题索引 —— 完整 JOBS 数据随「职位交付」页一起落地 */
export const JOB_TITLES: Record<string, string> = {
  j1: "推理引擎架构师",
  j2: "注册事务经理(III类)",
  j3: "大客户销售总监",
  j4: "临床研究总监",
  j5: "生产质量负责人(QA)",
  j6: "海外 GTM 负责人",
  j7: "Agent 应用工程师",
  j8: "解决方案架构师",
  j9: "工艺开发科学家",
  j10: "医疗算法负责人",
  j11: "雇主品牌经理",
  j12: "财务总监",
  j13: "数据评测负责人",
  j14: "多模态算法专家",
};

export const ROLES: Record<RoleKey, { screen: string; label: string; strip: [string, string, string][] }> = {
  bd: {
    screen: "radar",
    label: "顾问 / BD",
    strip: [
      ["今日新信号", "24", "+6"],
      ["高分商机（≥80）", "8", "+3"],
      ["我已认领", "5", "—"],
      ["我的待跟进", "3", "逾期 1"],
    ],
  },
  lead: {
    screen: "board",
    label: "Leader",
    strip: [
      ["团队今日信号", "312", "+18%"],
      ["未认领高分商机", "11", "需分配"],
      ["团队认领率", "68%", "+4pt"],
      ["本周建单", "9", "+2"],
    ],
  },
  deliver: {
    screen: "job",
    label: "交付",
    strip: [
      ["待交付职位", "14", "+3"],
      ["高可交付性", "6", "—"],
      ["人才池覆盖", "72%", "+5pt"],
      ["本周提交人选", "21", "+6"],
    ],
  },
  exec: {
    screen: "dash",
    label: "高管",
    strip: [
      ["本月商机总量", "1,284", "+22%"],
      ["商机→建单转化", "23%", "+3pt"],
      ["预估在途年费", "¥2,840 万", "+15%"],
      ["新客占比", "41%", "+7pt"],
    ],
  },
};
