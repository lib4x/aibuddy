import { COMPANIES } from "./data";
import { JOBS } from "./jobs-data";

/**
 * 人才库（设计稿 TALENTS + SKILLSETS + 派生逻辑）。
 *
 * t1 / t4 / t5 / t7 是做过深访的完整档案；其余为浅档案，能力项由
 * SKILLSETS 按职能 + 年限 + 职级推算，并标记 skillsInferred，
 * 界面上用灰色条与「能力推算」区分，避免把推算当成事实。
 */

export const SKILLSETS: Record<string, [string, number][]> = {
  "AI 基础设施": [
    ["分布式系统", 92],
    ["推理/编译优化", 88],
    ["工程管理", 76],
    ["云原生", 84],
    ["商业理解", 58],
  ],
  多模态算法: [
    ["多模态建模", 90],
    ["工程落地", 82],
    ["团队带教", 74],
    ["论文/影响力", 70],
    ["商业理解", 60],
  ],
  医疗注册: [
    ["III 类注册", 94],
    ["法规解读", 90],
    ["跨部门协同", 80],
    ["临床方案", 72],
    ["英文文档", 76],
  ],
  "ToB 销售": [
    ["大客户开拓", 90],
    ["团队管理", 84],
    ["行业资源", 88],
    ["方案能力", 70],
    ["回款管控", 74],
  ],
  医疗算法: [
    ["医学影像", 86],
    ["模型工程", 82],
    ["临床协同", 78],
    ["合规意识", 70],
    ["产品思维", 68],
  ],
};

export interface TalentFit {
  co: string;
  score: number | null;
  unknown?: boolean;
  rows: [string, string, string, string][];
}

export interface Talent {
  id?: string;
  name: string;
  initial: string;
  title: string;
  company: string;
  coId?: string;
  city: string;
  years: number;
  func: string;
  industry: string;
  now: string;
  want: string;
  wantPct: number;
  marketPct: number;
  intent: "高" | "中" | "低";
  intentNote: string;
  status: string;
  updated: string;
  source: string;
  tags: string[];
  matches: [string, number, string][];
  exp?: [string, string, string, string][];
  edu?: [string, string, string][];
  highlights?: string[];
  culture?: [string, string][];
  signals?: [string, string, string][];
  touches?: [string, string, string, string][];
  risks?: string[];
  fit?: TalentFit;
  similar?: string[];
  skills?: [string, number][];
  skillsInferred?: boolean;
  shallow?: boolean;
}

