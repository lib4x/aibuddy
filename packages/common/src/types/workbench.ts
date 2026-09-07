/**
 * Workbench domain types — the recruiting / BD "opportunity radar".
 *
 * This is a DOMAIN model, not kanban. The opportunity pipeline is modeled
 * natively here (`Opportunity.stage`) rather than as a kanban board/card:
 * kanban's generic field model is deliberately NOT used until enough recruiting
 * scenarios accumulate to justify the abstraction. Build the domain first;
 * generalize into kanban only once ≥2 verticals genuinely share the shape.
 *
 * Entity graph — this file covers the three CLOSED-LOOP entities (signal →
 * auto-file → radar). Delivery-side entities (Job / Talent / Person / Brief /
 * Resume) are inventoried but deferred until the delivery surface is built.
 *
 *   Signal ──drives──> Opportunity ──targets──> Company ──has──> CompanyDossier (deep 360)
 *
 * Lossless port from the app-layer mock (`packages/app/src/pages/workbench/*`):
 * every mock field is represented. Three deliberate transformations raise
 * fidelity WITHOUT dropping information — the app layer re-derives the old
 * display strings from these structured values:
 *
 *   1. Display strings   → structured source values   ("480 人"    → headcount: 480)
 *   2. Positional tuples → named objects              ([s,n,s]     → {name,count,delta})
 *   3. Scattered flags   → one Provenance convention  (conf/evidence/shallow/null → below)
 *
 * Machine keys (SignalType, stages, relations, ...) are stable English; the
 * Chinese labels the mock hardcoded move to i18n, mirroring the kanban rule
 * "stable machine value, never localized".
 */

// ── Shared: provenance & lifecycle ──

/** Machine-stable confidence key. Display (高/中/低) resolved via i18n. */
export type Confidence = "high" | "medium" | "low";

/**
 * Where an agent-gathered value came from, and how much to trust it. Attached
 * to SOFT fields (AI-inferred / scraped), not to hard identity facts. Systematizes
 * the mock's scattered `conf` / `evidence` flags into one shape.
 */
export interface Provenance {
  /** Human-readable origin, e.g. "36氪 2026-03 融资快讯", "腾讯招聘官网 api/post/Query". */
  source: string;
  confidence: Confidence;
  /** Supporting excerpt / quote that justifies the value. */
  evidence?: string;
  /** URL of the source document when available; also feeds signal dedupe. */
  sourceUrl?: string;
  /** ISO 8601 timestamp of when this value was captured. */
  fetchedAt: string;
}

/** A soft value paired with its provenance. Use where a single field is AI-derived. */
export type Sourced<T> = { value: T } & Provenance;

/**
 * Fill / freshness status for a tier of data. Distinguishes "known empty" from
 * "not yet gathered" — the mock's `TBD = "需人工补齐"` sentinel and `score: null`
 * ("待评分") systematized into a lifecycle.
 */
export type DataStatus =
  | "pending" //          not yet gathered (mock: TBD / score null / shallow)
  | "enriching" //        an agent enrichment task is in flight
  | "public_exhausted" // open-web search tried, not found — escalate to the targeted careers-site pass, or manual
  | "needs_review" //     gathered but flagged for human confirmation (e.g. ambiguous entity match)
  | "confirmed"; //       human-verified (mock store: `facts` overrides)

/**
 * A dossier section the enrichment cascade tracks. Open-web enrichment tries each;
 * whatever it can't fill is marked `public_exhausted` — the work-order for the
 * intel coach's careers-site phase, which reads the company's OWN public careers site.
 * `org` / `hiring` / `reputation` are the deep sections; `insight` / `pitch` are the
 * publicly-synthesized ones.
 *
 * Fillability is uneven and worth knowing: a careers site yields `hiring`'s rhythm and
 * role aging plus `org`'s hiring-mix-by-department. Salary bands, headcount trend, talent
 * flow, reviews and risk history have NO public source and end as manual-entry items.
 */
export type DossierSection = "insight" | "pitch" | "org" | "hiring" | "reputation";

// ── Signal ──

