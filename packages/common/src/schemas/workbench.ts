import { z } from "zod";

/**
 * Workbench schemas — the agent-facing structured-output contracts of the
 * "signal → auto-file" closed loop, plus API request bodies.
 *
 * The enums mirror `types/workbench.ts` (zod can't derive from a TS union). The
 * `.describe()` text is load-bearing: these schemas are handed to
 * `aiGenerateStructured`, so each description is a prompt the model reads.
 */

// ── Enums (mirror types/workbench.ts) ──

export const signalTypeSchema = z.enum(["fin", "hire", "exec", "biz", "bid", "risk", "brand"]);
export const signalImpactSchema = z.enum(["strong", "medium", "weak", "reverse"]);
export const confidenceSchema = z.enum(["high", "medium", "low"]);

/** Read a company's full 360 (identity + signals + dossier) — read-before-write for enrichment. */
export const getCompanyInputSchema = z.object({
  companyId: z.string().min(1),
});

export type GetCompanyInput = z.infer<typeof getCompanyInputSchema>;

// ── S1: signal extraction (raw source → structured candidate) ──

/**
 * What an agent extracts from ONE raw source document. Company identity is a
 * NAME + hints only — canonical resolution to a `companyId` happens in S2
 * (`entityResolution`), never inside extraction.
 */
export const extractedSignalSchema = z.object({
  companyName: z.string().min(1).describe("The company this signal is about, exactly as named in the source"),
  companyHints: z
    .object({
      aliases: z.array(z.string()).optional().describe("Other names/abbreviations for the company seen in the source"),
      domain: z.string().optional().describe("Company website host if mentioned, e.g. 'lantu.ai'"),
      city: z.string().optional(),
      industry: z.string().optional(),
    })
    .optional()
    .describe("Identity hints that help resolve and dedupe the company in S2"),
  type: signalTypeSchema.describe(
    "Signal category: fin=融资 hire=招聘激增 exec=高管变动 biz=新业务 bid=招投标 risk=裁员/舆情 brand=雇主品牌",
  ),
  impact: signalImpactSchema.describe(
    "How strongly this moves hiring demand; 'reverse' for negative signals (layoffs)",
  ),
  occurredAt: z.string().describe("ISO date (YYYY-MM-DD) the event happened, best-effort from the source"),
  title: z.string().min(1).describe("One-line headline of the event"),
  detail: z.string().describe("2-4 sentence summary of what happened and why it matters for hiring"),
  impliedRoles: z.array(z.string()).describe("Job titles/roles this signal implies demand for; empty if none"),
  source: z.string().min(1).describe("Human-readable origin, e.g. '36氪 融资快讯' or 'LinkedIn'"),
  sourceUrl: z.string().optional().describe("URL of the source document; used for dedupe"),
  confidence: confidenceSchema.describe("Your confidence that this extraction is accurate and on-topic"),
  evidence: z.string().optional().describe("The exact excerpt from the source that justifies this extraction"),
});

export type ExtractedSignal = z.infer<typeof extractedSignalSchema>;

// ── S2: entity resolution (extracted company → canonical company) ──

/**
 * The agent's verdict when the service can't dedupe by exact key. CONSERVATIVE
 * by design: prefer `create_new` or `needs_review` over a wrong `match_existing`
 * — a wrong merge corrupts data and is hard to reverse; a duplicate can be
 * merged later. `companyId` is required iff `decision === "match_existing"`.
 */
export const entityResolutionSchema = z
  .object({
    decision: z
      .enum(["match_existing", "create_new", "needs_review"])
      .describe("match_existing only when the identity evidence is unambiguous; else create_new or needs_review"),
    companyId: z.string().optional().describe("The matched company id; set ONLY when decision=match_existing"),
    confidence: confidenceSchema,
    reasoning: z.string().describe("Which identity signals (name/credit-code/domain/city) drove the decision"),
  })
  .refine((v) => v.decision !== "match_existing" || Boolean(v.companyId), {
    message: "companyId is required when decision is match_existing",
    path: ["companyId"],
  });