const RAW: Record<string, Talent> = {
  t1: {
    name: "李某某",
    initial: "李",
    title: "推理引擎 Tech Lead",
    company: "某头部大模型公司",
    city: "上海",
    years: 11,
    func: "AI 基础设施",
    industry: "AI Agent",
    now: "约 96 万 / 年（含股票）",
    want: "110-130 万 / 年",
    wantPct: 82,
    marketPct: 72,
    intent: "高",
    intentNote: "两周内更新过简历，主动回复过 2 家猎头",
    status: "在职 · 积极看机会",
    updated: "简历 3 天前更新",
    source: "人才库 · 2024 年入库，累计触达 4 次",
    tags: ["Rust", "CUDA", "调度器", "从 0 到 1"],
    exp: [
      ["2022.06 - 至今", "某头部大模型公司", "推理引擎 Tech Lead", "带 14 人团队，把单位推理成本打下来 41%"],
      ["2019.03 - 2022.05", "某云厂商", "AI 平台高级架构师", "负责训练平台调度层，支撑千卡集群"],
      ["2015.07 - 2019.02", "某芯片公司", "编译器工程师", "LLVM 后端，两次晋升"],
    ],
    edu: [
      ["某 985 高校", "计算机硕士", "2015"],
      ["某 985 高校", "计算机学士", "2012"],
    ],
    highlights: [
      "主导千级并发长任务调度系统从 0 到 1，线上稳定运行 26 个月",
      "推理成本优化项目获公司年度技术奖",
      "有一次完整的私有化交付经验，配合过金融客户合规审计",
    ],
    culture: [
      ["价值观", "希望技术决策由工程师主导，讨厌层层汇报"],
      ["工作节奏", "能接受高强度，但要求节奏可预期"],
      ["晋升机制", "看重技术通道，明确拒绝转纯管理"],
      ["团队", "希望团队规模 10-20 人，不做纯 IC"],
    ],
    signals: [
      ["08-02", "脉脉上关注了 3 家 Agent 基础设施公司", "活跃"],
      ["07-28", "简历更新，补充了成本优化数据", "强"],
      ["07-15", "所在团队负责人变动", "环境"],
    ],
    touches: [
      ["2026-07-20", "徐顾问", "电话 20 分钟，对澜图智能感兴趣", "正向"],
      ["2026-03-11", "徐顾问", "推荐过另一家，因薪资未谈拢", "中止"],
      ["2025-09-02", "何顾问", "首次接触，当时无意向", "无进展"],
    ],
    matches: [
      ["j1", 92, "推理引擎方向完全对口，且有从 0 到 1 经验"],
      ["j7", 74, "产品总监岗位偏产品，技能匹配度一般"],
    ],
    risks: ["竞业协议 6 个月，剩余约 3 个月", "期望涨幅 30%+，需与用人方提前对齐"],
    fit: {
      co: "c1",
      score: 88,
      rows: [
        ["价值观", "工程师主导技术决策", "工程师主导、公开争论", "契合"],
        ["工作节奏", "可接受高强度但要节奏可预期", "高强度，双周发布", "需确认"],
        ["晋升机制", "看重技术通道", "双通道，半年一评", "契合"],
        ["用人偏好", "大厂基础架构背景", "偏大厂基础架构背景", "契合"],
      ],
    },
    similar: ["t2", "t3"],
  },
  t4: {
    name: "陈某某",
    initial: "陈",
    title: "多模态平台负责人",
    company: "拓意云图",
    coId: "c8",
    city: "广州",
    years: 10,
    func: "多模态算法",
    industry: "AI Agent",
    now: "约 78 万 / 年",
    want: "85-100 万 / 年",
    wantPct: 70,
    marketPct: 66,
    intent: "高",
    intentNote: "所在公司传出优化，团队收缩，主动咨询过外部机会",
    status: "在职 · 急迫看机会",
    updated: "简历 1 天前更新",
    source: "信号发现 · 由拓意云图裁员信号自动标记",
    tags: ["多模态", "平台架构", "裁员名单", "可快速到岗"],
    exp: [
      ["2021.04 - 至今", "拓意云图", "多模态平台负责人", "从 0 组建 28 人团队，平台服务 40+ 客户"],
      ["2017.08 - 2021.03", "某互联网大厂", "算法专家", "短视频多模态理解"],
    ],
    edu: [["某 985 高校", "人工智能博士", "2017"]],
    highlights: [
      "从 0 组建多模态平台团队并完成商业化交付",
      "3 篇 CVPR / ICCV 一作",
      "经历过一次完整的业务收缩，抗压能力经过验证",
    ],
    culture: [
      ["价值观", "希望公司业务方向稳定，不再频繁转向"],
      ["工作节奏", "可接受强度，但要求资源到位"],
      ["晋升机制", "更看重实际权责而非头衔"],
      ["团队", "希望带团队，不接受纯个人贡献者"],
    ],
    signals: [
      ["07-22", "所在公司传出优化 15% 员工", "强"],
      ["07-24", "简历更新并开放猎头联系", "强"],
      ["08-01", "脉脉动态提到「在看新机会」", "活跃"],
    ],
    touches: [["2026-07-25", "苏顾问", "微信沟通，明确希望 1-2 个月内定下来", "正向"]],
    matches: [
      ["j1", 79, "平台架构能力可迁移，但推理引擎深度略欠"],
      ["j10", 83, "多模态背景与医疗影像方向可迁移"],
    ],
    risks: ["原公司经营不稳，需核实实际离职时间与补偿", "跨行业到医疗需要适应合规要求"],
    fit: {
      co: "c1",
      score: 76,
      rows: [
        ["价值观", "希望方向稳定", "工程师主导、公开争论", "契合"],
        ["工作节奏", "要求资源到位", "高强度，双周发布", "需确认"],
        ["晋升机制", "看重实际权责", "双通道，半年一评", "契合"],
        ["用人偏好", "平台架构背景", "偏大厂基础架构背景", "需确认"],
      ],
    },
    similar: ["t2", "t9"],
  },
  t5: {
    name: "吴某某",
    initial: "吴",
    title: "注册事务经理",
    company: "某外资器械厂商",
    city: "苏州",
    years: 9,
    func: "医疗注册",
    industry: "医疗器械",
    now: "约 62 万 / 年",
    want: "72-85 万 / 年",
    wantPct: 74,
    marketPct: 70,
    intent: "中",
    intentNote: "对外资体系晋升慢有明确抱怨，但不急",
    status: "在职 · 观望",
    updated: "简历 12 天前更新",
    source: "人才库 · 2023 年入库，累计触达 2 次",
    tags: ["III 类证", "创新通道", "外资体系", "苏州本地"],
    exp: [
      ["2020.02 - 至今", "某外资器械厂商", "注册事务经理", "独立完成 3 个 III 类产品取证"],
      ["2017.05 - 2020.01", "某本土器械厂商", "注册主管", "参与 2 个 II 类产品注册"],
    ],
    edu: [["某医科大学", "生物医学工程硕士", "2017"]],
    highlights: [
      "独立主导 3 个 III 类器械取证，其中 1 个走创新医疗器械特别审查通道",
      "与省药监、检测机构有直接工作关系",
      "英文注册资料撰写与 FDA 沟通经验",
    ],
    culture: [
      ["价值观", "看重专业话语权，不喜欢销售导向的公司"],
      ["工作节奏", "能接受取证期加班，但要求节点清晰"],
      ["晋升机制", "希望有明确的晋升标准，外资体系太慢"],
      ["团队", "希望进入产品线更早期的团队"],
    ],
    signals: [
      ["07-19", "浏览过 3 家苏州本地器械公司的招聘页", "活跃"],
      ["06-30", "简历更新，补充创新通道经验", "中"],
    ],
    touches: [
      ["2026-06-02", "何顾问", "初步沟通，对创新通道项目感兴趣", "正向"],
      ["2025-11-14", "何顾问", "首次接触", "无进展"],
    ],
    matches: [
      ["j2", 91, "III 类注册 + 创新通道经验与岗位要求高度重合"],
      ["j5", 64, "质量体系相关但非注册主线"],
    ],
    risks: ["对本土企业的流程规范度有顾虑，需要用人方提前沟通", "家庭在苏州，不接受外派"],
    fit: {
      co: "c2",
      score: 85,
      rows: [
        ["价值观", "看重专业话语权", "临床导向、流程严谨", "契合"],
        ["工作节奏", "可接受取证期加班", "稳定但取证期高压", "契合"],
        ["晋升机制", "希望标准明确", "资历+项目里程碑", "需确认"],
        ["用人偏好", "外资器械背景", "偏外资器械背景", "契合"],
      ],
    },
    similar: ["t6", "t8"],
  },
  t7: {
    name: "赵某某",
    initial: "赵",
    title: "华东大客户总监",
    company: "某云厂商",
    city: "北京",
    years: 12,
    func: "ToB 销售",
    industry: "AI Agent",
    now: "约 105 万 / 年（含提成）",
    want: "120-150 万 / 年",
    wantPct: 78,
    marketPct: 74,
    intent: "中",
    intentNote: "业绩达成良好，但对现公司组织调整不满",
    status: "在职 · 观望",
    updated: "简历 8 天前更新",
    source: "人才库 · 2022 年入库，累计触达 6 次",
    tags: ["ToB 大客户", "带团队", "零售/地产资源", "可带单"],
    exp: [
      ["2021.01 - 至今", "某云厂商", "华东大客户总监", "带 9 人团队，年度指标 1.2 亿，连续两年达成"],
      ["2016.06 - 2020.12", "某 SaaS 公司", "销售负责人", "从 0 搭建华东团队"],
    ],
    edu: [["某 211 高校", "市场营销学士", "2013"]],
    highlights: [
      "连续两年超额完成 1 亿级年度指标",
      "带过 9 人销售团队，人员留存率 80%",
      "零售与地产行业有可复用的决策人资源",
    ],
    culture: [
      ["价值观", "结果导向，能接受强考核"],
      ["工作节奏", "习惯高频出差"],
      ["晋升机制", "更在意提成方案而非职级"],
      ["团队", "希望有独立招人权"],
    ],
    signals: [
      ["07-30", "现公司启动区域合并，管辖范围可能缩小", "环境"],
      ["07-28", "简历更新", "中"],
    ],
    touches: [["2026-07-31", "徐顾问", "了解到对新 CRO 班底机会有兴趣", "正向"]],
    matches: [["j3", 89, "大客户销售 + 带团队经验与岗位高度匹配"]],
    risks: ["提成方案是决定性因素，需要用人方提前给方案", "跳槽历史 2 段均为 4 年以上，稳定性好"],
    fit: {
      co: "c3",
      score: 87,
      rows: [
        ["价值观", "结果导向", "客户第一、结果导向", "契合"],
        ["工作节奏", "习惯高频出差", "销售驱动，节奏快", "契合"],
        ["晋升机制", "在意提成方案", "业绩挂钩，季度考核", "契合"],
        ["用人偏好", "云厂商大客户背景", "偏 SaaS 大客户销售背景", "契合"],
      ],
    },
    similar: ["t10"],
  },
  t2: {
    name: "王某某",
    initial: "王",
    title: "AI 平台架构师",
    company: "某云厂商",
    city: "上海",
    years: 9,
    func: "AI 基础设施",
    industry: "AI Agent",
    now: "约 82 万 / 年",
    want: "95-110 万 / 年",
    wantPct: 72,
    marketPct: 70,
    intent: "中",
    intentNote: "被动响应，对平台型公司更感兴趣",
    status: "在职 · 观望",
    updated: "简历 21 天前更新",
    source: "人才库 · 2023 年入库",
    tags: ["K8s", "调度", "平台架构"],
    matches: [["j1", 88, "平台架构与调度经验对口"]],
    similar: ["t1", "t9"],
  },
  t3: {
    name: "张某某",
    initial: "张",
    title: "编译器团队负责人",
    company: "某芯片公司",
    city: "上海",
    years: 13,
    func: "AI 基础设施",
    industry: "半导体",
    now: "约 92 万 / 年",
    want: "105-120 万 / 年",
    wantPct: 68,
    marketPct: 72,
    intent: "低",
    intentNote: "股票未解禁，短期不动",
    status: "在职 · 被动",
    updated: "简历 3 个月前更新",
    source: "信号发现",
    tags: ["LLVM", "编译优化", "团队管理"],
    matches: [["j1", 84, "编译器背景可迁移到推理优化"]],
    similar: ["t1", "t2"],
  },
  t6: {
    name: "郭某某",
    initial: "郭",
    title: "注册主管",
    company: "某本土器械厂商",
    city: "苏州",
    years: 7,
    func: "医疗注册",
    industry: "医疗器械",
    now: "约 45 万 / 年",
    want: "55-65 万 / 年",
    wantPct: 66,
    marketPct: 62,
    intent: "高",
    intentNote: "现公司产品线收缩，主动找机会",
    status: "在职 · 积极看机会",
    updated: "简历 5 天前更新",
    source: "人才库 · 2025 年入库",
    tags: ["II/III 类", "本地", "性价比高"],
    matches: [["j2", 83, "注册经验略浅但成长性好，薪资更可控"]],
    similar: ["t5", "t8"],
  },
  t8: {
    name: "程某某",
    initial: "程",
    title: "法规顾问",
    company: "某 CRO 公司",
    city: "上海",
    years: 8,
    func: "医疗注册",
    industry: "医疗服务",
    now: "约 50 万 / 年",
    want: "60-70 万 / 年",
    wantPct: 64,
    marketPct: 64,
    intent: "中",
    intentNote: "希望从乙方转甲方",
    status: "在职 · 观望",
    updated: "简历 1 个月前更新",
    source: "信号发现",
    tags: ["法规", "乙方转甲方"],
    matches: [["j2", 76, "法规扎实但缺少独立取证主导经验"]],
    similar: ["t5", "t6"],
  },
  t9: {
    name: "周某某",
    initial: "周",
    title: "高级研发工程师",
    company: "某互联网大厂",
    city: "上海",
    years: 6,
    func: "AI 基础设施",
    industry: "互联网",
    now: "约 62 万 / 年",
    want: "75-85 万 / 年",
    wantPct: 60,
    marketPct: 64,
    intent: "高",
    intentNote: "业务线被合并，明确在看机会",
    status: "在职 · 积极看机会",
    updated: "简历 6 天前更新",
    source: "人才库 · 2026 年入库",
    tags: ["Go", "分布式", "可塑性强"],
    matches: [["j1", 73, "层级偏低，可作为第二梯队人选"]],
    similar: ["t2", "t3"],
  },
  t10: {
    name: "胡某某",
    initial: "胡",
    title: "销售负责人",
    company: "某 SaaS 公司",
    city: "北京",
    years: 10,
    func: "ToB 销售",
    industry: "企业服务",
    now: "约 78 万 / 年",
    want: "90-110 万 / 年",
    wantPct: 70,
    marketPct: 70,
    intent: "高",
    intentNote: "现公司融资困难，主动看机会",
    status: "在职 · 积极看机会",
    updated: "简历 4 天前更新",
    source: "人才库 · 2024 年入库",
    tags: ["SaaS", "华北资源", "带过 6 人团队"],
    matches: [["j3", 81, "资源匹配但客单价量级低一档"]],
    similar: ["t7"],
  },
};