/**
 * Signal category. Mirrors the mock `SIG` map; machine keys stable, labels via i18n.
 * `risk` is the sole reverse signal (layoffs / negative press).
 */
export type SignalType =
  | "fin" //   融资
  | "hire" //  招聘激增
  | "exec" //  高管变动
  | "biz" //   新业务 / 新址
  | "bid" //   招投标 / 资质
  | "risk" //  裁员 / 舆情
  | "brand"; // 雇主品牌

export type SignalImpact = "strong" | "medium" | "weak" | "reverse";

/**
 * A dated market event about a company — the atom the radar runs on. Ported from
 * the mock `TimelineEvent`, plus the keys the ingestion loop needs: identity
 * (`id`/`companyId`), idempotency (`dedupeKey`), and the split between when the
 * event happened (`occurredAt`) vs. when we detected it (`discoveredAt`).
 */
export interface Signal {
  id: string;
  /** Company this signal is about — the output of entity resolution (S2). */
  companyId: string;
  type: SignalType;
  impact: SignalImpact;
  /** When the event happened in the world (ISO date). Mock: `date` "08-05". */
  occurredAt: string;
  /** When WE detected it (ISO timestamp). Freshness scoring derives from this. */
  discoveredAt: string;
  title: string;
  /** Body / details. Mock: `body`. */
  detail: string;
  /** Job titles / roles this signal implies demand for. Mock: `jobs`. */
  impliedRoles: string[];
  /**
   * Idempotency key for ingestion. The same source event must not create a
   * duplicate signal — typically a hash of `sourceUrl`, or of
   * (source + title + occurredAt) when no stable URL exists.
   */
  dedupeKey: string;
  /** Extraction provenance — source document, confidence, the raw excerpt. */
  provenance: Provenance;
}

// ── Company ──

/** Mock `relationToParent`: 子公司 | 分公司 | 中国总部 | 生产基地 | 关联公司. */
export type CompanyRelation = "subsidiary" | "branch" | "china_hq" | "production_base" | "affiliate";

/** Mock `scope`: 集团 | 主体 — whether this 360 describes the group or one legal entity. */
export type CompanyScope = "group" | "entity";

/** Mock people `tag`: 决策人 | 用人经理 | 关键接口. */
export type PersonRole = "decision_maker" | "hiring_manager" | "key_contact";

/** Mock history `tag`: 成功 | 合同 | 接触 | 跟进. */
export type EngagementKind = "success" | "contract" | "contact" | "follow_up";

/** A parent / group reference. `companyId` set only if the parent is also tracked. */
export interface CompanyRef {
  name: string;
  companyId?: string;
  /** One-line note, e.g. "创业板 300124 · 深圳". Mock: `meta`. */
  note?: string;
}

/** A key person embedded on the company card. Full profile lives in Person (deferred). */
export interface CompanyPersonRef {
  name: string;
  /** e.g. "联合创始人 / CTO". */
  role: string;
  kind: PersonRole;
  /** Links to the full Person entity once the delivery side is built. */
  personId?: string;
}

/** One line of our engagement history with this company. Mock: `history[]`. */
export interface CompanyEngagement {
  /** Month / date string as recorded, e.g. "2026-03". */
  date: string;
  summary: string;
  kind: EngagementKind;
}

/** A soft, AI-assessed culture dimension. Mock: `CultureDim` (already provenance-shaped). */
export interface CultureDimension {
  /** e.g. "价值观", "工作节奏". */
  dimension: string;
  /** The assessment, e.g. "工程师主导、公开争论". Mock: `tag`. */
  assessment: string;
  confidence: Confidence;
  evidence: string;
}

/**
 * A company tracked as a BD target. Tier A (identity) + Tier B (score) live here
 * as queryable fields; the deep Tier C/D 360 lives in a separate `CompanyDossier`
 * (fetched only for the detail page), mirroring the mock's data.ts / company-extra.ts
 * split so list views stay cheap.
 *
 * The mock `initial` (avatar letter) is intentionally NOT stored — it is a pure
 * function of `name` and is derived in the app layer.
 */
