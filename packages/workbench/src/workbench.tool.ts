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
  TOOL_NAME_WORKBENCH_LIST_JOBS,
  TOOL_NAME_WORKBENCH_RECORD_SIGNAL,
  TOOL_NAME_WORKBENCH_SAVE_DOSSIER,
  TOOL_NAME_WORKBENCH_SAVE_RESEARCH,
  TOOL_NAME_WORKBENCH_UPSERT_COMPANY,
} from "@aibuddy/common/ai/constants";
import { AppError } from "@aibuddy/errors";
import type { GroupToolConfig, MatchingAccess, ToolContext, WorkbenchAccess } from "@aibuddy/tool";
import { defineTool, modelInputSchema } from "@aibuddy/tool";

/**
 * `companyId` is optional on single-company tools. A company-scoped run uses its
 * scenario binding and rejects a different supplied id, so the model cannot silently
 * cross the scope boundary. Unscoped ingestion runs still require an explicit id.
 */
const COMPANY_ID_SCOPE_NOTE = `\`companyId\` is optional in a company-scoped run.
Omit it to use the scoped company; targeting another company is rejected.`;

const scopedCompanyIdSchema = z
  .string()
  .min(1)
  .optional()
  .describe("Company id. Optional when the run is scoped to a company (see the tool note); omit to use it.");

function resolveScopedCompanyId(supplied: string | undefined, ctx: Pick<ToolContext, "scenario">): string {
  const scoped = ctx.scenario?.bindings.companyId;
  if (scoped && supplied && supplied !== scoped) {
    throw AppError.validation("This run is scoped to one company — omit companyId to use the bound company");
  }
  const companyId = supplied ?? scoped;
  if (!companyId) {
    throw AppError.validation("companyId is required — none supplied and this run has no company scope");
  }
  return companyId;
}

function resolveScopedCompanyTargetId(
  supplied: string | undefined,
  ctx: Pick<ToolContext, "scenario">,
): string | undefined {
  const scoped = ctx.scenario?.bindings.companyId;
  if (scoped && supplied && supplied !== scoped) {
    throw AppError.validation("This run is scoped to one company — omit id to use the bound company");
  }
  return supplied ?? scoped;
}

const WORKBENCH_WORKFLOW = `### Workbench data boundary

Use only the workbench operations required by the current scenario or loaded skill.
Company-scoped runs are locked to their bound company: omit company ids, preserve
existing values, and never create, search for, or file signals against another
company. Unscoped signal-ingestion runs must follow their loaded discovery skill
for dedupe and filing order. Store only sourced facts; never invent missing values.`;

const FIND_COMPANY_DESCRIPTION = `Find existing companies before creating one.

Search with any of: \`creditCode\` (统一社会信用代码; strongest key), \`domain\`
(website host), or \`name\`. A credit-code or domain match returns one definitive
candidate; a name search returns up to 10 fuzzy candidates.

Inspect the identity fields and decide whether to update or create. Prefer a new company over an uncertain merge.`;

const UPSERT_COMPANY_DESCRIPTION = `Create or update a company.

- Unscoped run: omit \`id\` to create; provide an \`id\` returned by \`workbench_find_company\` to update.
- Company-scoped run: omit \`id\` to update the scoped company. Targeting another company is rejected.

Only \`name\` is required. Fill only Tier A identity fields supported by the
source: industry, stage, city, headcount, founded year, investors, unified social
credit code, domain, and aliases. Never invent unknown values. New companies
receive \`needs_review\` status.`;

const RECORD_SIGNAL_DESCRIPTION = `Attach a dated market signal to a company and refresh its opportunity score.

Provide \`companyId\`, \`type\`, \`impact\`, \`occurredAt\` (ISO date), \`title\`,
\`source\`, \`confidence\`, and \`impliedRoles\`.

The operation is idempotent by source event. Supply \`dedupeKey\`, or omit it to
derive one from source, date, and title. Re-recording the same event is a no-op.
A new signal automatically creates an opportunity when needed.`;

