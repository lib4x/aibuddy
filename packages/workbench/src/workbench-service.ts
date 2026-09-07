import {
  freshnessScore,
  normalizeFacetValue,
  scoreOpportunity,
  SIGNAL_IMPACT_STRENGTH,
  type Company,
  type CompanyDetail,
  type CompanyDossier,
  type DataStatus,
  type DossierSection,
  type FindCompanyQuery,
  type Opportunity,
  type RecordSignalInput,
  type ReviewQueueItem,
  type SaveCompanyResearchInput,
  type SaveDossierSectionInput,
  type UpsertCompanyInput,
} from "@aibuddy/common";
import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";
// recordSignal's result contract is owned by workbench.tool's port — see agent/tools/ports.ts.
import type { RecordSignalResult } from "@aibuddy/tool";

import type { WorkbenchRepository } from "./workbench-repository";

const log = getLogger("workbench-service");

/** Deterministic idempotency key when the caller doesn't supply one. */
function deriveDedupeKey(source: string, occurredAt: string, title: string): string {
  return `${source}|${occurredAt}|${title}`;
}

/** A dossier with everything empty — the base enrichment merges public findings into. */
function emptyDossier(companyId: string, now: string): CompanyDossier {
  return {
    companyId,
    insight: { verdict: "", confidence: "low", reasons: [], suggestedAction: "" },
    pitch: { opener: "", attractions: [], risks: [] },
    headcountTrend: [],
    departments: [],
    inflow: [],
    outflow: [],
    tenure: "",
    hiringRhythm: [],
    roleAging: [],
    salaryBands: [],
    vendors: [],
    risks: [],
    reviews: { score: "", trend: "", positives: [], negatives: [] },
    touches: [],
    similar: [],
    status: "needs_review",
    updatedAt: now,
  };
}

/** Outcome of recording a signal: the (new or pre-existing) signal, the opportunity it spawned, and whether it was a duplicate. */

/**
 * Public contract of the workbench service — the radar/360 read surface PLUS the
 * "signal → auto-file" ingestion primitives the agent tools call.
 *
 * Ingestion split: `findCompanyCandidates` does deterministic dedupe lookups and
 * hands the agent candidates to ADJUDICATE (the LLM decides match-vs-create — the
 * service never guesses a merge). `upsertCompany` applies that decision.
 * `recordSignal` is idempotent, spawns an opportunity, and refreshes the score.
 * The composite score uses the shared `scoreOpportunity` (one impl with the UI).
 */
export interface WorkbenchService {
  listCompanies(): Promise<Company[]>;
  getCompanyDetail(companyId: string): Promise<CompanyDetail>;
  /** Link the intel task to this company (find-or-create + resume anchor), or `null` to clear a dangling link (task deleted). */
  setIntelTask(companyId: string, taskId: string | null): Promise<void>;
  listOpportunities(): Promise<Opportunity[]>;
  claimOpportunity(opportunityId: string, ownerId: string): Promise<Opportunity>;

  // ── Ingestion (S2 + S4) ──
  /** S2: dedupe lookups by credit-code / domain / name → candidates for the agent to adjudicate. */
  findCompanyCandidates(query: FindCompanyQuery): Promise<Company[]>;
  /** Create (no id) or update (with id) a company. New companies land `needs_review`. */
  upsertCompany(input: UpsertCompanyInput): Promise<Company>;
  /** S4: attach a signal (idempotent), spawn an opportunity, refresh the company score. */
  recordSignal(input: RecordSignalInput): Promise<RecordSignalResult>;

  /**
   * Mark a company's dossier `enriching` so the 360 can show "富化中" and a second
   * trigger is a no-op while a pass is in flight. Idempotent: `started: false` when
   * a pass is already running (caller must NOT spawn a duplicate task). Creates an
   * empty dossier if none exists yet. Returns the fresh 360 payload for the caller.
   */
  beginEnrichment(companyId: string): Promise<{ started: boolean; detail: CompanyDetail }>;
  /**
   * Clear a stuck `enriching` flag when the enrich task ended WITHOUT calling
   * `saveCompanyResearch` (agent error / no findings). No-op if the pass already
   * wrote real results (status is no longer `enriching`). Prevents a永久 "富化中".
   */
  finalizeEnrichment(companyId: string): Promise<void>;

