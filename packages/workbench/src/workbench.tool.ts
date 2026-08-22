/**
 * Workbench ingestion tool group — 3 tools from 1 config (`workbench`).
 *
 *   workbench_find_company   — S2: dedupe lookup (credit-code / domain / name).
 *   workbench_upsert_company — create or update a company (Tier A identity).
 *   workbench_record_signal  — S4: attach a dated signal (idempotent) → auto-
 *                              spawns an opportunity + rescores the company.
 *
 * This is the agent-facing surface of the "signal → auto-file" loop. Judgment is
 * the AGENT's: find_company hands back candidates; the agent decides match-vs-
 * create and calls upsert accordingly. The service never guesses a merge.
 *
 * Backed by the injected `workbenchService`. Absent (tier without the tool /
 * desktop / isolated tests) → createTools returns {} and the group is dropped.
 */

import type { ToolSet } from "ai";
import { zodSchema } from "ai";
import { z } from "zod";

import {
  findCompanyQuerySchema,
  getCompanyInputSchema,
  recordSignalSchema,
  saveCompanyResearchSchema,
  saveDossierSectionSchema,
  upsertCompanySchema,
} from "@aibuddy/common";
import {
  TOOL_NAME_WORKBENCH_FIND_COMPANY,
  TOOL_NAME_WORKBENCH_GET_COMPANY,
  TOOL_NAME_WORKBENCH_RECORD_SIGNAL,
  TOOL_NAME_WORKBENCH_SAVE_DOSSIER,
  TOOL_NAME_WORKBENCH_SAVE_RESEARCH,
  TOOL_NAME_WORKBENCH_UPSERT_COMPANY,
} from "@aibuddy/common/ai/constants";

import { AppError } from "@aibuddy/errors";
import type { WorkbenchAccess } from "@aibuddy/tool";
import type { ToolContext } from "@aibuddy/tool";
import { defineTool } from "@aibuddy/tool";
import type { GroupToolConfig } from "@aibuddy/tool";

/**
 * `companyId` is OPTIONAL on the two single-company enrich tools (get / save_research):
 * a background enrich run is scoped to one company via `context.runScope.companyId`, so
 * the model needn't carry the raw id. Supplied id wins; else fall back to the run scope;
 * error if neither — never silently target the wrong company.
 */
const COMPANY_ID_SCOPE_NOTE =
  " `companyId` is optional when the run is already scoped to a company (background enrich runs are) — omit it to use the run's company; supply it only to target a different one.";

const scopedCompanyIdSchema = z
  .string()
  .min(1)
  .optional()
  .describe("Company id. Optional when the run is scoped to a company (see the tool note); omit to use it.");

function resolveScopedCompanyId(supplied: string | undefined, ctx: Pick<ToolContext, "runScope">): string {
  const companyId = supplied ?? ctx.runScope?.companyId;
  if (!companyId) {
    throw AppError.validation("companyId is required — none supplied and this run has no company scope");
  }
  return companyId;
}

const WORKBENCH_WORKFLOW = `### Workbench ingestion: \`workbench_find_company\`, \`workbench_upsert_company\`, \`workbench_record_signal\`

Turn a market signal (funding, hiring surge, exec change, tender, layoffs, employer-brand) into a filed company + a scored opportunity. Always in this order:

1. **workbench_find_company** — before creating anything, look up the company by \`creditCode\` (统一社会信用代码, strongest), \`domain\`, or \`name\`. It returns candidates.
2. **Decide match vs. create — conservatively.** Match an existing company ONLY when the identity evidence is unambiguous (credit-code/domain match, or an exact name with corroborating city/industry). If you are unsure, or several candidates fit, CREATE A NEW company — a duplicate can be merged later; a wrong merge corrupts data. New companies are filed as \`needs_review\` for a human.
3. **workbench_upsert_company** — pass \`id\` to update the matched company (fill in Tier A facts the signal revealed), or omit \`id\` to create. Fill only what the source gives; leave unknowns out — never invent a credit code, headcount, or founding year.
4. **workbench_record_signal** — attach the signal to the company id. This is idempotent (same source event won't double-file) and automatically creates the opportunity and refreshes the company's score. \`fit\` is left pending (our talent-pool data isn't wired yet) — that's expected.`;

const FIND_COMPANY_DESCRIPTION = `Look up existing companies to dedupe BEFORE creating one. Give any of: \`creditCode\` (统一社会信用代码 — the strongest key), \`domain\` (website host), or \`name\`. A credit-code or domain hit is definitive (returns that one company); a name search returns up to 10 fuzzy candidates. Read the candidates' identity fields and decide match-vs-create yourself — prefer creating a new company over an uncertain merge.`;

const UPSERT_COMPANY_DESCRIPTION = `Create a company (omit \`id\`) or update one (pass \`id\` from find_company). Only \`name\` is required; fill the Tier A identity fields the source actually gives (industry, stage, city, headcount, foundedYear, investors, unifiedSocialCreditCode, domain, aliases). Do NOT invent unknown fields. New companies are filed \`needs_review\` for a human to confirm. NOTE: in a run scoped to a company (a background enrich run), an omitted \`id\` UPDATES the scoped company (not create) — so to fill the scoped company's Tier-A, just omit \`id\`; pass an explicit \`id\` only to target a different company. In an unscoped run, an omitted \`id\` still means create.`;

const RECORD_SIGNAL_DESCRIPTION = `Attach a dated market signal to a company (by \`companyId\`). Idempotent on the source event (dedupeKey; derived from source+date+title if omitted) — recording the same event twice is a no-op. Recording a signal automatically creates a scored opportunity and refreshes the company's score. Provide \`type\`, \`impact\`, \`occurredAt\` (ISO date), \`title\`, \`source\`, \`confidence\`, and the roles the signal implies hiring for (\`impliedRoles\`).`;

