import { extraFor } from "./company-extra";
import { COMPANIES } from "./data";
import { JOBS } from "./jobs-data";
import { personOfJob } from "./people-data";

/**
 * 面试攻略（设计稿 BRIEFS + briefFor）。
 *
 * j1-j3 是做过深度拆解的岗位；其余岗位由 briefFor() 用 JD 原文 + 决策人
 * 偏好画像推算，并显式标注「推算」，提示首访后回填真实轮次与考点。
 */

export interface Competency {
  name: string;
  w: number;
  src: string;
  probe: string;
  good: string;
  bad: string;
}

export interface BriefRound {
  n: string;
  who: string;
  focus: string;
  qs: string[];
  bar: string;
}

export interface Brief {
  verdict: string;
  competencies: Competency[];
  rounds: BriefRound[];
  screenIn: string[];
  screenOut: string[];
  keywords: string[];
  boolean: string;
  traps: { trap: string; prevent: string }[];
  personas: { ideal: string; ok: string; no: string };
  sourcing: string[];
}

export const REQ_TOKENS = [
  "分布式",
  "Rust",
  "C++",
  "CUDA",
  "GPU",
  "推理",
  "编译",
  "调度",
  "运行时",
  "私有化",
  "可观测",
  "Kubernetes",
  "Go",
  "平台",
  "III 类",
  "II 类",
  "注册",
  "创新",
  "NMPA",
  "FDA",
  "法规",
  "临床",
  "取证",
  "检测",
  "医学",
  "大客户",
  "SaaS",
  "云",
  "ToB",
  "销售",
  "团队",
  "提成",
  "出差",
  "英文",
  "架构",
  "算法",
  "多模态",
  "影像",
  "GMP",
  "质量",
];

