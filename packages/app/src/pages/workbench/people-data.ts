import { JOBS } from "./jobs-data";

/**
 * 决策人 / 用人经理画像（设计稿 PEOPLE）。
 *
 * 这是「面试攻略」与「交付提醒」的推理源头：用人偏好带权重与出处，
 * 历史面试反馈里带原话与由此学到的筛选口径。
 */

export interface PersonPref {
  dim: string;
  pref: string;
  w: number;
  src: string;
}

export interface PersonInterview {
  date: string;
  who: string;
  job: string;
  result: string;
  quote: string;
  learned: string;
}

export interface Person {
  id?: string;
  name: string;
  initial: string;
  coId: string;
  role: string;
  tag: string;
  tenure: string;
  reportsTo: string;
  team: string;
  lineage: string;
  school: string;
  background: [string, string, string][];
  style: { rounds: string; speed: string; mode: string; negotiation: string };
  likes: string[];
  dislikes: string[];
  prefs: PersonPref[];
  redlines: string[];
  tips: string[];
  pitch: string;
  stats: { submitted: number; interviewed: number; offers: number; days: string };
  reject: [string, number][];
  interviews: PersonInterview[];
  scope?: string[];
}

export const PEOPLE: Record<string, Person> = {
  p1: {
    name: "沈某某",
    initial: "沈",
    coId: "c1",
    role: "联合创始人 / CTO",
    tag: "决策人",
    tenure: "在司 5 年（创始团队）",
    reportsTo: "CEO",
    team: "技术条线 320 人",
    lineage: "云厂商 + 芯片系",
    school: "某 985 计算机博士",
    background: [
      ["2021 - 至今", "澜图智能", "联合创始人 / CTO"],
      ["2016 - 2021", "某云厂商", "AI 平台技术总监"],
      ["2012 - 2016", "某芯片公司", "编译器架构师"],
    ],
    style: {
      rounds: "P6 以上必过 CTO 面，共 3-4 轮",
      speed: "平均 9 天出 offer，最快 5 天",
      mode: "技术深挖，会现场追问系统设计取舍",
      negotiation: "薪资给得爽快，但要求候选人先讲清楚技术判断",
    },
    likes: ["云厂商 / 芯片背景", "有从 0 到 1 的系统", "能讲清楚取舍逻辑", "写过 RFC、参与过技术讨论文化"],
    dislikes: ["只做过业务 CRUD", "把成绩归因于团队、说不清个人贡献", "要求明确职级承诺才愿意聊"],
    prefs: [
      { dim: "技术深度", pref: "要能讲到实现细节与失败案例", w: 95, src: "12 次面试反馈" },
      { dim: "背景来源", pref: "偏云厂商 / 芯片系，与他自己同源", w: 88, src: "团队 14 人中 9 人同源" },
      { dim: "职级弹性", pref: "可接受降级换方向，但不接受要头衔", w: 72, src: "3 次拒绝反馈" },
      { dim: "沟通风格", pref: "直接、能被挑战，不需要客套", w: 80, src: "内线简历 + 面试反馈" },
    ],
    redlines: ["候选人说不清自己在项目里的具体决策", "开口就谈职级和汇报线"],
    tips: [
      "面试前让候选人准备 1 个失败案例，沈会追问",
      "不要包装职级，如实说；他更在意技术判断",
      "准备好讲清楚系统的取舍，而不是罗列成绩",
    ],
    pitch: "给沈提案时不要发一堆简历，先发一段 200 字的技术判断摘要，他看得懂也愿意回。",
    stats: { submitted: 9, interviewed: 6, offers: 2, days: "平均 11 天" },
    reject: [
      ["技术深度不足", 3],
      ["个人贡献说不清", 2],
      ["薪资预期过高", 1],
    ],
    interviews: [
      {
        date: "2026-05-18",
        who: "某候选人（已入职）",
        job: "分布式存储专家",
        result: "通过",
        quote: "「他能讲清楚为什么不选另一条路，这比会做更重要。」",
        learned: "后续提交的人选，必须在推荐信里写清楚一个关键技术取舍。",
      },
      {
        date: "2026-04-02",
        who: "某候选人",
        job: "调度系统工程师",
        result: "拒绝",
        quote: "「简历上写的都是团队成果，问到他自己做了什么就模糊了。」",
        learned: "筛选时加一道口径：个人贡献必须可量化到模块级。",
      },
      {
        date: "2026-02-11",
        who: "某候选人",
        job: "推理引擎工程师",
        result: "拒绝",
        quote: "「一上来就问职级和汇报线，方向本身没聊几句。」",
        learned: "面试前提醒候选人：先聊技术，薪酬职级交给我们谈。",
      },
    ],
  },
  p2: {
    name: "廖某某",
    initial: "廖",
    coId: "c1",
    role: "基础设施负责人",
    tag: "用人经理",
    tenure: "在司 1.2 年",
    reportsTo: "沈某某（CTO）",
    team: "基础设施 142 人",
    lineage: "云厂商系",
    school: "某 985 计算机硕士",
    background: [
      ["2025 - 至今", "澜图智能", "基础设施负责人"],
      ["2019 - 2025", "某云厂商", "AI 平台总监"],
    ],
    style: {
      rounds: "2 轮（技术 + 团队匹配）后转 CTO",
      speed: "回复快，48 小时内给反馈",
      mode: "更看落地与协作，问系统也问怎么带人",
      negotiation: "会主动帮候选人争取，但不接受反复议价",
    },
    likes: ["大规模在线系统经验", "带过 5 人以上小团队", "能接受 on-call"],
    dislikes: ["纯研究背景", "明确拒绝 on-call 的候选人"],
    prefs: [
      { dim: "工程落地", pref: "要有线上系统长期运行的经验", w: 92, src: "JD 语料 + 5 次反馈" },
      { dim: "团队协作", pref: "要能带 3-8 人，不要纯 IC", w: 85, src: "团队结构反推" },
      { dim: "稳定性", pref: "看重上一段任职时长，2 年以下会追问", w: 70, src: "2 次拒绝反馈" },
    ],
    redlines: ["明确拒绝 on-call 或轮值", "上一段任职不足 1 年且原因说不清"],
    tips: [
      "提前和候选人确认 on-call 接受度，这是硬门槛",
      "让候选人准备一个「带团队解决线上事故」的故事",
      "廖本人是云厂商出身，同源背景可以主动提",
    ],
    pitch: "廖是新到任的负责人，正在建自己的班底，可以强调人选能快速补齐他团队的短板。",
    stats: { submitted: 6, interviewed: 4, offers: 1, days: "平均 8 天" },
    reject: [
      ["拒绝 on-call", 2],
      ["缺少带团队经验", 1],
    ],
    interviews: [
      {
        date: "2026-06-20",
        who: "某候选人（已入职）",
        job: "调度系统专家",
        result: "通过",
        quote: "「他讲的那个故障复盘很实在，能看出真在一线。」",
        learned: "优先推有真实事故复盘经历的人选。",
      },
      {
        date: "2026-05-06",
        who: "某候选人",
        job: "推理引擎工程师",
        result: "拒绝",
        quote: "「明确说不参与轮值，团队现在扛不住。」",
        learned: "推荐前必须确认 on-call 接受度，写进人选画像第一行。",
      },
    ],
  },
  p3: {
    name: "吴某某",
    initial: "吴",
    coId: "c2",
    role: "注册事务总监",
    tag: "用人经理",
    tenure: "在司 4 年",
    reportsTo: "COO",
    team: "注册事务 14 人",
    lineage: "外资器械系",
    school: "某医科大学 硕士",
    background: [
      ["2022 - 至今", "衡术医疗", "注册事务总监"],
      ["2014 - 2022", "某外资器械厂商", "注册事务经理 → 高级经理"],
    ],
    style: {
      rounds: "3 轮（总监 + HR + COO），流程规范但慢",
      speed: "平均 14 天出 offer",
      mode: "专业问答为主，会考具体法规条款",
      negotiation: "薪资按内部职级卡得较死，靠职级谈不靠包谈",
    },
    likes: ["外资器械体系出身", "独立主导过 III 类取证", "有创新通道经验"],
    dislikes: ["只做过 II 类", "没直接对接过药监与检测机构"],
    prefs: [
      { dim: "取证经验", pref: "必须独立主导过至少 2 个 III 类项目", w: 96, src: "JD 语料 + 内线简历" },
      { dim: "体系背景", pref: "偏外资体系，流程规范度是隐性门槛", w: 88, src: "团队 14 人中 8 人外资出身" },
      { dim: "本地属性", pref: "苏州本地或愿意长期落地", w: 75, src: "3 次流程中止原因" },
    ],
    redlines: ["近三年无 III 类项目", "不接受苏州长期驻场"],
    tips: [
      "提醒候选人准备具体的取证时间线，吴会问到月份",
      "强调二代机进创新通道，专业成长空间大",
      "提前说明取证期加班，这是他们的真实节奏",
    ],
    pitch: "吴自己是外资出身，对流程规范度敏感。提案时用取证项目清单说话，不要只写年限。",
    stats: { submitted: 4, interviewed: 2, offers: 0, days: "平均 18 天" },
    reject: [
      ["III 类经验不足", 1],
      ["不接受苏州驻场", 1],
    ],
    interviews: [
      {
        date: "2026-03-14",
        who: "某候选人",
        job: "注册事务经理",
        result: "拒绝",
        quote: "「II 类做得不错，但我们要的是能直接扛 III 类的人。」",
        learned: "筛选口径收紧：只推有 2 个以上 III 类独立取证的人选。",
      },
      {
        date: "2026-01-22",
        who: "某候选人",
        job: "注册事务经理",
        result: "流程中止",
        quote: "「候选人希望远程办公，我们注册团队必须在苏州。」",
        learned: "首轮沟通就确认驻场，不满足直接不推。",
      },
    ],
  },
  p4: {
    name: "郑某某",
    initial: "郑",
    coId: "c3",
    role: "CRO（新任）",
    tag: "决策人",
    tenure: "在司 3 天",
    reportsTo: "CEO",
    team: "销售条线 54 人（重组中）",
    lineage: "头部互联网商业化系",
    school: "某 211 本科",
    background: [
      ["2026 - 至今", "元启智能", "CRO"],
      ["2018 - 2026", "某头部互联网公司", "商业化负责人"],
    ],
    style: {
      rounds: "2 轮（CRO + CEO），决策极快",
      speed: "最快 4 天出 offer",
      mode: "看业绩数字和客户资源，问得非常具体",
      negotiation: "提成方案是核心谈判点，底薪弹性小",
    },
    likes: ["带过团队且有可复用客户资源", "能讲清楚过往指标达成率", "接受强考核"],
    dislikes: ["只做过中小客户", "对提成考核犹豫"],
    prefs: [
      { dim: "业绩可验证", pref: "要能说出年度指标与达成率", w: 94, src: "新任 CRO 公开发言 + 首批 JD 语料" },
      { dim: "客户资源", pref: "零售、地产行业资源优先", w: 86, src: "公司客群结构" },
      { dim: "团队搭建", pref: "能自己招人、带 5 人以上", w: 82, src: "班底重组需求" },
    ],
    redlines: ["无法提供可验证的业绩数字", "不接受季度考核"],
    tips: [
      "让候选人准备一页纸的业绩数字，郑会逐条问",
      "提前把提成方案要点问清楚，这是决定性因素",
      "强调他正在组班底，早期加入话语权大",
    ],
    pitch: "郑刚上任，最缺的是能立刻扛指标的人。提案直接给「过往指标 + 可带资源」两行数字，别写长篇。",
    stats: { submitted: 2, interviewed: 1, offers: 0, days: "进行中" },
    reject: [["业绩数字模糊", 1]],
    interviews: [
      {
        date: "2026-08-04",
        who: "某候选人",
        job: "大客户销售总监",
        result: "进行中",
        quote: "「先看数字，其他之后再说。」",
        learned: "推荐信第一行直接写年度指标与达成率。",
      },
    ],
  },
};