export type EntityResolution = z.infer<typeof entityResolutionSchema>;

// ── Ingestion primitives (agent tools + service inputs) ──

/** S2 lookup — the identity clues an agent has before deciding match-vs-create. */
export const findCompanyQuerySchema = z
  .object({
    name: z.string().min(1).optional().describe("Company name / alias as seen in the source"),
    creditCode: z.string().min(1).optional().describe("统一社会信用代码, if known — the strongest match key"),
    domain: z.string().min(1).optional().describe("Company website host, e.g. 'lantu.ai'"),
  })
  .refine((v) => Boolean(v.name || v.creditCode || v.domain), {
    message: "at least one of name / creditCode / domain is required",
  });

export type FindCompanyQuery = z.infer<typeof findCompanyQuerySchema>;

/**
 * Create (no `id`) or update (with `id`) a company. Only `name` is required on
 * create; everything else is best-effort Tier A. Agents fill what the source
 * gives and leave the rest — unknowns stay null / empty, NOT guessed.
 */
export const upsertCompanySchema = z.object({
  id: z.string().optional().describe("Set to UPDATE an existing company; omit to CREATE"),
  name: z.string().min(1),
  unifiedSocialCreditCode: z.string().optional().describe("统一社会信用代码 — dedupe key; set it whenever known"),
  aliases: z.array(z.string()).optional(),
  domain: z.string().optional(),
  industry: z
    .string()
    .optional()
    .describe("Single short industry token, e.g. '人工智能' — NO parenthetical annotations, sub-categories, or details"),
  stage: z
    .string()
    .optional()
    .describe("Funding / maturity stage as a single short token, e.g. 'B轮' / '已上市' — NO annotations or details"),
  city: z.string().optional(),
  district: z.string().optional(),
  headcount: z.number().int().positive().optional(),
  foundedYear: z.number().int().optional(),
  investors: z.array(z.string()).optional(),
  description: z.string().optional(),
});

export type UpsertCompanyInput = z.infer<typeof upsertCompanySchema>;

/**
 * Attach a dated signal to a company. Idempotent on `dedupeKey`: recording the
 * same source event twice is a no-op. Recording a signal auto-creates an
 * opportunity and refreshes the company's score.
 */
export const recordSignalSchema = z.object({
  companyId: z.string().min(1),
  type: signalTypeSchema,
  impact: signalImpactSchema,
  occurredAt: z.string().describe("ISO date the event happened (YYYY-MM-DD)"),
  title: z.string().min(1),
  detail: z.string().optional(),
  impliedRoles: z.array(z.string()).optional(),
  source: z.string().min(1).describe("Human-readable origin, e.g. '36氪 融资快讯'"),
  sourceUrl: z.string().optional(),
  confidence: confidenceSchema,
  evidence: z.string().optional(),
  /** Idempotency key. Omit and the service derives one from source + title + occurredAt. */
  dedupeKey: z.string().optional(),
});

export type RecordSignalInput = z.infer<typeof recordSignalSchema>;

/**
 * Save PUBLIC research findings for a company (the enrichment step, distinct from
 * the fact-only `upsertCompany` and event-only `recordSignal`). Carries only what
 * is derivable from public sources + reasoning over the collected signals: the
 * opportunity verdict, the pitch, and culture. The deep dossier (headcount / org /
 * salary / reviews) is NOT here — it waits for the targeted careers-site pass or manual entry.
 */