export interface Company {
  id: string;

  // ── Canonical identity & dedupe keys (NEW — the mock had only a display name) ──
  /** Canonical display name. */
  name: string;
  /** 统一社会信用代码 — the true dedupe key for entity resolution (S2). */
  unifiedSocialCreditCode?: string;
  /** Alternate / former names / abbreviations seen across sources. */
  aliases: string[];
  /** Primary website host, e.g. "lantu.ai". */
  domain?: string;
  /** External profile ids keyed by platform, e.g. { linkedin, maimai }. */
  externalIds?: Record<string, string>;

  // ── Tier A: identity facts (structured source values, not display strings) ──
  industry: string;
  /** Funding / maturity stage, e.g. "B轮". */
  stage: string;
  city: string;
  /** Mock `city` "上海 · 徐汇" splits into city + district. */
  district?: string;
  /** Mock `size` "480 人". null before gathered. */
  headcount: number | null;
  /** Mock `founded` "成立于 2021". null before gathered. */
  foundedYear: number | null;
  /** Mock `investors` "红杉中国 / 高瓴" (slash-joined) → list. */
  investors: string[];
  /** Mock `desc`. */
  description: string;
  /**
   * Freeform highlight rows on the 360 header. Mock: `profile` [label,value][].
   * Kept as named pairs to stay lossless; promote individual rows to typed
   * fields (techStack, jdCount90d, ourCoverage, ...) as the model matures.
   */
  highlights: { label: string; value: string }[];

  // ── Tier B: opportunity score (computed from signals) ──
  /** Aggregate 商机分 (0-100). null before any signal is scored. Mock: `score`. */
  score: number | null;

  // ── Soft assessments ──
  culture: CultureDimension[];
  keyPeople: CompanyPersonRef[];
  engagements: CompanyEngagement[];

  // ── 工商信息 & 展示扩展 (normalized child tables, assembled onto the entity) ──
  /** 工商注册信息 (company_registration 1:1). Absent until captured. */
  registration?: CompanyRegistration;
  /** 公司福利 (company_benefit). */
  benefits: string[];
  /** 企业价值观 (company_value). */
  values: string[];

  // ── Relations ──
  parent?: CompanyRef;
  relationToParent?: CompanyRelation;
  scope?: CompanyScope;

