import { REQ_TOKENS } from "../briefs-data";
import { COMPANIES } from "../data";
import { JOBS } from "../jobs-data";
import { PEOPLE, personOfJob, type Person } from "../people-data";
import { RESUMES } from "../resumes-data";
import { TALENTS, type Talent } from "../talents-data";

/**
 * 人岗匹配（设计稿 matchProfile + mgrFit + parseRange）。
 *
 * 不是打一个分了事：逐条比对 JD 要求并给出证据、算用人经理的偏好契合、
 * 比对薪酬带宽、把差距翻译成应对动作，最后给一句可直接发给客户的推荐语。
 */

/** 各决策人的口味词典 —— 命中即加分，触及减分项则扣分 */
const MGR_TOKENS: Record<string, { lineage: string[]; like: [string, string][]; dislike: [string, string][] }> = {
  p1: {
    lineage: ["云厂商", "芯片", "编译"],
    like: [
      ["编译", "编译器 / 底层背景"],
      ["架构", "系统架构经验"],
      ["Tech Lead", "带过技术团队"],
      ["负责人", "带过技术团队"],
      ["推理", "推理方向对口"],
      ["平台", "平台系统经验"],
    ],
    dislike: [
      ["标注", "偏执行类背景"],
      ["销售", "非技术背景"],
    ],
  },
  p2: {
    lineage: ["云厂商"],
    like: [
      ["平台", "大规模平台经验"],
      ["架构", "架构能力"],
      ["负责人", "带过小团队"],
      ["Tech Lead", "带过小团队"],
      ["调度", "调度系统经验"],
    ],
    dislike: [
      ["研究", "偏研究、缺线上经验"],
      ["工程师", "层级偏低，需确认能否带人"],
    ],
  },
  p3: {
    lineage: ["外资器械"],
    like: [
      ["注册", "注册事务对口"],
      ["III", "有 III 类经验"],
      ["经理", "可独立带项目"],
      ["总监", "层级匹配"],
    ],
    dislike: [
      ["CRO", "乙方背景，缺甲方取证主导"],
      ["主管", "层级偏低"],
    ],
  },
  p4: {
    lineage: ["互联网", "商业化"],
    like: [
      ["大客户", "大客户经验"],
      ["总监", "带过团队"],
      ["销售", "销售出身"],
      ["云厂商", "云厂商销售体系"],
      ["SaaS", "SaaS 背景"],
    ],
    dislike: [
      ["专员", "层级偏低"],
      ["中小", "客单价量级偏低"],
    ],
  },
};

const SENIORITY = ["工程师", "主管", "专员", "中小", "标注"];

export function mgrFit(p: Person | null, current: string, tid?: string): { score: number; reason: string } | null {
  if (!p) return null;
  const cfg = MGR_TOKENS[p.id!] || { lineage: [], like: [], dislike: [] };
  const t = tid ? TALENTS[tid] : null;

  let hay = current + " ";
  if (t) {
    hay += t.title + " " + t.company + " " + t.tags.join(" ") + " " + t.func + " ";
    if (RESUMES[tid!]) hay += RESUMES[tid!].res.map((r) => r.co + " " + r.role).join(" ");
  }

  const nowTitle = (t ? t.title : "") + " " + current;
  const senior = /Lead|负责人|总监|经理|专家|架构师|CTO|CRO/.test(nowTitle) || (t ? t.years >= 8 : false);

  let score = 62;
  const hits: string[] = [];
  const miss: string[] = [];

  cfg.like.forEach((k) => {
    if (hits.length < 3 && hay.includes(k[0])) {
      score += 9;
      hits.push(k[1]);
    }
  });

  cfg.dislike.forEach((k) => {
    const isSeniority = SENIORITY.includes(k[0]);
    const surface = isSeniority ? nowTitle : hay;
    if (isSeniority && senior) return;
    if (surface.includes(k[0]) && !hits.some((h) => h.includes(k[1]))) {
      score -= 13;
      miss.push(k[1]);
    }
  });

  const same = cfg.lineage.filter((k) => hay.includes(k));
  if (same.length) {
    score += 12;
    hits.unshift("与该经理同源（" + same[0] + "）");
  }
  if (t) score += Math.round((t.years - 8) * 1.2);
  score = Math.max(42, Math.min(96, Math.round(score)));

  const reason =
    hits.length && miss.length
      ? "命中 " + hits[0] + "，但 " + miss[0]
      : hits.length
        ? "命中偏好：" + hits.slice(0, 2).join("、")
        : miss.length
          ? "触及减分项：" + miss[0]
          : "无明显偏好命中，按硬性要求评估";

  return { score, reason };
}

