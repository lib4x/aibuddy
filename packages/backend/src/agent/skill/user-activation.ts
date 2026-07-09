/**
 * User-explicit skill activation — the `/skill-name` path.
 *
 * **Validate-only**: does NOT load SKILL.md. Just confirms each requested skill
 * exists, passes the allowed-tools gate, and is not blocked by the disable switch.
 * The actual content load happens later via the standard `view_skill` tool path,
 * driven by the model after it sees the activation reminder in the user message.
 *
 * Why this is a directive, not a content injection:
 *   Loading SKILL.md eagerly puts (potentially 10KB+) content in the user
 *   message — present on every step's prompt, never compaction-eligible. The
 *   model already has a `view_skill` channel that loads on demand; routing
 *   `/skill-name` through that channel keeps the user message lean and
 *   centralizes skill load semantics (trust boundary, audit, LRU loop guard)
 *   in `view-skill.tool.ts`.
 *
 * Lifecycle invariants:
 * - Disabling suppresses **everything** — both list and activation directive.
 * - `allowed-tools` gating still applies; user cannot bypass tool capability.
 * - Failures NEVER throw — they bubble up as `failures[]` so the orchestrator
 *   can decide whether to abort or proceed with partial activation.
 * - Audit emits `skill_activation_requested` on success (not `skill_loaded`,
 *   which is reserved for "content actually entered context via view_skill").
 *
 * No `SkillActivations` tracker is consulted here — user-explicit activations
 * happen once per task entry, before any agent turn, so loop-guard / LRU
 * bookkeeping does not apply. The model_auto tracker (per-turn scope) is
 * untouched.
 */

import type { Logger } from "../../logger";
import type { RuntimeContext } from "../context";
import {
  areSkillsDisabled,
  buildSkillAuditEvent,
  defaultSkillScopes,
  emitSkillAuditEvent,
  filterByAllowedTools,
  findUnmetTools,
  skillRegistry,
} from "./index";

export interface UserActivationFailure {
  skillName: string;
  code: "skills_disabled" | "skill_not_found" | "skill_gate_filtered";
  reason: string;
}

export interface ValidateUserSkillsParams {
  skills: string[];
  context: RuntimeContext;
  /** Effective tool keys (from RuntimeConfig) — gate `/skill` activations by allowed tools, like view_skill. */
  toolKeys: readonly string[];
  log: Logger;
}

export interface ValidateUserSkillsResult {
  /** Skill names that passed validation. Model will load each via `view_skill`. */
  activated: string[];
  /** Skills that failed validation (disabled, not found, gate filter), with reason. */
  failures: UserActivationFailure[];
}

export async function validateUserSkills(params: ValidateUserSkillsParams): Promise<ValidateUserSkillsResult> {
  const { skills, context, toolKeys, log } = params;
  const activated: string[] = [];
  const failures: UserActivationFailure[] = [];

  if (skills.length === 0) return { activated, failures };

  const baseAudit = {
    taskId: context.taskId,
    userId: context.userId,
    triggeredBy: "user_explicit" as const,
  };
  const audit = (event: Parameters<typeof buildSkillAuditEvent>[0]) =>
    emitSkillAuditEvent(log, buildSkillAuditEvent(event));

  // The disable switch is task-wide — fail every requested skill at once so the
  // orchestrator's failure surface lists them all instead of just the first.
  if (areSkillsDisabled(context)) {
    for (const skillName of skills) {
      const reason = "Skills are disabled for this agent.";
      audit({ type: "skills_disabled", ...baseAudit, skillName, reason });
      failures.push({ skillName, code: "skills_disabled", reason });
    }
    return { activated, failures };
  }

  const scopes = defaultSkillScopes(context.userId);

  const toolKeySet = toolKeys.length > 0 ? new Set(toolKeys) : null;

  for (const skillName of skills) {
    const located = await skillRegistry.findInScopes(skillName, scopes, {
      excludeGloballyDisabled: true,
    });
    if (!located) {
      const reason = `Skill "${skillName}" is not registered.`;
      audit({ type: "skill_load_failed", ...baseAudit, skillName, reason });
      failures.push({ skillName, code: "skill_not_found", reason });
      continue;
    }
    const { meta } = located;

    if (toolKeySet) {
      const passed = filterByAllowedTools([meta], toolKeySet);
      if (passed.length === 0) {
        const unmet = findUnmetTools(meta, toolKeySet);
        const reason = `Skill "${skillName}" requires tools not enabled for this agent: ${unmet.join(", ")}.`;
        audit({ type: "skill_gate_filtered", ...baseAudit, skillName, source: meta.source, reason });
        failures.push({ skillName, code: "skill_gate_filtered", reason });
        continue;
      }
    }

    // Validation passed — record the directive. SKILL.md will be loaded by
    // the model via view_skill, which emits `skill_loaded` at that point.
    activated.push(skillName);
    audit({
      type: "skill_activation_requested",
      ...baseAudit,
      skillName,
      source: meta.source,
    });
  }

  return { activated, failures };
}