const SAVE_RESEARCH_DESCRIPTION = `Save public-web research and synthesis for a company.

Store the opportunity \`insight\` (verdict, reasoning, and suggested action),
\`pitch\`, and \`culture\` dimensions. Ground every culture dimension in an
evidence excerpt; never hallucinate.

Do not store deep dossier data here, including headcount history, org charts,
salary bands, or employee reviews. Those belong in
\`workbench_save_dossier_section\` after targeted research or manual entry.

Add a section to \`exhaustedSections\` only after attempting public-web research
and finding no reliable evidence for it. Do not mark a section that you did not
attempt. This flags the section for targeted collection or manual entry.

${COMPANY_ID_SCOPE_NOTE}`;

const GET_COMPANY_DESCRIPTION = `Read a company's full 360 before enriching it.

Returns identity fields, filed signals, and the full dossier. Field values are the
source of truth for what is present or missing. \`sectionStatus\` is a coarse
source-routing marker: \`pending\` means public research has not been attempted,
\`public_exhausted\` means move beyond general public search, and \`confirmed\`
means the section contains persisted data. It does not imply that every field in
the section is populated.

${COMPANY_ID_SCOPE_NOTE}`;

const SAVE_DOSSIER_DESCRIPTION = `Save a partial update to one deep dossier
section from a targeted, verifiable source or manual entry.

Choose \`section\`:
- \`org\`: headcount trend, departments, inflow, outflow, and tenure.
- \`hiring\`: hiring rhythm, role aging, and salary bands.
- \`reputation\`: risks and reviews.

This is a partial patch: omitted fields remain unchanged; supplied fields replace
their current values. Before writing, read the dossier and supply only fields that
are missing or that the user explicitly asked to replace. Include one top-level
\`evidence\` note identifying the source. Never guess. Saving sets the section's
coarse \`sectionStatus\` to \`confirmed\`; field values still determine whether
the section is complete.

Use \`workbench_save_research\` for public synthesis (insight, pitch, and culture), not for this deep dossier data.

${COMPANY_ID_SCOPE_NOTE}`;

const LIST_JOBS_DESCRIPTION = `List a company's real open job postings, including
title, department, city, salary band, seniority, and requirements.

Use this to derive **salary bands** when neither the public web nor the careers
site publishes pay: read salaries across open roles, draft \`salaryBands\`, and
have the user confirm before saving via \`workbench_save_dossier_section\`. It can
also help validate the company's apparent hiring focus.

${COMPANY_ID_SCOPE_NOTE}`;

export const workbenchServerConfig: GroupToolConfig<{
  workbenchService?: WorkbenchAccess;
  matchingService?: MatchingAccess;
}> = {
  name: "workbench",

  instructions: async (deps) => {
    return deps.workbenchService ? WORKBENCH_WORKFLOW : "";
  },

  createTools: async (deps): Promise<ToolSet> => {
    const { workbenchService, matchingService } = deps;
    if (!workbenchService) return {};
    const service: WorkbenchAccess = workbenchService;

    const tools: ToolSet = {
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
          const id = resolveScopedCompanyTargetId(input.id, context);
          const company = await service.upsertCompany({ ...input, id });
          return { id: company.id, name: company.name, status: company.status };
        },
      }),

      [TOOL_NAME_WORKBENCH_RECORD_SIGNAL]: defineTool({
        description: RECORD_SIGNAL_DESCRIPTION,
        inputSchema: modelInputSchema(recordSignalSchema),
        execute: async (input, { context }) => {
          if (context.scenario?.kind === "company_intel") {
            throw AppError.validation("Company-intel runs enrich the bound dossier and cannot file market signals");
          }
          const companyId = resolveScopedCompanyTargetId(input.companyId, context);
          if (!companyId) throw AppError.validation("companyId is required");
          const { signal, opportunity, deduped } = await service.recordSignal({ ...input, companyId });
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

    // Reading the company's open postings lives in the matching domain; expose it only when that
    // capability is injected (present on the server; absent on desktop / isolated tests).
    if (matchingService) {
      const matching = matchingService;
      tools[TOOL_NAME_WORKBENCH_LIST_JOBS] = defineTool({
        description: LIST_JOBS_DESCRIPTION,
        inputSchema: modelInputSchema(z.object({ companyId: scopedCompanyIdSchema })),
        execute: (input, { context }) => matching.listJobsByCompany(resolveScopedCompanyId(input.companyId, context)),
      });
    }

    return tools;
  },
};