/** 把 "60-90K × 16" / "110-130 万 / 年" 解析成万元区间 */
export function parseRange(s?: string): [number, number] | null {
  if (!s) return null;
  let m = s.match(/(\d+)\s*[-~]\s*(\d+)\s*K\s*[×x*]\s*(\d+)/);
  if (m) return [Math.round((+m[1] * +m[3]) / 10), Math.round((+m[2] * +m[3]) / 10)];
  m = s.match(/(\d+)\s*[-~]\s*(\d+)\s*万/);
  if (m) return [+m[1], +m[2]];
  m = s.match(/(\d+)\s*万/);
  if (m) return [+m[1], +m[1]];
  return null;
}

export interface MatchReq {
  req: string;
  verdict: "满足" | "待核实" | "不满足";
  token: string;
  evidence: string;
}

export function matchProfile(jid: string, tid: string) {
  const job = JOBS[jid];
  const t: Talent = TALENTS[tid];
  const rz = RESUMES[tid];
  const mgr = personOfJob(jid);
  const entry = (job.talents || []).find((x) => x.name === t.name);

  const hay = [
    t.title,
    t.company,
    t.func,
    t.tags.join(" "),
    (t.highlights || []).join(" "),
    rz ? rz.summary : "",
    rz
      ? rz.res.map((r) => r.role + " " + (r.stack || []).join(" ") + " " + (r.projects || []).join(" ")).join(" ")
      : "",
  ].join(" ");

  const evidenceFor = (tok: string) => {
    const pool = (t.highlights || []).concat(
      rz ? rz.res.flatMap((r) => (r.projects || []).concat((r.stack || []).join("、"))) : [],
    );
    return pool.find((x) => x.includes(tok)) || (rz ? rz.summary : t.title);
  };

  const reqs: MatchReq[] = job.reqs.map((r) => {
    const toks = REQ_TOKENS.filter((k) => r.includes(k));
    const hit = toks.find((k) => hay.includes(k));
    const yrs = r.match(/(\d+)\s*年以上/);
    if (yrs && t.years < +yrs[1]) {
      return {
        req: r,
        verdict: "不满足",
        token: hit || "",
        evidence:
          "年限 " +
          t.years +
          " 年 < 要求 " +
          yrs[1] +
          " 年" +
          (hit ? "；方向上有「" + hit + "」相关经验，可作为第二梯队人选" : ""),
      };
    }
    return {
      req: r,
      verdict: hit ? "满足" : "待核实",
      token: hit || "",
      evidence: hit ? evidenceFor(hit) : "候选人档案中暂无对应证据，需要在深访时确认",
    };
  });

  const mf = mgr ? mgrFit(mgr, t.title + " · " + t.company, tid) : null;
  const bars = entry
    ? entry.bars
    : ([
        ["技能", 80],
        ["行业", 76],
        ["层级", 74],
      ] as [string, number][]);
  const dims = bars.map(([label, value]) => ({ label, value }));
  if (mf) dims.push({ label: "经理偏好", value: mf.score });

  const total = entry ? entry.score : Math.round(dims.reduce((s, d) => s + d.value, 0) / dims.length);

  const jd = parseRange(job.salary);
  const want = parseRange(t.want);
  let payVerdict = "无法比对";
  let payNote = "该职位或候选人未给出可比对的数字";
  if (jd && want) {
    if (want[0] > jd[1]) {
      payVerdict = "超出带宽";
      payNote =
        "期望 " + want[0] + "-" + want[1] + " 万，JD 带宽约 " + jd[0] + "-" + jd[1] + " 万，需要先谈预算或调整层级";
    } else if (want[1] < jd[0]) {
      payVerdict = "低于带宽";
      payNote =
        "期望 " +
        want[0] +
        "-" +
        want[1] +
        " 万，低于 JD 带宽下限 " +
        jd[0] +
        " 万 —— 通常意味着层级低于岗位定位，需要复核；若人选本身够格，这是很有说服力的提薪空间";
    } else if (want[1] <= jd[1]) {
      payVerdict = "在带宽内";
      payNote = "期望 " + want[0] + "-" + want[1] + " 万，落在 JD 带宽 " + jd[0] + "-" + jd[1] + " 万之内";
    } else {
      payVerdict = "上限承压";
      payNote = "期望上限 " + want[1] + " 万超过 JD 上限 " + jd[1] + " 万，可争取但需用人方特批";
    }
  }

  const sat = reqs.filter((r) => r.verdict === "满足");
  const reasons: string[] = [];
  if (sat.length)
    reasons.push(
      "硬性要求命中 " +
        sat.length +
        "/" +
        reqs.length +
        " 条，其中「" +
        sat[0].token +
        "」有直接项目证据：" +
        sat[0].evidence,
    );
  if (mf && mf.score >= 78 && mgr) reasons.push("与用人经理 " + mgr.name + " 的口味吻合 —— " + mf.reason);
  if (t.intent === "高") reasons.push("流动意向高：" + t.intentNote + "，推动速度快");
  else
    reasons.push(
      "当前意向为「" + (t.intent === "中" ? "观望" : "被动") + "」：" + t.intentNote + "，需要用机会本身打动他",
    );

  const gaps = reqs
    .filter((r) => r.verdict !== "满足")
    .slice(0, 2)
    .map((r) => ({
      gap: (r.verdict === "不满足" ? "硬性不满足：" : "") + r.req,
      plan:
        r.verdict === "不满足"
          ? r.evidence + "。建议不作为首选提交，或与用人方确认年限是否可放宽"
          : "深访时定向追问，必要时用其他证据补足；若确实缺失，在推荐信中主动说明并给替代论据",
    }));
  if (payVerdict !== "在带宽内" && payVerdict !== "无法比对") gaps.push({ gap: "薪酬：" + payVerdict, plan: payNote });
  (t.risks || []).forEach((r) => gaps.push({ gap: r, plan: "推荐前与候选人对齐，避免流程后期反复" }));

  return {
    talentId: tid,
    jobId: jid,
    name: t.name,
    initial: t.initial,
    current: t.title + " · " + t.company,
    jobTitle: job.title,
    jobCompany: COMPANIES[job.co].name,
    total,
    dims,
    reqs,
    reasons,
    gaps,
    payVerdict,
    payNote,
    mgr,
    mgrReason: mf ? mf.reason : "",
    mgrScore: mf ? mf.score : null,
    tips: mgr ? mgr.tips : [],
    pitch:
      t.name +
      "，" +
      t.title +
      "（" +
      t.company +
      "），" +
      t.years +
      " 年经验。" +
      (sat.length
        ? "核心匹配点：" +
          sat
            .slice(0, 2)
            .map((s) => s.token)
            .join("、") +
          "。"
        : "") +
      (mgr
        ? "按 " + mgr.name + " 的口味，" + (mf && mf.score >= 78 ? "属于优先人选。" : "需要在推荐信里补强说明。")
        : ""),
  };
}

export type MatchVM = ReturnType<typeof matchProfile>;

/** 候选人姓名 → 人才 id（职位页的候选人卡片只带姓名） */
export function talentIdByName(name: string): string | undefined {
  return Object.keys(TALENTS).find((id) => TALENTS[id].name === name);
}

export { PEOPLE };
