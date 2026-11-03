import { TALENTS, type Talent } from "./talents-data";

/**
 * 简历库、顾问批注与事实溯源（设计稿 RESUMES / NOTES / FACTMETA / insiderFor）。
 *
 * 这里是「简历反推企业情报」的源头：一段任职经历只要带 coId，
 * 就会自动汇入对应企业 360 的「简历反推」标签页。
 */

export interface ResumeInterview {
  rounds: string;
  days: string;
  note: string;
}

export interface ResumeEntry {
  p: string;
  co: string;
  /** 命中企业库时填写 —— 这段经历即可反推该企业情报 */
  coId?: string;
  role: string;
  dept?: string;
  team?: string;
  report?: string;
  comp?: string;
  leave?: string;
  stack?: string[];
  projects?: string[];
  interview?: ResumeInterview;
}

export interface Resume {
  summary: string;
  certs: string[];
  langs: string[];
  attach: string[];
  res: ResumeEntry[];
}

export const RESUMES: Record<string, Resume> = {
  t1: {
    summary:
      "11 年系统与基础设施经验，专注推理引擎与调度层。带过 14 人团队，主导过一次从 0 到 1 的千级并发长任务调度系统，并完成过金融客户的私有化交付。",
    certs: ["AWS Solutions Architect Professional"],
    langs: ["中文 母语", "英文 熟练（可英文会议）"],
    attach: ["简历_李某某_2026.pdf", "GitHub 主页"],
    res: [
      {
        p: "2022.06 - 至今",
        co: "某头部大模型公司",
        role: "推理引擎 Tech Lead",
        dept: "基础设施",
        team: "14 人",
        report: "CTO",
        comp: "约 96 万 / 年（含股票）",
        leave: "在职 · 团队负责人变动后考虑外部机会",
        stack: ["Rust", "CUDA", "Kubernetes", "Triton"],
        projects: ["推理成本优化，单位成本下降 41%", "长任务调度系统从 0 到 1，线上运行 26 个月"],
      },
      {
        p: "2019.03 - 2022.05",
        co: "某云厂商",
        role: "AI 平台高级架构师",
        dept: "AI 平台",
        team: "8 人",
        report: "平台总监",
        comp: "离职时约 68 万 / 年",
        leave: "平台方向调整，转向更早期团队",
        stack: ["Go", "Kubernetes", "Ray"],
        projects: ["千卡集群训练调度层", "多租户资源隔离方案"],
      },
      {
        p: "2015.07 - 2019.02",
        co: "某芯片公司",
        role: "编译器工程师",
        dept: "编译器",
        team: "—",
        report: "编译器负责人",
        comp: "离职时约 42 万 / 年",
        leave: "寻求更贴近业务的方向",
        stack: ["LLVM", "C++"],
        projects: ["LLVM 后端指令选择优化"],
      },
    ],
  },
  t2: {
    summary: "9 年云与 AI 平台架构经验，早期在澜图智能参与过推理平台从 0 到 1，后转入云厂商做多租户平台。",
    certs: ["CKA"],
    langs: ["中文 母语", "英文 一般（可读写）"],
    attach: ["简历_王某某_2026.pdf"],
    res: [
      {
        p: "2021.05 - 至今",
        co: "某云厂商",
        role: "AI 平台架构师",
        dept: "AI 平台",
        team: "6 人",
        report: "平台总监",
        comp: "约 82 万 / 年",
        leave: "在职 · 对平台型公司更感兴趣",
        stack: ["Kubernetes", "Go", "Kubeflow"],
        projects: ["模型服务化平台", "多租户调度"],
      },
      {
        p: "2019.02 - 2021.04",
        co: "澜图智能",
        coId: "c1",
        role: "高级后端工程师",
        dept: "基础设施",
        team: "当时 12 人，现约 142 人",
        report: "沈某某（联合创始人 / CTO）",
        comp: "离职时约 55 万 / 年（P6）",
        leave: "当时公司仅 A 轮，个人希望进入更大规模平台",
        stack: ["Rust", "Kubernetes", "Prometheus"],
        projects: ["第一代推理运行时", "内部 RFC 制度的早期参与者"],
        interview: {
          rounds: "4 轮（2 技术 + 架构 + CTO）",
          days: "9 天出 offer",
          note: "CTO 会亲自面所有 P6 以上，技术深度问得细，不看学历",
        },
      },
    ],
  },
  t3: {
    summary: "13 年编译器与工具链经验，现带 9 人编译器团队。曾以技术顾问身份参与澜图智能早期编译优化。",
    certs: [],
    langs: ["中文 母语", "英文 熟练"],
    attach: ["简历_张某某_2025.pdf"],
    res: [
      {
        p: "2018.09 - 至今",
        co: "某芯片公司",
        role: "编译器团队负责人",
        dept: "软件栈",
        team: "9 人",
        report: "软件 VP",
        comp: "约 92 万 / 年（含未解禁股票）",
        leave: "在职 · 股票未解禁，短期不动",
        stack: ["LLVM", "MLIR", "C++"],
        projects: ["自研 NPU 编译器后端"],
      },
      {
        p: "2023.03 - 2023.12",
        co: "澜图智能",
        coId: "c1",
        role: "技术顾问（兼职）",
        dept: "基础设施",
        team: "协作 5 人",
        report: "廖某某（基础设施负责人）",
        comp: "顾问费，不适用",
        leave: "项目结束",
        stack: ["MLIR", "CUDA"],
        projects: ["推理算子融合方案评估"],
        interview: { rounds: "2 轮（技术 + CTO）", days: "5 天确认", note: "顾问类合作决策很快，CTO 一人拍板" },
      },
    ],
  },
  t4: {
    summary: "10 年多模态算法与平台经验，从 0 组建 28 人团队并完成商业化交付。所在公司近期业务收缩。",
    certs: [],
    langs: ["中文 母语", "英文 熟练"],
    attach: ["简历_陈某某_2026.pdf", "论文列表"],
    res: [
      {
        p: "2021.04 - 至今",
        co: "拓意云图",
        coId: "c8",
        role: "多模态平台负责人",
        dept: "多模态平台",
        team: "28 人 → 现约 20 人",
        report: "梁某某（CEO）",
        comp: "约 78 万 / 年",
        leave: "公司启动优化，团队收缩，主动看机会",
        stack: ["PyTorch", "Ray", "TensorRT"],
        projects: ["多模态平台服务 40+ 客户", "视频理解引擎"],
        interview: {
          rounds: "3 轮（技术 + CEO + HR）",
          days: "6 天出 offer",
          note: "CEO 直接决策，扩张期给包激进；现阶段调薪已冻结",
        },
      },
      {
        p: "2017.08 - 2021.03",
        co: "某互联网大厂",
        role: "算法专家",
        dept: "多媒体",
        team: "—",
        report: "算法总监",
        comp: "离职时约 65 万 / 年",
        leave: "希望做平台而非单点算法",
        stack: ["PyTorch"],
        projects: ["短视频多模态理解"],
      },
    ],
  },
  t5: {
    summary: "9 年医疗器械注册经验，独立主导 3 个 III 类产品取证，其中 1 个走创新医疗器械特别审查通道。",
    certs: ["医疗器械注册专员（RA）"],
    langs: ["中文 母语", "英文 熟练（可撰写注册资料）"],
    attach: ["简历_吴某某_2026.pdf"],
    res: [
      {
        p: "2020.02 - 至今",
        co: "某外资器械厂商",
        role: "注册事务经理",
        dept: "注册事务",
        team: "4 人",
        report: "亚太注册总监",
        comp: "约 62 万 / 年",
        leave: "在职 · 外资体系晋升慢",
        stack: ["NMPA 法规", "创新通道", "FDA 510(k)"],
        projects: ["3 个 III 类产品取证", "1 个创新通道项目"],
      },
      {
        p: "2017.05 - 2020.01",
        co: "某本土器械厂商",
        role: "注册主管",
        dept: "注册",
        team: "2 人",
        report: "研发副总",
        comp: "离职时约 38 万 / 年",
        leave: "希望进入更规范的注册体系",
        stack: ["NMPA 法规"],
        projects: ["2 个 II 类产品注册"],
      },
    ],
  },
  t6: {
    summary: "7 年器械注册经验，覆盖 II / III 类。曾在衡术医疗注册部任职，熟悉其取证流程与团队结构。",
    certs: [],
    langs: ["中文 母语", "英文 一般"],
    attach: ["简历_郭某某_2026.pdf"],
    res: [
      {
        p: "2023.06 - 至今",
        co: "某本土器械厂商",
        role: "注册主管",
        dept: "注册",
        team: "3 人",
        report: "注册总监",
        comp: "约 45 万 / 年",
        leave: "在职 · 产品线收缩，主动找机会",
        stack: ["NMPA 法规"],
        projects: ["II 类产品注册 2 项"],
      },
      {
        p: "2020.03 - 2023.05",
        co: "衡术医疗",
        coId: "c2",
        role: "注册专员 → 高级专员",
        dept: "注册事务",
        team: "当时 6 人，现约 14 人",
        report: "吴某某（注册事务总监）",
        comp: "离职时约 32 万 / 年",
        leave: "晋升通道不清晰，跟项目里程碑走，节奏太慢",
        stack: ["NMPA 法规", "创新通道"],
        projects: ["一代腔镜机器人注册资料体系", "检测机构对接"],
        interview: {
          rounds: "3 轮（注册总监 + HR + COO）",
          days: "14 天出 offer",
          note: "流程规范但慢，COO 会亲自看高级岗；取证期加班明显",
        },
      },
    ],
  },
  t7: {
    summary: "12 年 ToB 大客户销售经验，带 9 人团队，连续两年完成 1.2 亿年度指标。",
    certs: [],
    langs: ["中文 母语", "英文 一般"],
    attach: ["简历_赵某某_2026.pdf"],
    res: [
      {
        p: "2021.01 - 至今",
        co: "某云厂商",
        role: "华东大客户总监",
        dept: "大客户销售",
        team: "9 人",
        report: "销售 VP",
        comp: "约 105 万 / 年（含提成）",
        leave: "在职 · 区域合并，管辖范围可能缩小",
        stack: ["MEDDIC", "大客户方法论"],
        projects: ["年度指标 1.2 亿连续两年达成"],
      },
      {
        p: "2016.06 - 2020.12",
        co: "某 SaaS 公司",
        role: "销售负责人",
        dept: "销售",
        team: "7 人",
        report: "CEO",
        comp: "离职时约 68 万 / 年",
        leave: "公司增长放缓",
        stack: ["SaaS 销售"],
        projects: ["从 0 搭建华东团队"],
      },
    ],
  },
  t8: {
    summary: "8 年法规与注册经验，乙方 CRO 出身，曾服务汇诺生物的注册项目，熟悉其 CMC 与质量体系。",
    certs: [],
    langs: ["中文 母语", "英文 熟练"],
    attach: ["简历_程某某_2026.pdf"],
    res: [
      {
        p: "2022.04 - 至今",
        co: "某 CRO 公司",
        role: "法规顾问",
        dept: "法规事务",
        team: "—",
        report: "法规总监",
        comp: "约 50 万 / 年",
        leave: "在职 · 希望从乙方转甲方",
        stack: ["NMPA 法规", "IND 申报"],
        projects: ["为 6 家药企提供申报支持"],
      },
      {
        p: "2019.07 - 2022.03",
        co: "汇诺生物",
        coId: "c4",
        role: "注册专员",
        dept: "注册事务",
        team: "当时 5 人",
        report: "贺某某（生产总监）分管",
        comp: "离职时约 30 万 / 年",
        leave: "当时管线尚早期，个人希望接触更多品种",
        stack: ["IND 申报", "GMP 体系"],
        projects: ["两条 ADC 管线的 IND 资料"],
        interview: {
          rounds: "2 轮（用人经理 + HRD）",
          days: "7 天出 offer",
          note: "科学背景优先，面试偏专业问答，很少问管理",
        },
      },
    ],
  },
  t9: {
    summary: "6 年后端与分布式经验，曾在元启智能负责平台后端，现所在业务线被合并。",
    certs: [],
    langs: ["中文 母语", "英文 一般"],
    attach: ["简历_周某某_2026.pdf"],
    res: [
      {
        p: "2023.08 - 至今",
        co: "某互联网大厂",
        role: "高级研发工程师",
        dept: "基础平台",
        team: "—",
        report: "技术专家",
        comp: "约 62 万 / 年",
        leave: "业务线被合并，明确在看机会",
        stack: ["Go", "Kubernetes"],
        projects: ["内部服务治理"],
      },
      {
        p: "2021.02 - 2023.07",
        co: "元启智能",
        coId: "c3",
        role: "后端工程师",
        dept: "平台研发",
        team: "当时 9 人",
        report: "孙某某（解决方案总监）分管",
        comp: "离职时约 42 万 / 年",
        leave: "公司销售驱动，研发资源常被客户现场需求打断",
        stack: ["Java", "Spring", "Kafka"],
        projects: ["Agent 应用平台后端", "客服场景交付 3 个大客户"],
        interview: {
          rounds: "3 轮（技术 + 总监 + HR）",
          days: "5 天出 offer",
          note: "决策快，但面试更看落地经验而非算法深度；出差要求明确写在 offer 里",
        },
      },
    ],
  },
  t10: {
    summary: "10 年企业服务销售经验，带过 6 人团队，华北客户资源扎实。曾在元启智能做区域销售。",
    certs: [],
    langs: ["中文 母语", "英文 一般"],
    attach: ["简历_胡某某_2026.pdf"],
    res: [
      {
        p: "2022.09 - 至今",
        co: "某 SaaS 公司",
        role: "销售负责人",
        dept: "销售",
        team: "6 人",
        report: "CRO",
        comp: "约 78 万 / 年",
        leave: "公司融资困难，主动看机会",
        stack: ["SaaS 销售"],
        projects: ["华北区域年度指标达成 112%"],
      },
      {
        p: "2020.05 - 2022.08",
        co: "元启智能",
        coId: "c3",
        role: "区域销售经理",
        dept: "销售",
        team: "当时 4 人",
        report: "当时销售负责人（已离职）",
        comp: "离职时约 52 万 / 年（含提成）",
        leave: "提成方案调整，实际到手下降",
        stack: ["ToB 销售"],
        projects: ["华北首批 5 个标杆客户"],
        interview: {
          rounds: "2 轮（销售负责人 + CEO）",
          days: "4 天出 offer",
          note: "决策极快，但提成方案每年调整，需要在 offer 里写死",
        },
      },
    ],
  },
};

