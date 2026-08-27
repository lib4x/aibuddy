/**
 * Workbench tool group — 6 tools from 1 config (`workbench`).
 *
 *   workbench_find_company   — S2: dedupe lookup (credit-code / domain / name).
 *   workbench_upsert_company — create or update a company (Tier A identity).
 *   workbench_record_signal  — S4: attach a dated signal (idempotent) → auto-
 *                              spawns an opportunity + rescores the company.
 *   workbench_get_company    — read the company's identity, signals, and dossier.
 *   workbench_save_research  — persist public-web research and synthesis.
 *   workbench_save_dossier   — persist a sourced deep-dossier section.
 *
 * This is the agent-facing surface of the "signal → auto-file" loop. Judgment is
 * the AGENT's: find_company hands back candidates; the agent decides match-vs-
 * create and calls upsert accordingly. The service never guesses a merge.
 *
 * Backed by the injected `workbenchService`. Absent (tier without the tool /
 * desktop / isolated tests) → createTools returns {} and the group is dropped.
 */

import type { ToolSet } from "ai";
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
import type { GroupToolConfig, ToolContext, WorkbenchAccess } from "@aibuddy/tool";
import { defineTool, modelInputSchema, scenarioBindings } from "@aibuddy/tool";

/**
 * `companyId` is OPTIONAL on the two single-company enrich tools (get / save_research):
 * a background enrich run is scoped to one company via `context.scenario` (enrich /
 * deep_enrich), so the model needn't carry the raw id. Supplied id wins; else fall
 * back to the scenario binding; error if neither — never silently target the wrong company.
 */
const COMPANY_ID_SCOPE_NOTE = `\`companyId\` is optional in a company-scoped run. Omit it to use the scoped company; provide it only to target another company.`;

const scopedCompanyIdSchema = z
  .string()
  .min(1)
  .optional()
  .describe("Company id. Optional when the run is scoped to a company (see the tool note); omit to use it.");

function resolveScopedCompanyId(supplied: string | undefined, ctx: Pick<ToolContext, "scenario">): string {
  const companyId = supplied ?? scenarioBindings(ctx.scenario).companyId;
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

const FIND_COMPANY_DESCRIPTION = `Find existing companies before creating one.

Search with any of: \`creditCode\` (统一社会信用代码; strongest key), \`domain\` (website host), or \`name\`. A credit-code or domain match returns one definitive candidate; a name search returns up to 10 fuzzy candidates.

Inspect the identity fields and decide whether to update or create. Prefer a new company over an uncertain merge.`;

const UPSERT_COMPANY_DESCRIPTION = `Create or update a company.

- Unscoped run: omit \`id\` to create; provide an \`id\` returned by \`workbench_find_company\` to update.
- Company-scoped run: omit \`id\` to update the scoped company; provide \`id\` only to target another company.

Only \`name\` is required. Fill only Tier A identity fields supported by the source: industry, stage, city, headcount, founded year, investors, unified social credit code, domain, and aliases. Never invent unknown values. New companies receive \`needs_review\` status.`;

const RECORD_SIGNAL_DESCRIPTION = `Attach a dated market signal to a company and refresh its opportunity score.

Provide \`companyId\`, \`type\`, \`impact\`, \`occurredAt\` (ISO date), \`title\`, \`source\`, \`confidence\`, and \`impliedRoles\`.

The operation is idempotent by source event. Supply \`dedupeKey\`, or omit it to derive one from source, date, and title. Re-recording the same event is a no-op. A new signal automatically creates an opportunity when needed.`;

const SAVE_RESEARCH_DESCRIPTION = `Save public-web research and synthesis for a company.

Store the opportunity \`insight\` (verdict, reasoning, and suggested action), \`pitch\`, and \`culture\` dimensions. Ground every culture dimension in an evidence excerpt; never hallucinate.

Do not store deep dossier data here, including headcount history, org charts, salary bands, or employee reviews. Those belong in \`workbench_save_dossier_section\` after a targeted careers-site pass or manual entry.

Add a section to \`exhaustedSections\` only after attempting public-web research and finding no reliable evidence for it. Do not mark a section that you did not attempt. This flags the section for targeted collection or manual entry.

${COMPANY_ID_SCOPE_NOTE}`;

const GET_COMPANY_DESCRIPTION = `Read a company's full 360 before enriching it.

Returns identity fields, filed signals used for the opportunity verdict, existing dossier data, and each section's status: \`pending\`, \`public_exhausted\`, or \`confirmed\`. Use the statuses to avoid repeating or overwriting completed research.

${COMPANY_ID_SCOPE_NOTE}`;

const SAVE_DOSSIER_DESCRIPTION = `Save one deep dossier section from a targeted source: the company's public careers site, its ATS job board, or manual entry.

Choose \`section\`:
- \`org\`: headcount trend, departments, inflow, outflow, and tenure.
- \`hiring\`: hiring rhythm, role aging, and salary bands.
- \`reputation\`: risks and reviews.

Include only fields supported by the source and provide one top-level \`evidence\` note identifying the source of the submitted section. Never guess. Treat data available only through login-walled sites such as LinkedIn, 脉脉, BOSS直聘, 猎聘, or 看准网 as manual-entry data. Saving marks the section \`confirmed\`.

Use \`workbench_save_research\` for public synthesis (insight, pitch, and culture), not for this deep dossier data.

${COMPANY_ID_SCOPE_NOTE}`;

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
        inputSchema: modelInputSchema(findCompanyQuerySchema),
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
        inputSchema: modelInputSchema(upsertCompanySchema),
        execute: async (input, { context }) => {
          // Scope fallback: an omitted id in a scoped run → update the scoped company.
          // Unscoped run (no scenario binding) keeps the create-on-missing-id semantics.
          const id = input.id ?? scenarioBindings(context.scenario).companyId;
          const company = await service.upsertCompany({ ...input, id });
          return { id: company.id, name: company.name, status: company.status };
        },
      }),

      [TOOL_NAME_WORKBENCH_RECORD_SIGNAL]: defineTool({
        description: RECORD_SIGNAL_DESCRIPTION,
        inputSchema: modelInputSchema(recordSignalSchema),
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
        inputSchema: modelInputSchema(saveCompanyResearchSchema.extend({ companyId: scopedCompanyIdSchema })),
        execute: async (input, { context }) => {
          const companyId = resolveScopedCompanyId(input.companyId, context);
          const company = await service.saveCompanyResearch({ ...input, companyId });
          return { id: company.id, name: company.name, status: company.status };
        },
      }),

      [TOOL_NAME_WORKBENCH_GET_COMPANY]: defineTool({
        description: GET_COMPANY_DESCRIPTION,
        inputSchema: modelInputSchema(getCompanyInputSchema.extend({ companyId: scopedCompanyIdSchema })),
        execute: (input, { context }) => service.getCompanyDetail(resolveScopedCompanyId(input.companyId, context)),
      }),

      [TOOL_NAME_WORKBENCH_SAVE_DOSSIER]: defineTool({
        description: SAVE_DOSSIER_DESCRIPTION,
        inputSchema: modelInputSchema(saveDossierSectionSchema),
        execute: async (input, { context }) => {
          const companyId = resolveScopedCompanyId(input.companyId, context);
          const company = await service.saveDossierSection({ ...input, companyId });
          return { id: company.id, name: company.name, status: company.status };
        },
      }),
    };
  },
};