  /**
   * Enrichment: save PUBLIC research (verdict / pitch / culture) — merges into the
   * dossier + company. The deep dossier (headcount/org/salary/reviews) is untouched
   * and stays empty until the targeted careers-site pass or manual entry fills it.
   */
  saveCompanyResearch(
    input: SaveCompanyResearchInput,
    meta?: { filledBy?: "ai" | "human"; source?: string },
  ): Promise<Company>;

  /**
   * Deep enrichment: save a dossier section (`org` / `hiring` / `reputation`) sourced
   * by the TARGETED pass (the company's own careers site / manual). Merges the section's
   * arrays into the dossier and flips its `sectionStatus` to `confirmed`. Only the
   * fields the caller supplies overwrite; the rest of the dossier is untouched.
   * `meta.filledBy` records who wrote it for the 谁补的 badge — defaults to `ai`
   * (the agent enrichment pass is the default caller; the manual route passes `human`).
   */
  saveDossierSection(input: SaveDossierSectionInput, meta?: { filledBy?: "ai" | "human" }): Promise<Company>;

  // ── Human review (the backstop for auto-filed companies) ──
  /** The `needs_review` companies + the signals that caused each, for the reviewer to judge. */
  listReviewQueue(): Promise<ReviewQueueItem[]>;
  /** Confirm an auto-filed company's identity → status `confirmed`. */
  confirmCompany(companyId: string): Promise<Company>;
  /** Reject an auto-filed company → hard-delete it (cascades to its signals + opportunities). */
  rejectCompany(companyId: string): Promise<void>;
}