/** 批注类型 → 颜色 */
export const NOTE_TYPES: Record<string, string> = {
  事实核实: "#52525b",
  离职动机: "#71717a",
  面试情报: "#4f6bff",
  业绩存疑: "#ca8a04",
  风险提示: "#dc2626",
  客户反馈: "#16a34a",
  推荐策略: "#4f6bff",
  沟通节奏: "#71717a",
};

export interface Note {
  who: string;
  date: string;
  type: string;
  text: string;
}

/** key 形如 "t1:0"（第 1 段经历）或 "t1:all"（候选人级批注） */
export const NOTES: Record<string, Note[]> = {
  "t1:0": [
    {
      who: "徐顾问",
      date: "2026-07-20",
      type: "离职动机",
      text: "团队负责人变动后开始观望，但明确说不想去更大的组织，想要能自己拍板的空间。",
    },
    {
      who: "徐顾问",
      date: "2026-07-20",
      type: "业绩存疑",
      text: "「成本下降 41%」是团队口径，他个人主导的是显存复用那一块，约占其中六成。推荐信里要写清楚边界。",
    },
    {
      who: "何顾问",
      date: "2026-03-11",
      type: "客户反馈",
      text: "上次推给另一家客户，客户评价技术判断很清楚，但涨幅期望偏高，最后卡在薪资。",
    },
  ],
  "t1:1": [
    {
      who: "何顾问",
      date: "2025-09-02",
      type: "事实核实",
      text: "离职时间与在职职责已通过两位前同事交叉验证，训练平台调度层确实由他负责。",
    },
  ],
  "t2:1": [
    {
      who: "苏顾问",
      date: "2026-06-14",
      type: "面试情报",
      text: "他回忆澜图当年 CTO 亲自面到 P6，追问技术细节，几乎不看学历。这条已回填到澜图智能的简历反推。",
    },
    {
      who: "苏顾问",
      date: "2026-06-14",
      type: "事实核实",
      text: "当时基础设施团队 12 人，现在约 142 人 —— 与官网 JD 增长趋势一致，可作为扩编证据。",
    },
  ],
  "t4:0": [
    {
      who: "苏顾问",
      date: "2026-07-25",
      type: "风险提示",
      text: "公司在收缩，他希望 1-2 个月内定下来。需确认补偿方案是否谈妥，避免流程后期反复。",
    },
    {
      who: "苏顾问",
      date: "2026-07-25",
      type: "离职动机",
      text: "不是被动裁员，是主动看机会。强调下一家要方向稳定，不接受频繁转向。",
    },
  ],
  "t1:all": [
    {
      who: "徐顾问",
      date: "2026-07-20",
      type: "推荐策略",
      text: "这个人不要一上来发 JD，先发一段技术判断摘要，他会自己回。澜图的沈某某和他是同一类人，聊得会顺。",
    },
    {
      who: "何顾问",
      date: "2026-03-11",
      type: "沟通节奏",
      text: "上次因薪资谈崩过一次，间隔别太密。每月一次轻触达，等到有真正对口的机会再正式聊。",
    },
  ],
  "t4:all": [
    {
      who: "苏顾问",
      date: "2026-07-25",
      type: "推荐策略",
      text: "急迫度高，但不要用「你们公司在裁员」做切入，他很在意体面。用方向稳定 + 有资源投入来谈。",
    },
  ],
  "t5:all": [
    {
      who: "何顾问",
      date: "2026-06-02",
      type: "沟通节奏",
      text: "不急，但对外资晋升慢有明确抱怨。每两周聊一次保持温度，等衡术二代机取证节点前再推一次。",
    },
  ],
  "t6:1": [
    {
      who: "何顾问",
      date: "2026-06-02",
      type: "离职动机",
      text: "离开衡术是因为晋升跟项目里程碑走、节奏太慢 —— 这条同时说明了衡术的晋升机制，已回填企业画像。",
    },
  ],
};

