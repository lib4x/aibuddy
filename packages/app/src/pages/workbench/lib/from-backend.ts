/**
 * Adapters: backend workbench entities (@aibuddy/common) → the app-layer mock
 * view-types (`data.ts` / `company-extra.ts`) that the VMs + tab components
 * consume. This is the ONE place display-shaping lives (structured source →
 * display strings, English machine keys → Chinese labels, named objects →
 * the positional tuples the charts read), so the rich VM/tab code stays untouched
 * as we move it onto the real backend.
 */

import type {
  Company as BackendCompany,
  CompanyDossier,
  CompanyRelation,
  Confidence,
  Opportunity,
  Signal,
  SignalImpact,
} from "@aibuddy/common";

import type { CompanyExtra } from "../company-extra";
import { TBD, type Company, type Opp, type TimelineEvent } from "../data";

const CONF_CN: Record<Confidence, string> = { high: "高", medium: "中", low: "低" };
const IMPACT_CN: Record<SignalImpact, string> = { strong: "强", medium: "中", weak: "弱", reverse: "反向" };
const PERSON_KIND_CN: Record<string, string> = {
  decision_maker: "决策人",
  hiring_manager: "用人经理",
  key_contact: "关键接口",
};
const ENGAGEMENT_CN: Record<string, string> = {
  success: "成功",
  contract: "合同",
  contact: "接触",
  follow_up: "跟进",
};
const RELATION_CN: Record<CompanyRelation, "子公司" | "分公司" | "中国总部" | "生产基地" | "关联公司"> = {
  subsidiary: "子公司",
  branch: "分公司",
  china_hq: "中国总部",
  production_base: "生产基地",
  affiliate: "关联公司",
};

function toMockTimeline(s: Signal): TimelineEvent {
  return {
    date: s.occurredAt,
    type: s.type,
    impact: IMPACT_CN[s.impact],
    source: s.provenance.source,
    title: s.title,
    body: s.detail,
    jobs: s.impliedRoles,
    url: s.provenance.sourceUrl,
  };
}

/** Backend company (+ its signals, when available) → mock `Company`. */
export function toMockCompany(c: BackendCompany, signals: Signal[] = []): Company {
  return {
    name: c.name,
    initial: c.name.slice(0, 1),
    industry: c.industry,
    stage: c.stage,
    city: c.district ? `${c.city} · ${c.district}` : c.city,
    size: c.headcount != null ? `${c.headcount} 人` : "—",
    founded: c.foundedYear != null ? `成立于 ${c.foundedYear}` : "—",
    investors: c.investors.join(" / "),
    score: c.score,
    desc: c.description,
    profile: c.highlights.map((h) => [h.label, h.value] as [string, string]),
    culture: c.culture.map((cd) => ({
      dim: cd.dimension,
      tag: cd.assessment,
      conf: CONF_CN[cd.confidence],
      confLevel: cd.confidence,
      evidence: cd.evidence,
    })),
    people: c.keyPeople.map((p) => ({
      initial: p.name.slice(0, 1),
      name: p.name,
      role: p.role,
      tag: PERSON_KIND_CN[p.kind] ?? p.kind,
    })),
    history: c.engagements.map((e) => ({ date: e.date, text: e.summary, tag: ENGAGEMENT_CN[e.kind] ?? e.kind })),
    timeline: signals.map(toMockTimeline),
    parent: c.parent ? { name: c.parent.name, id: c.parent.companyId, meta: c.parent.note } : undefined,
    relationToParent: c.relationToParent ? RELATION_CN[c.relationToParent] : undefined,
    scope: c.scope ? (c.scope === "group" ? "集团" : "主体") : undefined,
  };
}

const EMPTY_EXTRA: CompanyExtra = {
  insight: { verdict: TBD, confidence: "置信 低 · 尚无信号采集", why: [], action: TBD },
  pitch: { opener: TBD, attract: [], risk: [] },
  headcount: [],
  depts: [],
  inflow: [],
  outflow: [],
  tenure: TBD,
  rhythm: [],
  aging: [],
  salary: [],
  vendors: [],
  risks: [],
  reviews: { score: TBD, trend: TBD, pos: [], neg: [] },
  touch: ["未触达"],
  similar: [],
};

/** Backend dossier (or null → "需人工补齐" placeholders) → mock `CompanyExtra`. */
export function toMockExtra(d: CompanyDossier | null): CompanyExtra {
  if (!d) return EMPTY_EXTRA;
  return {
    insight: {
      verdict: d.insight.verdict,
      confidence: `置信度 ${CONF_CN[d.insight.confidence]}${d.insight.confidenceNote ? ` · ${d.insight.confidenceNote}` : ""}`,
      why: d.insight.reasons,
      action: d.insight.suggestedAction,
    },
    pitch: { opener: d.pitch.opener, attract: d.pitch.attractions, risk: d.pitch.risks },
    headcount: d.headcountTrend.map((p) => [p.period, p.count] as [string, number]),
    depts: d.departments.map((x) => [x.name, x.count, x.delta] as [string, number, string]),
    inflow: d.inflow.map((f) => [f.company, f.count] as [string, number]),
    outflow: d.outflow.map((f) => [f.company, f.count] as [string, number]),
    tenure: d.tenure,
    rhythm: d.hiringRhythm,
    aging: d.roleAging.map((a) => [a.role, a.days, a.status] as [string, number, string]),
    salary: d.salaryBands.map((s) => [s.band, s.high, s.low] as [string, number, number]),
    vendors: d.vendors.map((v) => [v.name, v.note] as [string, string]),
    risks: d.risks.map(
      (r) => [r.category, r.date, r.description, CONF_CN[r.severity]] as [string, string, string, string],
    ),
    reviews: { score: d.reviews.score, trend: d.reviews.trend, pos: d.reviews.positives, neg: d.reviews.negatives },
    touch: d.touches,
    similar: d.similar,
  };
}

function wan(n: number): string {
  return String(Math.round(n / 10000));
}

function relTime(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso);
  const h = Math.floor(diffMs / (60 * 60 * 1000));
  if (h < 1) return "刚刚";
  if (h < 24) return `${h} 小时前`;
  return `${Math.floor(h / 24)} 天前`;
}

function freshBucket(iso: string): Opp["fresh"] {
  const days = (Date.now() - Date.parse(iso)) / (24 * 60 * 60 * 1000);
  if (days < 2) return "today";
  if (days < 8) return "week";
  return "month";
}

/** Backend opportunity → mock `Opp` (the shape the radar VM consumes). */
export function toMockOpp(o: Opportunity): Opp {
  return {
    id: o.id,
    co: o.companyId,
    sig: o.signalType,
    time: relTime(o.discoveredAt),
    fresh: freshBucket(o.discoveredAt),
    title: o.title,
    summary: o.summary,
    source: o.source,
    s: o.signalStrength,
    f: o.freshness,
    fit: o.fitPending ? 0 : o.fit,
    fitPending: o.fitPending,
    jobs: o.relatedRoles,
    fee: o.estimatedFee ? `预估年费 ¥${wan(o.estimatedFee.min)}-${wan(o.estimatedFee.max)} 万` : "—",
    owner: o.ownerId ? "已认领" : "—",
  };
}

/** Build the id → mock-Company map the VMs use for cross-company lookups (relations / similar). */
export function toMockCompanyMap(companies: BackendCompany[]): Record<string, Company> {
  return Object.fromEntries(companies.map((c) => [c.id, toMockCompany(c)]));
}