export function createWorkbenchService(repo: WorkbenchRepository): WorkbenchService {
  return {
    async listCompanies(): Promise<Company[]> {
      return repo.listCompanies();
    },

    async getCompanyDetail(companyId: string): Promise<CompanyDetail> {
      const company = await repo.getCompany(companyId);
      if (!company) throw AppError.notFound("Company not found");
      const [dossier, signals] = await Promise.all([repo.getDossier(companyId), repo.listSignalsByCompany(companyId)]);
      return { company, dossier, signals };
    },

    async setIntelTask(companyId: string, taskId: string | null): Promise<void> {
      await repo.updateCompany(companyId, { intelTaskId: taskId });
      log.info("workbench.company.intel_task_linked", { companyId, taskId });
    },

    async listOpportunities(): Promise<Opportunity[]> {
      return repo.listOpportunities();
    },

    async claimOpportunity(opportunityId: string, ownerId: string): Promise<Opportunity> {
      const existing = await repo.getOpportunity(opportunityId);
      if (!existing) throw AppError.notFound("Opportunity not found");
      const updated = await repo.setOpportunityOwner(opportunityId, ownerId);
      log.info("workbench.opportunity.claimed", { opportunityId, ownerId });
      return updated;
    },

    async findCompanyCandidates(query: FindCompanyQuery): Promise<Company[]> {
      // Strongest key first: an exact credit-code / domain hit is definitive.
      if (query.creditCode) {
        const hit = await repo.findCompanyByCreditCode(query.creditCode);
        if (hit) return [hit];
      }
      if (query.domain) {
        const hit = await repo.findCompanyByDomain(query.domain);
        if (hit) return [hit];
      }
      if (query.name) return repo.findCompaniesByName(query.name);
      return [];
    },

    async upsertCompany(input: UpsertCompanyInput): Promise<Company> {
      const { id, ...fields } = input;
      // Normalize short facet columns on write — enrichment may emit verbose free-text
      // with annotations ("人工智能（…）", "已上市（…）"); keep the DB + filter facet clean.
      if (fields.industry !== undefined) fields.industry = normalizeFacetValue(fields.industry);
      if (fields.stage !== undefined) fields.stage = normalizeFacetValue(fields.stage);
      if (id) {
        const existing = await repo.getCompany(id);
        if (!existing) throw AppError.notFound("Company not found");
        const updated = await repo.updateCompany(id, fields);
        log.info("workbench.company.updated", { companyId: id });
        return updated;
      }
      // New auto-filed company → needs_review (conservative: a human confirms the entity).
      const created = await repo.createCompany({ ...fields, status: "needs_review" });
      log.info("workbench.company.created", { companyId: created.id, name: created.name });
      return created;
    },

    async recordSignal(input: RecordSignalInput): Promise<RecordSignalResult> {
      const company = await repo.getCompany(input.companyId);
      if (!company) throw AppError.notFound("Company not found");

      const dedupeKey = input.dedupeKey ?? deriveDedupeKey(input.source, input.occurredAt, input.title);
      const dup = await repo.findSignalByDedupeKey(dedupeKey);
      if (dup) {
        log.info("workbench.signal.deduped", { companyId: input.companyId, dedupeKey });
        return { signal: dup, opportunity: null, deduped: true };
      }

      const nowIso = new Date().toISOString();
      const signal = await repo.createSignal({
        companyId: input.companyId,
        type: input.type,
        impact: input.impact,
        occurredAt: input.occurredAt,
        discoveredAt: nowIso,
        title: input.title,
        detail: input.detail ?? "",
        impliedRoles: input.impliedRoles ?? [],
        dedupeKey,
        provenance: {
          source: input.source,
          confidence: input.confidence,
          evidence: input.evidence,
          sourceUrl: input.sourceUrl,
          fetchedAt: nowIso,
        },
      });

      // S4 scoring. `fit` needs OUR talent-pool / delivery data we don't have yet,
      // so it's left pending (0) and flagged — s + f (65% of weight) still rank it.
      const signalStrength = SIGNAL_IMPACT_STRENGTH[input.impact];
      const freshness = freshnessScore(nowIso, Date.now());
      // fitPending 必须传给算分：与下面写库的 fitPending: true 是同一个事实，
      // 漏传会让服务端算出 61 分上限，而前端按归一化算出 94 分 —— 两边对不上。
      const total = scoreOpportunity({ signalStrength, freshness, fit: 0, fitPending: true });

      const opportunity = await repo.createOpportunity({
        companyId: input.companyId,
        signalId: signal.id,
        signalType: input.type,
        title: input.title,
        summary: input.detail ?? "",
        discoveredAt: nowIso,
        source: input.source,
        signalStrength,
        freshness,
        fit: 0,
        fitPending: true,
        relatedRoles: input.impliedRoles ?? [],
        stage: "radar",
      });

      // Aggregate company score = the hottest opportunity so far (incremental max).
      const nextScore = Math.max(company.score ?? 0, total);
      if (nextScore !== company.score) {
        await repo.updateCompany(input.companyId, { score: nextScore });
      }

      log.info("workbench.signal.recorded", {
        companyId: input.companyId,
        signalId: signal.id,
        opportunityId: opportunity.id,
        total,
      });
      return { signal, opportunity, deduped: false };
    },

    async beginEnrichment(companyId: string): Promise<{ started: boolean; detail: CompanyDetail }> {
      const company = await repo.getCompany(companyId);
      if (!company) throw AppError.notFound("Company not found");
      const [existing, signals] = await Promise.all([repo.getDossier(companyId), repo.listSignalsByCompany(companyId)]);
      // A pass is already in flight — don't spawn a second task, just report state.
      if (existing?.status === "enriching") {
        return { started: false, detail: { company, dossier: existing, signals } };
      }
      const now = new Date().toISOString();
      const base = existing ?? emptyDossier(companyId, now);
      const dossier: CompanyDossier = { ...base, status: "enriching", updatedAt: now };
      await repo.upsertDossier(dossier);
      log.info("workbench.company.enrich_started", { companyId });
      return { started: true, detail: { company, dossier, signals } };
    },

    async finalizeEnrichment(companyId: string): Promise<void> {
      const existing = await repo.getDossier(companyId);
      // saveCompanyResearch already moved it off `enriching` on success — nothing to do.
      if (existing?.status !== "enriching") return;
      await repo.upsertDossier({ ...existing, status: "needs_review", updatedAt: new Date().toISOString() });
      log.info("workbench.company.enrich_finalized_stuck", { companyId });
    },

    async saveCompanyResearch(
      input: SaveCompanyResearchInput,
      meta?: { filledBy?: "ai" | "human"; source?: string },
    ): Promise<Company> {
      const company = await repo.getCompany(input.companyId);
      if (!company) throw AppError.notFound("Company not found");

      if (input.culture) {
        await repo.updateCompany(input.companyId, { culture: input.culture });
      }

      const exhausted = input.exhaustedSections ?? [];
      if (input.insight || input.pitch || exhausted.length > 0) {
        const now = new Date().toISOString();
        const base = (await repo.getDossier(input.companyId)) ?? emptyDossier(input.companyId, now);
        // Cascade markers: exhausted first, then filled overrides (a section can't be both).
        const sectionStatus: Partial<Record<DossierSection, DataStatus>> = { ...base.sectionStatus };
        for (const s of exhausted) sectionStatus[s] = "public_exhausted";
        if (input.insight) sectionStatus.insight = "confirmed";
        if (input.pitch) sectionStatus.pitch = "confirmed";
        // Stamp who filled it (default `ai` — the enrich pass; the manual route passes `human`).
        const prov = { filledBy: meta?.filledBy ?? "ai", source: meta?.source ?? "", fetchedAt: now } as const;
        const sectionProvenance = { ...base.sectionProvenance };
        if (input.insight) sectionProvenance.insight = prov;
        if (input.pitch) sectionProvenance.pitch = prov;
        const merged: CompanyDossier = {
          ...base,
          companyId: input.companyId,
          insight: input.insight ?? base.insight,
          pitch: input.pitch ?? base.pitch,
          sectionStatus,
          sectionProvenance,
          status: "needs_review",
          updatedAt: now,
        };
        await repo.upsertDossier(merged);
      }

      log.info("workbench.company.enriched", {
        companyId: input.companyId,
        wroteInsight: Boolean(input.insight),
        wrotePitch: Boolean(input.pitch),
        wroteCulture: Boolean(input.culture),
      });
      return (await repo.getCompany(input.companyId)) ?? company;
    },

    async saveDossierSection(input: SaveDossierSectionInput, meta?: { filledBy?: "ai" | "human" }): Promise<Company> {
      const { companyId } = input;
      if (!companyId) throw AppError.validation("companyId is required");
      const company = await repo.getCompany(companyId);
      if (!company) throw AppError.notFound("Company not found");

      const now = new Date().toISOString();
      const base = (await repo.getDossier(companyId)) ?? emptyDossier(companyId, now);
      let merged: CompanyDossier = { ...base, companyId };
      // Only the arrays the caller sourced overwrite; the rest of the dossier stays.
      if (input.section === "org") {
        // Normalize department names to a short facet token on write — schema caps the
        // length, this strips any annotation ("算法（含AI/机器人）" → "算法") so the bars
        // stay clean and never char-wrap in a narrow column.
        const departments = input.departments?.map((d) => ({ ...d, name: normalizeFacetValue(d.name, 20) }));
        merged = {
          ...merged,
          headcountTrend: input.headcountTrend ?? base.headcountTrend,
          departments: departments ?? base.departments,
          inflow: input.inflow ?? base.inflow,
          outflow: input.outflow ?? base.outflow,
          tenure: input.tenure ?? base.tenure,
        };
      } else if (input.section === "hiring") {
        merged = {
          ...merged,
          hiringRhythm: input.hiringRhythm ?? base.hiringRhythm,
          roleAging: input.roleAging ?? base.roleAging,
          salaryBands: input.salaryBands ?? base.salaryBands,
        };
      } else {
        merged = {
          ...merged,
          risks: input.risks ?? base.risks,
          reviews: input.reviews ?? base.reviews,
        };
      }
      const sectionStatus: Partial<Record<DossierSection, DataStatus>> = { ...base.sectionStatus };
      sectionStatus[input.section] = "confirmed";
      merged.sectionStatus = sectionStatus;
      // Stamp who filled it for the 谁补的 badge (section-level). Default `ai` — the
      // agent enrichment pass is the default caller; the manual route passes `human`.
      merged.sectionProvenance = {
        ...base.sectionProvenance,
        [input.section]: { filledBy: meta?.filledBy ?? "ai", source: input.evidence, fetchedAt: now },
      };
      merged.status = "needs_review";
      merged.updatedAt = now;
      await repo.upsertDossier(merged);

      log.info("workbench.company.dossier_section_saved", { companyId, section: input.section });
      return (await repo.getCompany(companyId)) ?? company;
    },

    async listReviewQueue(): Promise<ReviewQueueItem[]> {
      const companies = await repo.listCompaniesByStatus("needs_review");
      return Promise.all(
        companies.map(async (company) => ({ company, signals: await repo.listSignalsByCompany(company.id) })),
      );
    },

    async confirmCompany(companyId: string): Promise<Company> {
      const existing = await repo.getCompany(companyId);
      if (!existing) throw AppError.notFound("Company not found");
      const updated = await repo.updateCompany(companyId, { status: "confirmed" });
      log.info("workbench.company.confirmed", { companyId });
      return updated;
    },

    async rejectCompany(companyId: string): Promise<void> {
      const existing = await repo.getCompany(companyId);
      if (!existing) throw AppError.notFound("Company not found");
      await repo.deleteCompany(companyId);
      log.info("workbench.company.rejected", { companyId });
    },
  };
}