/** 用人经理负责的职能线 —— 用于把职位自动关联到决策人 */
const MGR_SCOPE: Record<string, string[]> = {
  p1: ["基础设施", "算法"],
  p2: ["基础设施"],
  p3: ["注册事务"],
  p4: ["销售", "售前"],
};

const CO2PEOPLE: Record<string, string[]> = {};

Object.keys(PEOPLE).forEach((pid) => {
  const p = PEOPLE[pid];
  p.id = pid;
  p.scope = MGR_SCOPE[pid] || [];
  (CO2PEOPLE[p.coId] = CO2PEOPLE[p.coId] || []).push(pid);
});

/** 职位 → 决策人：同企业中职能线命中的「用人经理」优先 */
export const JOB_PID: Record<string, string | null> = {};

Object.keys(JOBS).forEach((jid) => {
  const job = JOBS[jid];
  const list = CO2PEOPLE[job.co] || [];
  const inScope = list.filter((pid) => (PEOPLE[pid].scope || []).includes(job.dept));
  const hiring = inScope.find((pid) => PEOPLE[pid].tag === "用人经理");
  JOB_PID[jid] = hiring || inScope[0] || null;
});

export function personOfJob(jid: string): Person | null {
  const pid = JOB_PID[jid];
  return pid ? PEOPLE[pid] : null;
}

export function peopleOfCompany(coId: string): string[] {
  return CO2PEOPLE[coId] || [];
}

export function findPersonId(coId: string, name: string): string | undefined {
  return Object.keys(PEOPLE).find((k) => PEOPLE[k].coId === coId && PEOPLE[k].name === name);
}