/** 深访过的档案有人工标注的能力项，其余走推算 */
const AUTHORED_SKILLS: Record<string, [string, number][]> = {
  t1: [
    ["分布式系统", 95],
    ["推理/编译优化", 93],
    ["工程管理", 84],
    ["云原生", 80],
    ["商业理解", 62],
  ],
  t4: [
    ["多模态建模", 91],
    ["工程落地", 86],
    ["团队带教", 83],
    ["论文/影响力", 78],
    ["商业理解", 64],
  ],
  t5: [
    ["III 类注册", 94],
    ["法规解读", 91],
    ["跨部门协同", 82],
    ["临床方案", 70],
    ["英文文档", 85],
  ],
  t7: [
    ["大客户开拓", 92],
    ["团队管理", 86],
    ["行业资源", 90],
    ["方案能力", 72],
    ["回款管控", 78],
  ],
};

function inferSkills(id: string, t: Talent): [string, number][] {
  const senior = /负责人|总监|Lead|经理/.test(t.title);
  return (SKILLSETS[t.func] || SKILLSETS["AI 基础设施"]).map(([label, v]) => {
    let x = v + Math.round((t.years - 9) * 1.8);
    if (/管理|带教|协同/.test(label)) x += senior ? 6 : -14;
    if (/编译/.test(t.title) && /编译|优化/.test(label)) x += 8;
    if (/平台|架构/.test(t.title) && /云原生|工程落地/.test(label)) x += 7;
    if (/顾问/.test(t.title) && /法规|解读|文档/.test(label)) x += 5;
    if (/销售|客户/.test(t.title) && /资源|开拓/.test(label)) x += 4;
    x += ((id.charCodeAt(1) * 7 + label.length * 3) % 7) - 3;
    return [label, Math.max(40, Math.min(97, x))] as [string, number];
  });
}