export const BRIEFS: Record<string, Brief> = {
  j1: {
    verdict:
      "这个岗位表面招「推理引擎架构师」，实际筛的是「能独立判断技术取舍、并扛住线上长任务稳定性的人」。技术栈是门槛，判断力才是决胜项。",
    competencies: [
      {
        name: "系统取舍判断力",
        w: 95,
        src: "沈某某 12 次面试反馈：反复追问「为什么不选另一条路」",
        probe: "请他讲一个当初有两条技术路线、最后选了其中一条的决策，以及事后回看对不对",
        good: "能说出被否掉的方案、当时的约束条件、以及事后复盘的偏差",
        bad: "只讲最终架构有多好，说不出替代方案和代价",
      },
      {
        name: "个人贡献可量化",
        w: 92,
        src: "历史拒绝原因第一位：个人贡献说不清",
        probe: "这个系统里哪几个模块是你自己写的？哪个数字是你直接改动带来的？",
        good: "能定位到模块级，并给出可验证的数字（成本、延迟、故障率）",
        bad: "频繁使用「我们团队」，追问到个人就模糊",
      },
      {
        name: "线上长任务稳定性经验",
        w: 88,
        src: "JD 语料 + 廖某某关注点：事故复盘与 on-call",
        probe: "讲一次线上长任务卡死或雪崩的事故，你怎么定位、怎么止血、后来怎么防",
        good: "有完整的定位链路、止血动作与长期改造，能说出监控指标",
        bad: "只做过离线任务，或事故都由 SRE 处理",
      },
      {
        name: "底层与性能功底",
        w: 84,
        src: "近 60 个 JD 中 72% 要求分布式或编译器经验",
        probe: "GPU 显存复用或算子融合方面做过什么？收益多少？",
        good: "能讲到具体优化手段与量化收益",
        bad: "只会调用框架、没碰过底层",
      },
      {
        name: "团队与协作意愿",
        w: 76,
        src: "廖某某：团队 3-8 人，拒绝纯 IC；on-call 是硬门槛",
        probe: "愿不愿意带 3-8 人？能不能接受轮值 on-call？",
        good: "明确接受轮值，且带过小团队有具体带人案例",
        bad: "明确拒绝轮值，或只想做纯个人贡献者",
      },
    ],
    rounds: [
      {
        n: "第 1 轮",
        who: "廖某某（基础设施负责人）",
        focus: "工程落地与协作",
        qs: ["最近一次线上事故的完整复盘", "带过几个人、怎么分工", "能否接受 on-call 轮值"],
        bar: "有真实一线经历，接受轮值",
      },
      {
        n: "第 2 轮",
        who: "团队资深工程师",
        focus: "系统设计与编码",
        qs: ["设计一个支持千级并发长任务的调度器", "显存复用方案怎么做", "失败重试与幂等怎么保证"],
        bar: "设计完整、能自己发现瓶颈",
      },
      {
        n: "第 3 轮",
        who: "沈某某（CTO）",
        focus: "技术判断与文化匹配",
        qs: ["讲一个你做错的技术决策", "为什么不选另一条路", "你怎么看 RFC 全员可评论这件事"],
        bar: "能被挑战、能承认失误、判断有逻辑",
      },
    ],
    screenIn: [
      "8 年以上系统方向，3 年以上分布式架构",
      "Rust 或 C++ 精通，有 CUDA / GPU 调度实践",
      "有从 0 到 1 的在线系统经验",
      "接受 on-call 轮值",
    ],
    screenOut: [
      "纯离线数据处理或纯算法研究背景",
      "明确拒绝轮值或带团队",
      "上一段任职不足 1 年且原因说不清",
      "开口先谈职级与汇报线",
    ],
    keywords: ["推理引擎", "调度器", "运行时", "显存", "算子融合", "编译器", "Rust", "CUDA", "千卡", "私有化"],
    boolean:
      "(推理引擎 OR 推理平台 OR 运行时 OR 调度器) AND (Rust OR C++ OR CUDA) AND (架构师 OR Tech Lead OR 负责人) NOT (实习 OR 应届)",
    traps: [
      { trap: "候选人把成绩全归给团队", prevent: "初筛就要求他给出模块级的个人产出，写进推荐信第一段" },
      { trap: "面试时先问职级和汇报线", prevent: "提前告知：技术聊透了，职级和包由我们来谈" },
      { trap: "on-call 到终面才暴露", prevent: "首轮电话就确认，不接受的直接不推" },
    ],
    personas: {
      ideal: "某头部大模型公司或云厂商的推理 / 调度方向 Tech Lead，8-12 年，带 5-15 人，有一次从 0 到 1",
      ok: "芯片公司编译器负责人或云厂商平台架构师，方向可迁移，需要补一段在线稳定性论证",
      no: "6 年以下的 IC、纯研究背景、只做过业务后端",
    },
    sourcing: [
      "某头部大模型公司（人才流入第一位，18 人）",
      "云厂商 AI 平台（14 人）",
      "芯片公司软件栈（9 人）",
      "拓意云图（收缩中，7 人可接触）",
    ],
  },
  j2: {
    verdict:
      "这个岗位筛的不是「懂法规」，而是「能独立把一个 III 类证从零推到批」。吴某某本人是外资体系出身，流程规范度是隐性门槛。",
    competencies: [
      {
        name: "III 类独立取证经验",
        w: 96,
        src: "JD 语料 + 内线简历（郭某某：注册团队从 6 人扩到 14 人）",
        probe: "你独立主导过几个 III 类项目？每个的申报时间线是怎样的？",
        good: "能说出项目名、递交与取证月份、卡点在哪一步",
        bad: "只参与过资料撰写，没主导过节点推进",
      },
      {
        name: "创新通道 / 绿色通道熟悉度",
        w: 88,
        src: "二代机已进入创新医疗器械特别审查程序",
        probe: "有没有走过创新通道？和常规路径的差别在哪？",
        good: "清楚创新通道的申报材料差异与沟通节奏",
        bad: "只听说过，没实操",
      },
      {
        name: "药监与检测机构对接",
        w: 84,
        src: "内线简历：与省药监、检测机构有直接工作关系",
        probe: "和省药监、检测机构打交道时，最难推的是哪一环？",
        good: "能说出具体沟通场景和推进方式",
        bad: "全靠第三方代理，自己没直接对接过",
      },
      {
        name: "流程规范意识",
        w: 80,
        src: "吴某某外资出身；团队 14 人中 8 人外资背景",
        probe: "你上一家的注册变更管理是怎么做的？文档体系什么样？",
        good: "能讲清体系化的文档与变更流程",
        bad: "描述随意、依赖个人经验而非体系",
      },
      {
        name: "苏州长期落地意愿",
        w: 75,
        src: "历史流程中止原因：候选人要求远程",
        probe: "苏州工业园区长期驻场，家庭安排上没问题吧？",
        good: "本地或明确愿意长期落地",
        bad: "想远程或只接受短期外派",
      },
    ],
    rounds: [
      {
        n: "第 1 轮",
        who: "吴某某（注册事务总监）",
        focus: "专业深度",
        qs: ["III 类项目的完整时间线", "创新通道差异", "一个被退审的案例怎么处理"],
        bar: "专业问答无硬伤，能说到月份级细节",
      },
      {
        n: "第 2 轮",
        who: "HR",
        focus: "稳定性与驻场",
        qs: ["职业规划", "为什么离开外资体系", "苏州长期落地安排"],
        bar: "离职动机合理，驻场没问题",
      },
      {
        n: "第 3 轮",
        who: "COO",
        focus: "跨部门协作与抗压",
        qs: ["取证期和研发、临床怎么配合", "加班节奏能否接受"],
        bar: "能接受取证期高压节奏",
      },
    ],
    screenIn: [
      "5 年以上 III 类注册，独立主导过 ≥2 个取证项目",
      "熟悉 NMPA 法规体系",
      "苏州本地或愿长期驻场",
      "医学 / 生物医学工程背景",
    ],
    screenOut: ["近三年只做过 II 类", "纯 CRO 乙方、无甲方主导经验", "要求远程或不接受苏州", "无法说清项目节点时间"],
    keywords: ["III 类", "注册事务", "创新医疗器械", "特别审查", "NMPA", "注册变更", "检测机构", "取证"],
    boolean:
      "(注册事务 OR 法规事务 OR RA) AND (III 类 OR 三类) AND (取证 OR 申报 OR 注册证) AND (苏州 OR 上海 OR 无锡)",
    traps: [
      { trap: "II 类经验被包装成 III 类", prevent: "初筛要求逐个项目给出产品分类与注册证号年份" },
      { trap: "远程 / 外派诉求到终面才谈", prevent: "首轮就问驻场，不满足直接不推" },
      { trap: "低估取证期加班强度", prevent: "提前用内线情报说明真实节奏，避免入职后流失" },
    ],
    personas: {
      ideal: "外资器械厂商注册经理，7-10 年，独立取证 ≥2 个 III 类，其中含创新通道，苏州本地",
      ok: "本土头部器械注册主管，III 类参与深度够但主导偏少，可用薪资空间说服",
      no: "CRO 纯乙方、只做 II 类、不接受驻场",
    },
    sourcing: [
      "外资器械厂商（人才流入第一位，22 人）",
      "本地器械厂商（15 人）",
      "CRO / 检测机构（8 人，需甄别主导经验）",
    ],
  },
  j3: {
    verdict:
      "新任 CRO 在组自己的班底，这个岗位筛的是「能立刻扛指标、且自带可复用客户资源的人」。业绩数字讲不清，一轮就结束。",
    competencies: [
      {
        name: "业绩数字可验证",
        w: 94,
        src: "郑某某：先看数字，其他之后再说",
        probe: "过去三年每年的指标是多少、达成率多少、最大一单多大？",
        good: "能报出年度指标、达成率、Top 客户与单笔金额",
        bad: "只说「超额完成」，给不出具体数字",
      },
      {
        name: "可复用客户资源",
        w: 88,
        src: "公司客群结构：零售、互联网、地产",
        probe: "哪些客户的决策人你现在还能约到？",
        good: "能点名到具体角色，并说明关系深度",
        bad: "只有公司层面的合作记录，个人关系薄",
      },
      {
        name: "团队搭建能力",
        w: 82,
        src: "销售条线 54 人正在重组",
        probe: "上一次从 0 招了几个人？留存怎么样？",
        good: "招过 5 人以上并有留存数据",
        bad: "只做过个人 quota",
      },
      {
        name: "强考核适配度",
        w: 78,
        src: "季度考核 + 提成阶梯，底薪弹性小",
        probe: "能接受季度考核和提成为主的结构吗？",
        good: "过往就在强考核体系里，主动谈提成方案",
        bad: "更在意底薪与稳定性",
      },
    ],
    rounds: [
      {
        n: "第 1 轮",
        who: "郑某某（CRO）",
        focus: "业绩与资源",
        qs: ["三年指标与达成率", "最大一单怎么打下来的", "现在能约到哪些决策人"],
        bar: "数字清楚、资源可验证",
      },
      {
        n: "第 2 轮",
        who: "CEO",
        focus: "文化与稳定性",
        qs: ["为什么选早期公司", "对 Agent 行业的判断"],
        bar: "动机成立，能接受早期不确定性",
      },
    ],
    screenIn: [
      "8 年以上 ToB 大客户销售",
      "带过 5 人以上团队",
      "零售 / 互联网 / 地产行业资源",
      "接受季度考核与提成结构",
    ],
    screenOut: ["只做过中小客户或渠道分销", "无法提供可验证的业绩数字", "对提成为主的结构犹豫"],
    keywords: ["大客户", "解决方案销售", "年度指标", "团队管理", "SaaS", "云", "ToB"],
    boolean: "(大客户 OR KA OR 战略客户) AND (总监 OR 负责人) AND (SaaS OR 云 OR PaaS OR 企业服务) NOT (渠道代理)",
    traps: [
      { trap: "提成方案没谈清就推人", prevent: "先向郑确认提成阶梯要点，再启动人选沟通" },
      { trap: "窗口期错过", prevent: "新 CRO 组班底窗口约 60 天，两周内必须提交首批人选" },
    ],
    personas: {
      ideal: "云厂商或头部 SaaS 的区域 / 行业销售总监，10-13 年，带 5-10 人，年度指标 5000 万以上",
      ok: "中型 SaaS 销售负责人，资源匹配但客单价量级低一档，需要论证可上探",
      no: "渠道分销背景、无团队管理、业绩说不清",
    },
    sourcing: ["云厂商销售体系（20 人）", "头部 SaaS 公司（13 人）", "互联网大厂行业销售（11 人）"],
  },
};