/** 每条事实的来源、采集人与时间 —— 界面上用色块区分「交叉验证 / 本人自述 / 未核实」 */
export const FACTMETA: Record<string, Record<string, [string, string, string]>> = {
  "t1:0": {
    report: ["本人自述", "徐顾问", "07-20"],
    team: ["本人自述", "徐顾问", "07-20"],
    comp: ["本人自述 · 待验证", "徐顾问", "07-20"],
    leave: ["本人自述", "徐顾问", "07-20"],
  },
  "t1:1": {
    report: ["交叉验证 · 2 人", "何顾问", "2025-09"],
    team: ["本人自述", "何顾问", "2025-09"],
    comp: ["本人自述", "何顾问", "2025-09"],
    leave: ["交叉验证 · 2 人", "何顾问", "2025-09"],
  },
  "t2:1": {
    report: ["交叉验证 · 2 人", "苏顾问", "06-14"],
    team: ["交叉验证 · 2 人", "苏顾问", "06-14"],
    comp: ["本人自述", "苏顾问", "06-14"],
    leave: ["本人自述", "苏顾问", "06-14"],
  },
  "t4:0": {
    report: ["本人自述", "苏顾问", "07-25"],
    team: ["本人自述 · 与舆情一致", "苏顾问", "07-25"],
    comp: ["本人自述", "苏顾问", "07-25"],
    leave: ["交叉验证 · 舆情", "苏顾问", "07-25"],
  },
  "t6:1": {
    report: ["本人自述", "何顾问", "06-02"],
    team: ["本人自述", "何顾问", "06-02"],
    comp: ["本人自述", "何顾问", "06-02"],
    leave: ["交叉验证 · 内线", "何顾问", "06-02"],
  },
};