export const TALENTS: Record<string, Talent> = RAW;

Object.keys(TALENTS).forEach((id) => {
  const t = TALENTS[id];
  t.id = id;
  t.skillsInferred = !AUTHORED_SKILLS[id];
  t.skills = AUTHORED_SKILLS[id] || inferSkills(id, t);
  t.shallow = !t.exp;
  t.exp = t.exp || [["近 " + Math.min(5, t.years) + " 年", t.company, t.title, "在岗，其余履历细节尚未补全"]];
  t.edu = t.edu || [];
  t.highlights = t.highlights || [
    t.func + "方向 " + t.years + " 年经验，当前在 " + t.company + " 任 " + t.title,
    "档案尚未完成深访，以上为公开信息与人才库合并结果",
  ];
  t.culture = t.culture || [];
  t.signals = t.signals || [
    [
      t.updated.startsWith("简历") ? t.updated.replace("简历 ", "").replace("更新", "") : "近期",
      t.intent === "高"
        ? "简历近期更新并开放猎头联系"
        : t.intent === "中"
          ? "简历有更新，但未主动响应外部机会"
          : "长期未更新简历，暂无主动求职迹象",
      t.intent === "高" ? "强" : t.intent === "中" ? "中" : "弱",
    ],
  ];
  t.touches = t.touches || [];
  t.risks = t.risks || ["尚未深访，风险项待补充"];
  t.similar = t.similar || [];
  if (!t.fit) {
    const target = COMPANIES[JOBS[t.matches[0][0]].co];
    t.fit = {
      co: JOBS[t.matches[0][0]].co,
      score: null,
      unknown: true,
      rows: target.culture.map((c) => [c.dim, "待深访确认", c.tag, "待深访"] as [string, string, string, string]),
    };
  }
});

export const FOCUS_FUNCS = ["AI 基础设施", "多模态算法", "医疗注册", "医疗算法"];

export const NAME2TALENT: Record<string, string> = {};
Object.keys(TALENTS).forEach((id) => {
  NAME2TALENT[TALENTS[id].name] = id;
});

/** 把人才库里匹配到某职位的人选回填进 JOBS[jid].talents（设计稿同名逻辑） */
Object.keys(JOBS).forEach((jid) => {
  if (JOBS[jid].talents.length) return;
  JOBS[jid].talents = Object.keys(TALENTS)
    .filter((tid) => TALENTS[tid].matches.some((m) => m[0] === jid))
    .map((tid) => {
      const t = TALENTS[tid];
      const m = t.matches.find((x) => x[0] === jid)!;
      return {
        initial: t.initial,
        name: t.name,
        source: t.source.startsWith("人才库") ? "人才库" : "信号发现",
        current: t.company + " · " + t.title,
        score: m[1],
        bars: (t.skills || [])
          .slice(0, 3)
          .map((sk) => [sk[0].length > 4 ? sk[0].slice(0, 4) : sk[0], sk[1]] as [string, number]),
      };
    });
});