export const saveCompanyResearchSchema = z.object({
  companyId: z.string().min(1),
  insight: z
    .object({
      verdict: z.string().min(1).describe("The opportunity verdict — should this be pursued, and why"),
      confidence: confidenceSchema,
      confidenceNote: z.string().optional().describe("e.g. '5 类信号交叉验证'"),
      reasons: z.array(z.string()).describe("The numbered reasoning behind the verdict, each citing a signal/fact"),
      suggestedAction: z.string().describe("The concrete recommended next move"),
    })
    .optional()
    .describe("Synthesized from the collected signals + public research — this fills the 商机结论"),
  pitch: z
    .object({
      opener: z.string(),
      attractions: z.array(z.string()),
      risks: z.array(z.string()),
    })
    .optional(),
  culture: z
    .array(
      z.object({
        dimension: z.string(),
        assessment: z.string(),
        confidence: confidenceSchema,
        evidence: z.string().describe("The public excerpt supporting this assessment — mandatory, no hallucination"),
      }),
    )
    .optional()
    .describe("Culture dimensions inferred from public sources (official site / 公众号 / reviews), each with evidence"),
  exhaustedSections: z
    .array(z.enum(["insight", "pitch", "org", "hiring", "reputation"]))
    .optional()
    .describe(
      "Sections you TRIED on the open web but could NOT fill — flagged `public_exhausted` for the targeted careers-site pass (`company-deep-enrich`) or for manual entry. 'org'=headcount/departments/talent-flow, 'hiring'=rhythm/aging/salary, 'reputation'=reviews/risks. Do NOT list a section you simply didn't attempt.",
    ),
});

export type SaveCompanyResearchInput = z.infer<typeof saveCompanyResearchSchema>;

// ── Deep dossier sections (org / hiring / reputation) — the TARGETED (careers-site / manual) pass ──

const headcountPointSchema = z.object({
  period: z.string().describe("Period label, e.g. '2026-Q1' or '2026-03'"),
  count: z.number().int().nonnegative().describe("Total headcount at that period"),
});
const deptHeadcountSchema = z.object({
  name: z.string().describe("Department / function name, e.g. '基础设施'"),
  count: z.number().int().nonnegative(),
  delta: z.string().describe("Recent change, e.g. '+23' or '新设'"),
});
const talentFlowSchema = z.object({
  company: z.string().describe("The other company talent flows to/from"),
  count: z.number().int().nonnegative(),
});
const roleAgingSchema = z.object({
  role: z.string().describe("Open role title"),
  days: z.number().int().nonnegative().describe("Days the role has been open"),
  status: z.string().describe("e.g. '急招' | '正常' | '常备挂岗'"),
});
const salaryBandSchema = z.object({
  band: z.string().describe("Band label, e.g. '架构师 / P7'"),
  high: z.number().describe("Higher reference point (万/年)"),
  low: z.number().describe("Lower reference point (万/年)"),
});
const companyRiskSchema = z.object({
  category: z.string().describe("Risk category, e.g. '股权' | '诉讼' | '舆情'"),
  date: z.string().describe("ISO date (YYYY-MM-DD) the risk was observed"),
  description: z.string(),
  severity: confidenceSchema.describe("Severity: high / medium / low"),
});
const companyReviewsSchema = z.object({
  score: z.string().describe("Rating as a string, source scale varies, e.g. '4.2 / 5'"),
  trend: z.string().describe("e.g. '↑ 0.3（近 6 个月）'"),
  positives: z.array(z.string()),
  negatives: z.array(z.string()),
});

/** `companyId` optional at the boundary — the tool defaults it from the run scope (see workbench.tool.ts). */
const scopedCompanyId = z
  .string()
  .min(1)
  .optional()
  .describe("Company id. Omit in a scoped run (the run's company is used); supply to target a different one.");

const deepSectionEvidence = z
  .string()
  .min(1)
  .describe(
    "Where this deep data came from (e.g. '腾讯招聘官网 api/post/Query', 'Moka 公开职位页', '人工录入') — mandatory, no fabrication. Never a login-walled site: those are out of scope.",
  );

