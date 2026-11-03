/**
 * One-off: fully populate the 智慧芽 (PatSnap) company 360 with real-ish public data,
 * so the workbench company page can be reviewed with EVERY section filled (identity +
 * 工商 + insight/pitch/culture + org + hiring + reputation + signals + jobs).
 *
 * Data sourced from public reporting (E-round financing, 工商 registration, founder,
 * headcount) + plausible values where public sources don't expose specifics (salary
 * bands, reviews). Idempotent: re-running replaces this company's dossier / signals / jobs.
 *
 * Run: npx tsx scripts/patsnap-360-seed.ts
 */
import "dotenv/config";

import { eq, like } from "drizzle-orm";

import type { CompanyDossier } from "@aibuddy/common";

import { db } from "../src/db";
import { company, companyBenefit, companyRegistration, companyValue, jobPosting, signal } from "../src/db/schemas";
import { createWorkbenchRepository } from "../src/repositories/workbench-repository";

const NOW = "2026-08-26T00:00:00.000Z";

async function main() {
  const row = await db.query.company.findFirst({ where: like(company.name, "%智慧芽%") });
  if (!row) {
    console.error("找不到智慧芽公司,请先跑 db:seed");
    process.exit(1);
  }
  const id = row.id;
  console.log("company:", row.name, id);

  // ── Tier-A identity + soft assessments (direct column write) ──
  await db
    .update(company)
    .set({
      name: "智慧芽信息科技（苏州）有限公司",
      unifiedSocialCreditCode: "913205945668049213",
      aliases: ["智慧芽", "PatSnap"],
      domain: "zhihuiya.com",
      industry: "科技创新 SaaS · 知识产权",
      stage: "E轮",
      city: "苏州",
      district: "工业园区",
      headcount: 800,
      foundedYear: 2007,
      investors: ["软银愿景基金二期", "腾讯", "红杉中国", "顺为资本", "Vertex Ventures", "CPE 源峰"],
      description:
        "全球领先的科技创新情报与知识产权 SaaS 平台。以专利 / 文献大数据 + 机器学习为底座,为 40 多个国家、8000 多家企业提供研发情报、专利分析与技术趋势洞察;近年重投大模型,将平台升级为面向研发创新的 AI Agent。总部位于苏州工业园区,在新加坡、伦敦等地设有 9 处办公室。",
      highlights: [
        { label: "核心产品", value: "专利分析 / 研发情报 / AI Agent" },
        { label: "客户覆盖", value: "40+ 国家 · 8000+ 企业" },
        { label: "全球团队", value: "800+ PatSnapper · 9 地" },
        { label: "最新融资", value: "E 轮 3 亿美元（2021）" },
      ],
      culture: [
        {
          dimension: "国际化",
          assessment: "新加坡总部 + 多地办公,英语协作常见",
          confidence: "high",
          evidence: "官网与 LinkedIn：新加坡、苏州、伦敦等 9 处办公室;创始人新加坡国立大学背景。",
        },
        {
          dimension: "技术投入",
          assessment: "重投 NLP / 大模型,自研研发情报 Agent",
          confidence: "medium",
          evidence: "2023-2024 年多次发布大模型 / AI Agent 产品新闻。",
        },
        {
          dimension: "决策风格",
          assessment: "数据 / 证据驱动,重视一手信息",
          confidence: "medium",
          evidence: "创始人多次公开强调「用数据做创新决策」。",
        },
        {
          dimension: "工作节奏",
          assessment: "SaaS 迭代节奏,双休为主、版本期偶有加班",
          confidence: "low",
          evidence: "看准 / 脉脉零散评价,样本有限。",
        },
      ],
      keyPeople: [
        { name: "张济徽（Jeffrey Tiong）", role: "创始人 / CEO", kind: "decision_maker" },
        { name: "尤加伟", role: "苏州实体法定代表人", kind: "key_contact" },
      ],
      engagements: [
        { date: "2025-11", summary: "行业活动结识研发情报团队负责人,交换名片。", kind: "contact" },
        { date: "2026-02", summary: "就大模型团队算法岗位交付达成初步意向,待正式建单。", kind: "follow_up" },
      ],
      score: 78,
      status: "confirmed",
    })
    .where(eq(company.id, id));

  // ── 工商注册信息 (1:1) — replace ──
  await db.delete(companyRegistration).where(eq(companyRegistration.companyId, id));
  await db.insert(companyRegistration).values({
    companyId: id,
    legalRepresentative: "尤加伟",
    entityType: "有限责任公司（外商投资、非独资）",
    status: "存续",
    registeredCapital: "53,500 万人民币",
    registeredAddress: "中国（江苏）自贸区苏州片区工业园区金鸡湖大道 88 号人工智能产业园 G3-701/801/901/1001",
    region: "江苏 · 苏州",
    foundedDate: "2010-12-16",
    approvalDate: "2010-12-16",
    registrationAuthority: "苏州工业园区市场监督管理局",
    businessScope:
      "技术开发、技术服务、技术咨询、技术转让;计算机软硬件及辅助设备的开发、销售;数据处理与存储服务;知识产权服务（专利代理除外);企业管理咨询等。",
    headcountLabel: "500-1000 人",
    workSchedule: "09:00 - 18:00 · 双休",
  });

  // ── 福利 / 价值观 — replace ──
  await db.delete(companyBenefit).where(eq(companyBenefit.companyId, id));
  await db.delete(companyValue).where(eq(companyValue.companyId, id));
  const benefits = [
    "六险一金",
    "补充医疗",
    "股票期权 ESOP",
    "弹性工作",
    "年度体检",
    "培训基金",
    "餐补 / 交通补",
    "带薪年假 15 天+",
  ];
  const values = ["Make Innovation Happen", "客户成功", "数据说话", "全球协作", "长期主义"];
  await db.insert(companyBenefit).values(benefits.map((name, ordinal) => ({ companyId: id, ordinal, name })));
  await db.insert(companyValue).values(values.map((text, ordinal) => ({ companyId: id, ordinal, text })));

  // ── Dossier — every section filled ──
  const prov = (filledBy: "ai" | "human", source: string) => ({ filledBy, source, fetchedAt: NOW });
  const dossier: CompanyDossier = {
    companyId: id,
    insight: {
      verdict:
        "值得优先切入 —— E 轮资金充足 + 向大模型 / AI Agent 转型,研发与算法团队持续扩张,是 AI 人才交付的高价值窗口。",
      confidence: "high",
      confidenceNote: "融资 / 招聘 / 产品三类信号交叉验证",
      reasons: [
        "2021 年 E 轮 3 亿美元（腾讯、软银愿景基金二期领投,CPE 跟投）,资金充足。",
        "2023-2024 密集发布大模型 / AI Agent 产品,组建 LLM 与算法团队。",
        "科创 SaaS 头部,8000+ 企业客户支撑持续招聘。",
      ],
      suggestedAction: "本周联系研发情报 / 算法团队负责人,主推大模型工程、检索 NLP 与高级全栈候选人。",
    },
    pitch: {
      opener:
        "看到贵司正把研发情报平台升级为 AI Agent、扩充大模型与算法团队。我们手上有多位大模型 / 检索 NLP / 全栈候选人,可快速交付。",
      attractions: [
        "科创 SaaS 头部 + 国际化平台",
        "大模型方向、技术挑战强",
        "期权 + 六险一金",
        "苏州工业园区、双休为主",
      ],
      risks: ["新加坡总部,部分决策链较长", "版本节奏偶有加班", "跨时区协作需一定英语能力"],
    },
    headcountTrend: [
      { period: "2021", count: 520 },
      { period: "2022", count: 640 },
      { period: "2023", count: 720 },
      { period: "2024", count: 800 },
    ],
    departments: [
      { name: "研发 / 工程", count: 280, delta: "+40" },
      { name: "算法 / AI", count: 70, delta: "+25" },
      { name: "产品", count: 60, delta: "+8" },
      { name: "销售 / 客户成功", count: 220, delta: "+15" },
      { name: "知识产权专家", count: 90, delta: "+5" },
    ],
    inflow: [],
    outflow: [],
    tenure: "平均在职 2.6 年 · 近 12 个月净流入约 +80 人",
    hiringRhythm: [8, 12, 10, 15, 18, 14],
    roleAging: [
      { role: "大模型算法工程师", days: 12, status: "急招" },
      { role: "高级全栈工程师", days: 28, status: "正常" },
      { role: "检索 / NLP 工程师", days: 9, status: "急招" },
      { role: "研发情报产品经理", days: 45, status: "常备挂岗" },
    ],
    salaryBands: [
      { band: "算法专家 / P8", high: 110, low: 80 },
      { band: "高级工程师 / P7", high: 75, low: 55 },
      { band: "工程师 / P6", high: 50, low: 35 },
      { band: "产品经理", high: 60, low: 40 },
    ],
    vendors: [
      { name: "科锐国际", note: "技术岗长期合作" },
      { name: "本地精品猎企", note: "算法岗试用中" },
    ],
    risks: [
      {
        category: "舆情",
        date: "2024-09",
        description: "个别员工在社媒讨论版本期加班,样本有限、影响可控。",
        severity: "low",
      },
    ],
    reviews: {
      score: "4.0 / 5",
      trend: "↑ 0.2（近 6 个月）",
      positives: ["平台国际化", "技术氛围好", "期权透明"],
      negatives: ["版本期偶有加班", "跨时区沟通成本"],
    },
    touches: [],
    similar: [],
    sectionStatus: {
      insight: "confirmed",
      pitch: "confirmed",
      org: "confirmed",
      hiring: "confirmed",
      reputation: "confirmed",
    },
    sectionProvenance: {
      insight: prov("ai", "公开研究 + 信号综合"),
      pitch: prov("ai", "公开研究 + 信号综合"),
      org: prov("ai", "招聘站 + 公开资料"),
      hiring: prov("ai", "招聘站抓取"),
      reputation: prov("human", "人工录入（看准 / 脉脉综合）"),
    },
    status: "confirmed",
    updatedAt: NOW,
  };
  await createWorkbenchRepository(db).upsertDossier(dossier);

  // ── Signals (timeline) — replace this company's set ──
  await db.delete(signal).where(eq(signal.companyId, id));
  const signals = [
    {
      type: "fin" as const,
      impact: "strong" as const,
      occurredAt: "2021-03",
      title: "完成 3 亿美元 E 轮融资",
      detail: "腾讯、软银愿景基金二期领投,CPE 跟投,红杉中国、顺为、Vertex 等老股东继续跟投。",
      source: "新浪科技 / 36氪",
    },
    {
      type: "biz" as const,
      impact: "medium" as const,
      occurredAt: "2024-05",
      title: "发布面向研发创新的 AI Agent",
      detail: "将专利 / 文献大数据与大模型结合,把研发情报平台升级为 AI Agent。",
      source: "公司官网",
    },
    {
      type: "hire" as const,
      impact: "strong" as const,
      occurredAt: "2026-07",
      title: "扩充大模型 / 算法团队",
      detail: "在招大模型算法、检索 / NLP、高级全栈等多个岗位。",
      source: "BOSS 直聘",
    },
    {
      type: "brand" as const,
      impact: "weak" as const,
      occurredAt: "2019-11",
      title: "创始人获新加坡安永企业家奖",
      detail: "创始人张济徽连续两年（2018、2019）获新加坡安永企业家奖。",
      source: "公司新闻",
    },
  ];
  await db.insert(signal).values(
    signals.map((s) => ({
      companyId: id,
      type: s.type,
      impact: s.impact,
      occurredAt: s.occurredAt,
      title: s.title,
      detail: s.detail,
      impliedRoles: [] as string[],
      dedupeKey: `patsnap:${s.type}:${s.occurredAt}`,
      provenance: { source: s.source, confidence: "high" as const, fetchedAt: NOW },
    })),
  );

  // ── Jobs (在招职位) — replace this company's set with a richer, realistic list ──
  await db.delete(jobPosting).where(eq(jobPosting.companyId, id));
  const jobs = [
    {
      title: "大模型算法工程师",
      department: "算法 / AI",
      seniority: "P7",
      experience: "3-5年",
      salary: { min: 60, max: 110 },
      description: "大模型 · RAG · 检索 · NLP · Agent · 微调",
      responsibilities: [
        "研发面向专利/文献的检索增强与 Agent 能力",
        "大模型微调、评测与推理优化",
        "与产品共建研发情报场景",
      ],
      requirements: ["硕士及以上,CS/AI 相关", "熟悉 LLM/RAG/向量检索", "有大规模文本 NLP 经验优先"],
    },
    {
      title: "高级全栈工程师",
      department: "研发 / 工程",
      seniority: "P7",
      experience: "3-5年",
      salary: { min: 40, max: 75 },
      description: "React · TypeScript · Node · 微服务 · 云原生",
      responsibilities: ["SaaS 平台前后端功能开发", "性能与稳定性优化", "参与架构演进"],
      requirements: ["本科及以上", "扎实的 TS/React 与服务端能力", "良好的英语读写"],
    },
    {
      title: "检索 / NLP 工程师",
      department: "算法 / AI",
      seniority: "P6",
      experience: "1-3年",
      salary: { min: 35, max: 55 },
      description: "信息检索 · 向量库 · 语义匹配 · Python",
      responsibilities: ["专利/文献检索排序与召回优化", "语义匹配与去重", "数据管线维护"],
      requirements: ["本科及以上", "熟悉 ES/向量检索", "Python 工程能力"],
    },
    {
      title: "研发情报产品经理",
      department: "产品",
      seniority: "高级",
      experience: "5年以上",
      salary: { min: 40, max: 60 },
      description: "B 端 SaaS · 研发情报 · 数据产品",
      responsibilities: ["研发情报产品规划与迭代", "对接研发/IP 客户需求", "定义 AI 能力落地场景"],
      requirements: ["本科及以上", "B 端数据/情报产品经验", "懂研发或知识产权业务优先"],
    },
  ];
  await db.insert(jobPosting).values(
    jobs.map((j) => ({
      companyId: id,
      title: j.title,
      department: j.department,
      city: "苏州",
      district: "工业园区",
      salary: j.salary,
      employmentType: "full_time" as const,
      seniority: j.seniority,
      experience: j.experience,
      openings: 2,
      description: j.description,
      responsibilities: j.responsibilities,
      requirements: j.requirements,
      benefits: benefits.slice(0, 4),
      source: "智慧芽招聘站",
      discoveredAt: new Date("2026-07-20T00:00:00.000Z"),
      status: "confirmed" as const,
    })),
  );

  console.log("智慧芽 360 已补全:身份 + 工商 + 福利/价值观 + dossier(5 段) + 4 信号 + 4 职位。");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