export interface Insider {
  samples: number;
  contributors: { id: string; name: string; period: string; role: string }[];
  confidence: string;
  org: { dept?: string; role: string; team?: string; report?: string }[];
  comp: { role: string; comp?: string; period: string }[];
  stack: string[];
  projects: string[];
  leaves: { who: string; reason?: string }[];
  interviews: { who: string; rounds: string; days: string; note: string }[];
}

/** 简历反推：把所有在该企业任职过的候选人经历汇成一份企业内部情报 */
export function insiderFor(coId: string): Insider | null {
  const rows: { t: Talent; r: ResumeEntry }[] = [];
  Object.keys(RESUMES).forEach((tid) => {
    RESUMES[tid].res.forEach((r) => {
      if (r.coId === coId) rows.push({ t: TALENTS[tid], r });
    });
  });
  if (!rows.length) return null;

  const uniq = (a: string[]) => a.filter((x, i) => a.indexOf(x) === i);

  return {
    samples: rows.length,
    contributors: rows.map((x) => ({ id: x.t.id!, name: x.t.name, period: x.r.p, role: x.r.role })),
    confidence: rows.length >= 3 ? "中高" : rows.length === 2 ? "中" : "低",
    org: rows.map((x) => ({ dept: x.r.dept, role: x.r.role, team: x.r.team, report: x.r.report })),
    comp: rows.map((x) => ({ role: x.r.role, comp: x.r.comp, period: x.r.p })),
    stack: uniq(rows.flatMap((x) => x.r.stack || [])),
    projects: uniq(rows.flatMap((x) => x.r.projects || [])),
    leaves: rows.map((x) => ({ who: x.t.name, reason: x.r.leave })),
    interviews: rows
      .filter((x) => x.r.interview)
      .map((x) => ({
        who: x.t.name,
        rounds: x.r.interview!.rounds,
        days: x.r.interview!.days,
        note: x.r.interview!.note,
      })),
  };
}

export function notesFor(talentId: string, idx: number | "all"): Note[] {
  return NOTES[talentId + ":" + idx] || [];
}

export function factMetaFor(talentId: string, idx: number) {
  return FACTMETA[talentId + ":" + idx] || {};
}