/** Section-specific field keys, used by the refine below to reject cross-section fields. */
const DOSSIER_SECTION_FIELDS = {
  org: ["headcountTrend", "departments", "inflow", "outflow", "tenure"],
  hiring: ["hiringRhythm", "roleAging", "salaryBands"],
  reputation: ["risks", "reviews"],
} as const;

/**
 * Save the deep dossier sections that open-web enrichment can't reach
 * — `org` (headcount / departments / talent flow), `hiring` (rhythm / role aging /
 * salary), `reputation` (risks / reviews). This is the PRIVATE-pass write target:
 * sourced from the company's own public careers site or entered manually, never guessed.
 * Only pass the arrays that belong to the chosen `section`. Saving a section flips
 * its `sectionStatus` to `confirmed`.
 *
 * Flat object (not a top-level `z.discriminatedUnion`) so the JSON Schema has a
 * top-level `"type":"object"` — Anthropic/Bedrock/Vertex reject a raw union as a
 * tool `input_schema`. The `section` ↔ field correspondence the union enforced at
 * the type level is restored by the `superRefine` below.
 */
export const saveDossierSectionSchema = z
  .object({
    section: z.enum(["org", "hiring", "reputation"]).describe("Which dossier section these arrays fill"),
    companyId: scopedCompanyId,
    evidence: deepSectionEvidence,
    // org
    headcountTrend: z.array(headcountPointSchema).optional().describe("[org] Total-headcount points over time"),
    departments: z
      .array(deptHeadcountSchema)
      .optional()
      .describe("[org] Per-department / per-function headcount + delta"),
    inflow: z.array(talentFlowSchema).optional().describe("[org] Where recent hires came FROM"),
    outflow: z.array(talentFlowSchema).optional().describe("[org] Where recent leavers went TO"),
    tenure: z.string().optional().describe("[org] e.g. '平均在职 1.9 年 · 净流入 +36 人（近 12 个月）'"),
    // hiring
    hiringRhythm: z.array(z.number()).optional().describe("[hiring] JD-posting volume over recent periods (sparkline)"),
    roleAging: z.array(roleAgingSchema).optional().describe("[hiring] Open roles + how long each has been open"),
    salaryBands: z.array(salaryBandSchema).optional().describe("[hiring] Salary bands (万/年), higher point first"),
    // reputation
    risks: z
      .array(companyRiskSchema)
      .optional()
      .describe("[reputation] Risk history (equity / litigation / negative press)"),
    reviews: companyReviewsSchema
      .optional()
      .describe("[reputation] Employee-review score + trend + positives/negatives"),
  })
  .superRefine((val, ctx) => {
    // Reject fields that belong to a section other than the chosen one (what the
    // discriminated union used to enforce at the type level).
    for (const [section, fields] of Object.entries(DOSSIER_SECTION_FIELDS)) {
      if (section === val.section) continue;
      for (const field of fields) {
        if (val[field as keyof typeof val] !== undefined) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [field],
            message: `"${field}" belongs to section "${section}", not "${val.section}" — only pass fields for the chosen section`,
          });
        }
      }
    }
  });

export type SaveDossierSectionInput = z.infer<typeof saveDossierSectionSchema>;

// ── API request bodies ──

/** Claim / reassign an opportunity to a consultant. */
export const claimOpportunitySchema = z.object({
  ownerId: z.string().min(1),
});

export type ClaimOpportunityInput = z.infer<typeof claimOpportunitySchema>;

/**
 * Focus a manual enrichment kickoff on a single gap instead of the whole dossier.
 * Both fields optional — an empty object means "the whole dossier" (legacy behavior).
 * Drives the per-slot「AI 补齐」affordance (see docs/info-completion-gap-fill-design.md).
 */
export const enrichFocusSchema = z.object({
  section: z.enum(["insight", "pitch", "org", "hiring", "reputation"]).optional(),
  field: z.string().max(60).optional(),
});

export type EnrichFocusInput = z.infer<typeof enrichFocusSchema>;
