import type { DataStatus, DossierSection } from "@aibuddy/common";

import { extraFor, type CompanyExtra } from "../company-extra";
import { COMPANIES, SIG, type Company, type SigKey } from "../data";
import { jobIdByTitle, JOBS, jobsOfCompany } from "../jobs-data";
import { SIG_SOLID, SIG_TONE } from "../styles";

const BADGE = "rounded-full px-[7px] py-0.5 text-2xs font-medium";
const LEVEL_TONE: Record<string, string> = {
  高: "text-destructive bg-destructive/10",
  中: "text-warning bg-warning/10",
  低: "text-muted-foreground bg-muted",
};

/**
 * 企业 360 的全部派生数据。`companiesById` 默认走 mock 常量（旧链接兜底）；接后端
 * 时页面传入拉取并适配后的 map，`focusExtra` 传入该企业的 dossier 适配结果。
 */
export function companyVM(
  id: string,
  companiesById: Record<string, Company> = COMPANIES,
  focusExtra?: CompanyExtra,
  sectionStatus?: Partial<Record<DossierSection, DataStatus>>,
) {
  const co = companiesById[id] ? id : Object.keys(companiesById)[0];
  const c = companiesById[co];
  const ex = focusExtra ?? extraFor(co, c);

  // 集团结构：子公司（parent 指向本页）与兄弟主体（同一 parent，排除自己）
  const relNode = (k: string) => ({
    id: k,
    name: companiesById[k].name,
    initial: companiesById[k].initial,
    scope: companiesById[k].scope ?? null,
    status: companiesById[k].history[0]?.tag ?? "新客",
  });
  const children = Object.keys(companiesById).filter((k) => companiesById[k].parent?.id === co);
  const siblings = c.parent?.id
    ? Object.keys(companiesById).filter((k) => k !== co && companiesById[k].parent?.id === c.parent!.id)
    : [];

  // 空数组（真实企业待补齐）时兜底为 1，避免 Math.max() → -Infinity / 后续 NaN
  const hcMax = Math.max(1, ...ex.headcount.map((h) => h[1]));
  const rhyMax = Math.max(1, ...ex.rhythm);
  const flowMax = Math.max(1, ...ex.inflow.concat(ex.outflow).map((f) => f[1]));
  const salMax = Math.max(1, ...ex.salary.map((s) => Math.max(s[1], s[2])));

  return {
    id: co,
    name: c.name,
    initial: c.initial,
    // Per-section enrichment lifecycle (from the backend dossier); undefined for
    // mock-only companies. Drives the deep tabs' status banners (org/hiring/reputation).
    sectionStatus,
    industry: c.industry,
    stage: c.stage,
    desc: c.desc,
    city: c.city,
    size: c.size,
    founded: c.founded,
    investors: c.investors,

    parent: c.parent ?? null,
    relationToParent: c.relationToParent ?? null,
    scope: c.scope ?? null,
    hasParent: Boolean(c.parent),

    // 企业关系 tab —— 仅当处于集团结构中（有母公司或有子公司）才出现
    hasRelations: Boolean(c.parent) || children.length > 0,
    relations: {
      parent: c.parent ?? null,
      self: { id: co, name: c.name, initial: c.initial, scope: c.scope ?? null },
      siblings: siblings.map(relNode),
      children: children.map(relNode),
    },

    kpis: [
      { label: "商机分", value: c.score == null ? "待评分" : String(c.score) },
      { label: "近 90 天信号", value: c.timeline.length + " 条" },
      { label: "在招职位", value: c.profile[4] ? c.profile[4][1] : "—" },
      { label: "合作历史", value: c.history[0]?.tag ?? "—" },
    ],
    timelineHint: "自动聚合官网、公众号、招聘平台、公告与舆情",
    profile: c.profile.map(([label, value]) => ({ label, value })),
    culture: c.culture,

    people: c.people.map((p) => ({
      ...p,
      tagClass: `${BADGE} ${p.tag === "决策人" ? "text-primary bg-primary/10" : "text-muted-foreground bg-muted"}`,
    })),

    history: c.history.map((h) => ({
      ...h,
      tagClass: `${BADGE} ${h.tag === "风险" ? "text-destructive bg-destructive/10" : "text-muted-foreground bg-muted"}`,
    })),

    timeline: c.timeline.map((t) => ({
      date: t.date,
      type: SIG[t.type].n,
      source: t.source,
      title: t.title,
      body: t.body,
      url: t.url,
      impact: "影响 " + t.impact,
      badgeClass: `rounded-full px-2 py-0.5 text-xs font-medium ${SIG_TONE[t.type]}`,
      impactReverse: t.impact === "反向",
      dotClass: SIG_SOLID[t.type],
      jobs: t.jobs.map((n) => ({ name: n, id: jobIdByTitle(n) })),
    })),

    jobs: jobsOfCompany(co)
      .slice(0, 5)
      .map((k) => ({
        id: k,
        title: JOBS[k].title,
        meta: JOBS[k].dept + " · " + JOBS[k].salary + " · " + JOBS[k].loc,
        fit: JOBS[k].fit,
      })),

    verdict: ex.insight.verdict,
    confidence: ex.insight.confidence,
    action: ex.insight.action,
    why: ex.insight.why.map((text, i) => ({ n: String(i + 1), text })),
    opener: ex.pitch.opener,
    attract: ex.pitch.attract,
    pitchRisk: ex.pitch.risk,

    headcount: ex.headcount.map(([label, value], i) => ({
      label,
      value,
      heightPx: Math.round((value / hcMax) * 120),
      isLast: i === ex.headcount.length - 1,
    })),
    hcSummary: ex.tenure,

    depts: ex.depts.map(([name, count, delta]) => ({
      name,
      count: count + " 人",
      delta,
      deltaClass:
        delta[0] === "-"
          ? "text-destructive bg-destructive/10"
          : delta === "0"
            ? "text-muted-foreground bg-muted"
            : "text-success bg-success/10",
      pct: (count / (ex.depts[0][1] || 1)) * 100,
    })),

    inflow: ex.inflow.map(([name, v]) => ({ name, value: v + " 人", pct: (v / flowMax) * 100 })),
    outflow: ex.outflow.map(([name, v]) => ({ name, value: v + " 人", pct: (v / flowMax) * 100 })),

    rhythm: ex.rhythm.map((value, i) => ({
      label: ["-7w", "-6w", "-5w", "-4w", "-3w", "-2w", "-1w", "本周"][i],
      value,
      heightPx: Math.max(4, Math.round((value / rhyMax) * 110)),
      isLast: i === 7,
    })),

    aging: ex.aging.map(([title, days, status]) => ({
      title,
      // days <= 0 表示"在架天数未采集"，只显示岗位与状态，不画进度条
      days: days > 0 ? days + " 天" : "在招",
      unknownDays: days <= 0,
      status,
      statusClass:
        status === "急招"
          ? "text-primary bg-primary/10"
          : status === "常备挂岗"
            ? "text-warning bg-warning/10"
            : "text-muted-foreground bg-muted",
      pct: days > 0 ? Math.min(100, (days / 70) * 100) : 0,
      fillClass: days > 0 && days < 15 ? "bg-primary" : "bg-muted-foreground/40",
    })),

    salary: ex.salary.map(([level, theirs, market]) => ({
      level,
      theirs: theirs + " 万",
      market: "市场 " + market + " 万",
      gap: (theirs >= market ? "+" : "") + Math.round(((theirs - market) / market) * 100) + "%",
      gapClass: theirs >= market ? "text-success" : "text-destructive",
      theirsPct: (theirs / salMax) * 100,
      marketPct: (market / salMax) * 100,
    })),

    vendors: ex.vendors.map(([name, status]) => ({
      name,
      status,
      vendorClass: `rounded-full px-2 py-0.5 text-xs ${name.includes("Mira") ? "text-primary bg-primary/10" : "text-muted-foreground bg-muted"}`,
    })),

    risks: ex.risks.map(([type, date, text, level]) => ({
      type,
      date,
      text,
      level,
      levelClass: `${BADGE} ${LEVEL_TONE[level] || "text-muted-foreground bg-muted"}`,
    })),
    noRisk: ex.risks.length === 0,

    reviewScore: ex.reviews.score,
    reviewTrend: ex.reviews.trend,
    reviewPos: ex.reviews.pos,
    reviewNeg: ex.reviews.neg,
    noNeg: ex.reviews.neg.length === 0,

    similar: ex.similar
      .filter((sid) => companiesById[sid])
      .map((sid) => ({
        id: sid,
        name: companiesById[sid].name,
        meta:
          companiesById[sid].score == null
            ? companiesById[sid].stage
            : companiesById[sid].stage + " · 商机分 " + companiesById[sid].score,
      })),

    peopleTouch: c.people.map((p, i) => ({
      ...p,
      touch: ex.touch[i] || "未触达",
      touchClass: (ex.touch[i] || "").startsWith("已触达") ? "text-success" : "text-muted-foreground/60",
      tagClass: `${BADGE} ${p.tag === "决策人" ? "text-primary bg-primary/10" : "text-muted-foreground bg-muted"}`,
    })),

    sigMix: (Object.keys(SIG) as SigKey[])
      .map((k) => {
        const count = c.timeline.filter((t) => t.type === k).length;
        return { label: SIG[k].n, count, pct: (count / (c.timeline.length || 1)) * 100, fillClass: SIG_SOLID[k] };
      })
      .filter((x) => x.count > 0),
  };
}

export type CompanyVM = ReturnType<typeof companyVM>;