  // ── Lifecycle ──
  status: DataStatus;
  /** Company-intel coach: the interactive intel task backing this company (find-or-create + resume). Null = never opened. */
  intelTaskId?: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * 工商注册信息 — normalized into the `company_registration` 1:1 table (structured columns,
 * NOT a jsonb blob, per the normalize-not-blob preference). Read-whole verification data shown
 * on the company detail; every field optional since sources vary.
 */
export interface CompanyRegistration {
  /** 法定代表人 */
  legalRepresentative?: string;
  /** 企业类型, e.g. 股份有限公司（上市） */
  entityType?: string;
  /** 经营状态, e.g. 存续 */
  status?: string;
  /** 注册资本(含币种，原样), e.g. "8115.56万人民币" */
  registeredCapital?: string;
  /** 注册地址 */
  registeredAddress?: string;
  /** 营业期限 */
  businessTerm?: string;
  /** 所属地区(省) */
  region?: string;
  /** 成立时间(完整日期) */
  foundedDate?: string;
  /** 核准日期 */
  approvalDate?: string;
  /** 登记机关 */
  registrationAuthority?: string;
  /** 经营范围(长文本) */
  businessScope?: string;
  /** 股票代码(上市公司) */
  stockCode?: string;
  /** 工作时间, e.g. "09:00 - 17:30 · 双休、偶尔加班" */
  workSchedule?: string;
  /** 规模区间(展示用), e.g. "100-499人" */
  headcountLabel?: string;
}

// ── Company 360 dossier (Tier C/D — expensive enrichment, fetched for detail page) ──

export interface CompanyInsight {
  /** Mock: `verdict`. */
  verdict: string;
  confidence: Confidence;
  /** Mock's confidence string carried a note ("· 5 类信号交叉验证"); kept separately. */
  confidenceNote?: string;
  /** Mock: `why[]` — the numbered reasoning behind the verdict. */
  reasons: string[];
  /** Mock: `action` — the recommended next move. */
  suggestedAction: string;
}

export interface CompanyPitch {
  opener: string;
  /** Mock: `attract[]`. */
  attractions: string[];
  /** Mock: `risk[]`. */
  risks: string[];
}

/** Mock `headcount` [period, count]. */
export interface HeadcountPoint {
  period: string;
  count: number;
}

/** Mock `depts` [name, count, delta] e.g. ["基础设施", 142, "+23"]. */
export interface DeptHeadcount {
  name: string;
  count: number;
  /** Recent change, e.g. "+23" / "新设". */
  delta: string;
}

/** One talent-flow edge — an adjacent employer with a headcount. Originally the mock
 *  `inflow`/`outflow` [company, count]; `companyId` is set when the real (resume-derived)
 *  flow resolves the employer to a tracked company (links the row to its 360). */
export interface TalentFlow {
  company: string;
  count: number;
  /** Tracked-company id when the adjacent employer is in our company table (real flow only). */
  companyId?: string | null;
}

/** Mock `aging` [role, days, status] e.g. ["推理引擎架构师", 9, "急招"]. */
export interface RoleAging {
  role: string;
  /** Days the role has been open. */
  days: number;
  /** e.g. "急招" | "正常" | "常备挂岗". */
  status: string;
}

/**
 * Mock `salary` [band, high, low] e.g. ["架构师 / P7", 88, 72] (万 / 年).
 * Two salary reference points, higher first; verify exact semantics (p75/p50 vs
 * offer/market) against the salary-chart renderer when the detail page is wired.
 */
export interface SalaryBand {
  band: string;
  high: number;
  low: number;
}

/**
 * A NON-persisted AI draft for a dossier gap —「AI 起草 + 人确认」(第三补齐模式)。
 * Returned synchronously to prefill the manual form; the human edits + confirms, and
 * only the confirmed value is written (via saveDossierSection). P1: hiring·salaryBands only.
 */
export interface DossierSectionDraft {
  salaryBands?: SalaryBand[];
}

/** Mock `vendors` [name, note] — other headhunting firms serving this company. */
export interface VendorNote {
  name: string;
  note: string;
}

/** Mock `risks` [category, date, description, severity] e.g. ["股权","2026-06","...","低"]. */
export interface CompanyRisk {
  category: string;
  date: string;
  description: string;
  severity: Confidence;
}

export interface CompanyReviews {
  /** e.g. "4.2 / 5" — kept as string, source scale varies. */
  score: string;
  /** e.g. "↑ 0.3（近 6 个月）". */
  trend: string;
  /** Mock: `pos[]`. */
  positives: string[];
  /** Mock: `neg[]`. */
  negatives: string[];
}

/**
 * Deep 360 data for a company. Every field mirrors the mock `CompanyExtra`.
 * Populated by enrichment agents (web search + careers-site fetch); lists stay empty until
 * gathered (rendered as "需人工补齐" placeholders in the app).
 */
export interface CompanyDossier {
  companyId: string;
  insight: CompanyInsight;
  pitch: CompanyPitch;
  /** Mock: `headcount`. */
  headcountTrend: HeadcountPoint[];
  /** Mock: `depts`. */
  departments: DeptHeadcount[];
  inflow: TalentFlow[];
  outflow: TalentFlow[];
  /** e.g. "平均在职 1.9 年 · 净流入 +36 人（近 12 个月）". */
  tenure: string;
  /** Hiring-rhythm sparkline over recent periods. Mock: `rhythm` number[]. */
  hiringRhythm: number[];
  /** Mock: `aging`. */
  roleAging: RoleAging[];
  /** Mock: `salary`. */
  salaryBands: SalaryBand[];
  vendors: VendorNote[];
  risks: CompanyRisk[];
  reviews: CompanyReviews;
  /**
   * Per-key-person touch status, positionally aligned with `Company.keyPeople`.
   * Mock: `touch[]` e.g. ["已触达 · 2026-03", "未触达", "已触达 · 上周"].
   */
  touches: string[];
  /** Similar company ids. Mock: `similar[]`. */
  similar: string[];
  /**
   * Per-section fill status for the public→private enrichment cascade. Absent /
   * missing key = `pending` (not attempted). `public_exhausted` = public web
   * tried, escalate to the targeted careers-site pass, or manual entry. `confirmed` = filled.
   */
  sectionStatus?: Partial<Record<DossierSection, DataStatus>>;
  /**
   * Who filled each section, for the「谁补的」badge —— stamped on every write.
   * Section-level for now (per-field is a later refinement). `ai` = an enrichment
   * pass / AI-draft-confirmed; `human` = a manual form save.
   */
  sectionProvenance?: Partial<Record<DossierSection, DossierSectionProvenance>>;
  status: DataStatus;
  updatedAt: string;
}

/** Who last filled a dossier section + its source line. Drives the 🤖/👤 filled badge. */
export interface DossierSectionProvenance {
  filledBy: "ai" | "human";
  /** The evidence/source string the write carried (e.g. '人工录入', 'AI 起草·人工确认', careers URL). */
  source: string;
  /** ISO 8601 timestamp of the write. */
  fetchedAt: string;
}

/** The 360 detail payload: the company, its deep dossier (null before enriched), and its signals. */
export interface CompanyDetail {
  company: Company;
  dossier: CompanyDossier | null;
  signals: Signal[];
}

/**
 * One entry in the human review queue — a `needs_review` company plus the signals
 * that caused it to be auto-filed, so the reviewer can judge the entity from its
 * evidence (source URLs live in each signal's provenance) without navigating away.
 */
export interface ReviewQueueItem {
  company: Company;
  signals: Signal[];
}

// ── Opportunity ──

/**
 * Native BD pipeline stage. Modeled here rather than via kanban — the recruiting
 * domain isn't accumulated enough to design a good generic board yet. Revisit
 * abstraction into kanban once more verticals share this lifecycle.
 */
export type OpportunityStage =
  | "radar" //      surfaced by a signal, unclaimed
  | "claimed" //    a consultant owns it
  | "assessing" //  being researched / enriched
  | "engaged" //    in active BD conversation
  | "delivering" // roles being worked
  | "closed_won"
  | "closed_lost";

/**
 * A scored BD opportunity, born from a Signal, targeting a Company.
 *
 * Scoring inputs (`signalStrength` / `freshness` / `fit`) are stored; the
 * composite total is DERIVED (mock v3.2: s·0.4 + f·0.25 + fit·0.35), never
 * stored, so one scoring implementation is shared by the agent and the UI.
 */
export interface Opportunity {
  id: string;
  companyId: string;
  /** The signal that surfaced this opportunity. */
  signalId?: string;
  /** Denormalized signal type for display / filter without loading the signal. */
  signalType: SignalType;
  title: string;
  summary: string;
  /** When we surfaced it (ISO). Freshness derives from this. Mock: `time` "2 小时前". */
  discoveredAt: string;
  source: string;

  // ── Scoring inputs (0-100); weights live in the shared score function ──
  /** Mock `s` — signal strength, weight 40%. */
  signalStrength: number;
  /** Mock `f` — freshness score, weight 25%. */
  freshness: number;
  /** Mock `fit` — business match, weight 35%. Needs OUR talent-pool / delivery data. */
  fit: number;
  /** True when `fit` could not be computed yet (no firm-side coverage data). */
  fitPending?: boolean;

  /** Job title keys this opportunity implies. Mock: `jobs[]`. */
  relatedRoles: string[];
  /** Mock `fee` "预估年费 ¥180-240 万" → structured range. */
  estimatedFee?: { min: number; max: number; currency: string };

  // ── Ownership & lifecycle ──
  stage: OpportunityStage;
  /** Consultant who claimed it. Mock: `owner` "—" / name + store `claimed`. */
  ownerId: string | null;
  claimedAt?: string;
  createdAt: string;
  updatedAt: string;
}