const SAVE_RESEARCH_DESCRIPTION = `Save PUBLIC research findings for a company (by \`companyId\`): the opportunity \`insight\` (verdict + reasoning + suggested action, synthesized from its signals + public info), the \`pitch\`, and \`culture\` dimensions (each WITH an evidence excerpt — no hallucination). This fills the 商机结论 / pitch / culture sections. Do NOT put deep data here (headcount / org chart / salary bands / employee reviews) — that is out of scope for this open-web pass (it belongs to the targeted careers-site pass via workbench_save_dossier_section, or to manual entry) and must stay empty, not be guessed.${COMPANY_ID_SCOPE_NOTE}`;

const GET_COMPANY_DESCRIPTION = `Read a company's full 360 by \`companyId\`: its identity fields, the signals already on file (the seed for the opportunity verdict), and its dossier (what's already filled + each section's status: pending / public_exhausted / confirmed). READ THIS BEFORE ENRICHING — it tells you the signals to reason over and which sections are already done or already flagged for the targeted careers-site pass, so you don't redo or overwrite.${COMPANY_ID_SCOPE_NOTE}`;

const SAVE_DOSSIER_DESCRIPTION = `Save a deep dossier section sourced by the TARGETED pass — the company's own public careers site / ATS job board, or manual entry. Pick \`section\`: "org" (headcountTrend / departments / inflow / outflow / tenure), "hiring" (hiringRhythm / roleAging / salaryBands), or "reputation" (risks / reviews). Pass ONLY the arrays you actually sourced, each with an \`evidence\` note saying where it came from — never guess. Login-walled sites (LinkedIn / 脉脉 / BOSS直聘 / 猎聘 / 看准网) are out of scope; fields whose only source is one of those are manual-entry items. Saving flips that section's status to \`confirmed\`. This is the counterpart to save_research: save_research holds the PUBLIC synthesis (insight / pitch / culture); this holds the deep data that open-web research marked \`public_exhausted\`.${COMPANY_ID_SCOPE_NOTE}`;

export const workbenchServerConfig: GroupToolConfig<{ workbenchService?: WorkbenchAccess }> = {
  name: "workbench",

  instructions: async (deps) => {
    return deps.workbenchService ? WORKBENCH_WORKFLOW : "";
  },

  createTools: async (deps): Promise<ToolSet> => {
    const { workbenchService } = deps;
    if (!workbenchService) return {};
    const service: WorkbenchAccess = workbenchService;

    return {
      [TOOL_NAME_WORKBENCH_FIND_COMPANY]: defineTool({
        description: FIND_COMPANY_DESCRIPTION,
        inputSchema: zodSchema(findCompanyQuerySchema),
        execute: async (query) => {
          const candidates = await service.findCompanyCandidates(query);
          return {
            candidates: candidates.map((c) => ({
              id: c.id,
              name: c.name,
              unifiedSocialCreditCode: c.unifiedSocialCreditCode ?? null,
              domain: c.domain ?? null,
              city: c.city,
              industry: c.industry,
              status: c.status,
            })),
          };
        },
      }),

      [TOOL_NAME_WORKBENCH_UPSERT_COMPANY]: defineTool({
        description: UPSERT_COMPANY_DESCRIPTION,
        inputSchema: zodSchema(upsertCompanySchema),
        execute: async (input, { context }) => {
          // Scope fallback: an omitted id in a scoped run → update the scoped company.
          // Unscoped run (runScope absent) keeps the create-on-missing-id semantics.
          const id = input.id ?? context.runScope?.companyId;
          const company = await service.upsertCompany({ ...input, id });
          return { id: company.id, name: company.name, status: company.status };
        },
      }),

      [TOOL_NAME_WORKBENCH_RECORD_SIGNAL]: defineTool({
        description: RECORD_SIGNAL_DESCRIPTION,
        inputSchema: zodSchema(recordSignalSchema),
        execute: async (input) => {
          const { signal, opportunity, deduped } = await service.recordSignal(input);
          return {
            deduped,
            signalId: signal.id,
            opportunityId: opportunity?.id ?? null,
          };
        },
      }),

      [TOOL_NAME_WORKBENCH_SAVE_RESEARCH]: defineTool({
        description: SAVE_RESEARCH_DESCRIPTION,
        inputSchema: zodSchema(saveCompanyResearchSchema.extend({ companyId: scopedCompanyIdSchema })),
        execute: async (input, { context }) => {
          const companyId = resolveScopedCompanyId(input.companyId, context);
          const company = await service.saveCompanyResearch({ ...input, companyId });
          return { id: company.id, name: company.name, status: company.status };
        },
      }),

      [TOOL_NAME_WORKBENCH_GET_COMPANY]: defineTool({
        description: GET_COMPANY_DESCRIPTION,
        inputSchema: zodSchema(getCompanyInputSchema.extend({ companyId: scopedCompanyIdSchema })),
        execute: (input, { context }) => service.getCompanyDetail(resolveScopedCompanyId(input.companyId, context)),
      }),

      [TOOL_NAME_WORKBENCH_SAVE_DOSSIER]: defineTool({
        description: SAVE_DOSSIER_DESCRIPTION,
        inputSchema: zodSchema(saveDossierSectionSchema),
        execute: async (input, { context }) => {
          const companyId = resolveScopedCompanyId(input.companyId, context);
          const company = await service.saveDossierSection({ ...input, companyId });
          return { id: company.id, name: company.name, status: company.status };
        },
      }),
    };
  },
};
