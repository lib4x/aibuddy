/**
 * Scenario registry (app-owned) — the product's map of background-pass scenarios to
 * their run configuration. This is the layer the engine deliberately does NOT hold:
 * core knows only how to RUN a `Scenario` (its `toolKeys` + `bindings`); WHICH scenarios
 * exist and what each may use is product policy and lives here.
 *
 * Each constructor is the type-safe spawn-site entry (e.g. a match needs both ids) and
 * composes the loadout explicitly from `CORE_TOOL_KEYS` (agent flow-control) plus the
 * capability tools that scenario needs. Adding a scenario is a one-entry change here —
 * no engine or leaf-package edit.
 */

import type { PlanningMode } from "@aibuddy/common";
import { CORE_TOOL_KEYS, type Scenario, type ScenarioDescriptor, type SettingService } from "@aibuddy/core";
import { COMPANY_INTEL_INSTRUCTIONS, JOB_COACH_INSTRUCTIONS, MATCHING_WORKFLOW } from "@aibuddy/workbench";

/** Career match analysis — read candidate, read job, save verdict. Nothing else. */
export const matchScenario = (candidateId: string, jobId: string): Scenario => ({
  kind: "match",
  toolKeys: [...CORE_TOOL_KEYS, "matching"],
  instructions: MATCHING_WORKFLOW,
  bindings: { candidateId, jobId },
});

/**
 * Career job-coach — an INTERACTIVE, open-ended coaching task (not a fire-and-forget pass), so it
 * omits `complete` (the thread doesn't "finish"). The thin `JOB_COACH_INSTRUCTIONS` frame stays in
 * the cached prefix; each phase's procedure is loaded on demand via `view_skill` (see the phase
 * skills). Loadout: clarify (ask_user_question) + skill loading (view_skill) + analysis (matching) +
 * phase actions (career_coach) + next-step chips (suggest_actions).
 */
export const jobCoachScenario = (candidateId: string, jobId: string): Scenario => ({
  kind: "job_coach",
  toolKeys: ["ask_user_question", "view_skill", "matching", "career_coach", "suggest_actions"],
  instructions: JOB_COACH_INSTRUCTIONS,
  bindings: { candidateId, jobId },
});

/**
 * Company-intel coach — an INTERACTIVE, open-ended enrichment task (not a fire-and-forget pass), so it
 * omits `complete` (the thread doesn't "finish"). Same agent shape as the job-coach — thin stable frame
 * (`COMPANY_INTEL_INSTRUCTIONS`) in the cached prefix + per-phase procedure loaded via `view_skill`
 * (`company-intel-playbook`) — but a DIFFERENT scenario: enrichment skill + workbench/execute/search
 * tools (read the 360, fill dossier sections, read careers sites), plus next-step chips (suggest_actions).
 */
export const companyIntelScenario = (companyId: string): Scenario => ({
  kind: "company_intel",
  toolKeys: [
    "ask_user_question",
    "view_skill",
    "workbench",
    "execute",
    "tavily_search",
    "exa_company_search",
    "suggest_actions",
  ],
  instructions: COMPANY_INTEL_INSTRUCTIONS,
  bindings: { companyId },
});

/**
 * The task-create model/planning fields a scenario binds — captured once on the task row at create,
 * exactly like a normal task's client-sent model/planning (server-created scenario tasks have no
 * client to send them). A scenario MAY pin its own `model`/`planningMode` (an override); otherwise
 * both come from the deployment-wide global defaults (SettingService) — which the startup detection
 * keeps pointed at a runnable model (platform on web, the user's BYOK model on desktop). Undefined
 * default model ⇒ leave the row's model null so the runtime default applies.
 */
export async function scenarioCreateFields(
  scenario: Scenario,
  settings: Pick<SettingService, "getDefaultModel" | "getDefaultPlanningMode">,
): Promise<{ modelSlug?: string; modelProvider?: string; planningMode: PlanningMode }> {
  const model = scenario.model
    ? { slug: scenario.model.slug, provider: scenario.model.provider ?? "platform" }
    : await settings.getDefaultModel();
  const planningMode = scenario.planningMode ?? (await settings.getDefaultPlanningMode());
  return { modelSlug: model?.slug, modelProvider: model?.provider, planningMode };
}

/**
 * Rebuild the full Scenario (toolKeys / instructions / skills) from a persisted descriptor
 * (`{ kind, bindings }` stored on the task). This is the read-back half of scenario durability:
 * any turn / entry point resolves the same scenario from the task row instead of relying on the
 * client hitting a scenario-aware route. Unknown / incomplete descriptors → undefined (base loadout).
 */
export function rehydrateScenario(descriptor: ScenarioDescriptor): Scenario | undefined {
  const { bindings } = descriptor;
  switch (descriptor.kind) {
    case "job_coach":
      return bindings.candidateId && bindings.jobId
        ? jobCoachScenario(bindings.candidateId, bindings.jobId)
        : undefined;
    case "match":
      return bindings.candidateId && bindings.jobId ? matchScenario(bindings.candidateId, bindings.jobId) : undefined;
    case "company_intel":
      return bindings.companyId ? companyIntelScenario(bindings.companyId) : undefined;
    default:
      return undefined;
  }
}