const GOOD = [
  "能给出具体项目名、时间节点与可量化结果",
  "能说清自己当时的判断依据，而不是复述流程",
  "举得出一个失败或返工的例子，并说明后来怎么改",
  "能主动区分「团队做的」和「我做的」",
];

const BAD = [
  "只描述职责范围，问不出个人产出",
  "关键词都对，追问细节就转向泛泛而谈",
  "全是顺利的故事，没有任何取舍与代价",
  "把成绩归给团队，个人角色始终模糊",
];

/** 没有深度拆解的岗位：由 JD + 决策人偏好推算一份可用的攻略 */
export function briefFor(jid: string): { b: Brief; inferred: boolean } {
  if (BRIEFS[jid]) return { b: BRIEFS[jid], inferred: false };

  const job = JOBS[jid];
  const mgr = personOfJob(jid);
  const co = COMPANIES[job.co];

  const comps: Competency[] = (mgr ? mgr.prefs : []).map((p, i) => ({
    name: p.dim,
    w: p.w,
    src: "依据 " + p.src,
    probe: "请候选人举一个具体例子说明：" + p.pref,
    good: GOOD[i % GOOD.length],
    bad: BAD[i % BAD.length],
  }));

  const reqComps: Competency[] = job.reqs.slice(0, mgr ? 2 : 4).map((r, i) => ({
    name: "JD 硬性要求 " + (i + 1),
    w: 88 - i * 6,
    src: "JD 原文",
    probe: "对照要求逐条核实：" + r,
    good: GOOD[(i + 2) % GOOD.length],
    bad: BAD[(i + 2) % BAD.length],
  }));

  const inflow = (extraFor(job.co, co).inflow || []).map((f) => f[0] + "（人才流入 " + f[1] + " 人）");
  const hitTokens = REQ_TOKENS.filter((k) => job.reqs.join(" ").includes(k));

  return {
    inferred: true,
    b: {
      verdict: mgr
        ? "该岗位尚未做过深度拆解。下面的考察点由 JD 原文与" +
          mgr.name +
          "（" +
          mgr.role +
          "）的用人偏好画像推算，建议首次面试后回填真实轮次与考点。"
        : "该岗位尚未做过深度拆解，且" +
          co.name +
          "的「" +
          job.dept +
          "」线还没有决策人画像 —— 下面只列出 JD 本身能推出的考察点。建议先摸清用人经理是谁，再补齐针对性的初筛口径。",
      competencies: comps.concat(reqComps),
      rounds: mgr
        ? [
            {
              n: "已知流程",
              who: mgr.name + "（" + mgr.role + "）",
              focus: mgr.style.mode,
              qs: ["轮次内的具体问题尚未采集，建议首次面试后向候选人复盘收集"],
              bar: mgr.style.rounds + " · " + mgr.style.speed,
            },
          ]
        : [],
      screenIn: job.reqs,
      screenOut: mgr ? mgr.redlines : ["尚未掌握该岗位的隐性淘汰项，首轮沟通时需向客户确认硬门槛"],
      keywords: hitTokens,
      boolean:
        "(" + job.title.replace(/（.*?）/g, "") + ") AND (" + (hitTokens.slice(0, 3).join(" OR ") || co.industry) + ")",
      traps: mgr
        ? mgr.reject.map((r) => ({
            trap: "历史被拒原因：" + r[0] + "（" + r[1] + " 次）",
            prevent: "初筛阶段针对该点定向核实",
          }))
        : [],
      personas: {
        ideal:
          "对照 JD 硬性要求全部满足，优先来自 " +
          (inflow[0] ? inflow[0].split("（")[0] : co.industry + " 同业") +
          " 一类的公司",
        ok: "硬性要求满足 2/3，其余可用其他证据补足，需在推荐信中主动说明",
        no:
          "年限或核心方向不满足 JD 硬性门槛" + (mgr && mgr.redlines[0] ? "；或触及决策人雷区：" + mgr.redlines[0] : ""),
      },
      sourcing: inflow.length ? inflow : ["该企业尚无人才流动样本，建议先补齐相关人才入库"],
    },
  };
}
