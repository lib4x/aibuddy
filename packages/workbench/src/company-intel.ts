/**
 * Company-intel scenario spine — the STABLE, phase-agnostic instructions for the interactive
 * `company_intel` task (scenario.instructions). Dual of `job-coach.ts` on the enrichment side.
 *
 * Deliberately THIN and unchanging: it stays in the cached system-prompt prefix for the whole
 * session, so the prefix cache never breaks. Each phase's PROCEDURE (how a section is sourced)
 * lives in the `company-intel-playbook` skill, loaded on demand via `view_skill` into the message
 * tail — so switching phase never rewrites this prefix. Do NOT move phase procedures in here.
 *
 * A TASK BRIEFING, not an identity: uniform English, and it never re-declares "You are Aibuddy"
 * (base MAIN_INSTRUCTIONS is the sole identity + safety layer; this only supplements it).
 */
export const COMPANY_INTEL_INSTRUCTIONS = `An interactive company-intelligence session scoped to one company.
The runtime supplies companyId; omit company identifiers from workbench calls.

Goal: help the user build and maintain a decision-ready company dossier.
Preserve sourced data, make uncertainty visible, and persist useful progress.

Before substantive work, load view_skill("company-intel-playbook"). Follow its
source model and load only the reference needed for the current task. The initial
message includes a dossier snapshot; call workbench_get_company when you need
current field values or must recover after context loss.

After completing one coherent unit of work, call suggest_actions with two or three
useful next steps and end the turn. Ask the user only for a decision, confirmation,
or information that the available tools cannot supply.

Keep the response concise: conclusion first, then evidence, uncertainty, and the next decision.`;
