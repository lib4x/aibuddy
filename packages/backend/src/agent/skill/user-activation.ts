/**
 * User-explicit skill activation — the `/skill-name` path.
 *
 * Symmetric to the model-auto path in `tools/view-skill.tool.ts`, but triggered
 * at task entry rather than mid-loop tool call. Loads each requested skill,
 * wraps content in the trust boundary, and produces `<task_reminder>` blocks
 * to be prepended to the user's first message.
 *
 * Lifecycle invariants (mirror view-skill.tool.ts):
 * - Kill switch suppresses **everything** — both list and activation.
 * - `allowed-tools` gating still applies; user cannot bypass tool capability.
 * - Failures NEVER throw — they bubble up as `failures[]` so the orchestrator
 *   can decide whether to abort the task or proceed with partial activation.
 * - Audit emits `skill_loaded` / `skill_load_failed` / `skill_kill_switched`
 *   with `triggeredBy: "user_explicit"`, distinguishing this path from
 *   model_auto in dashboards.
 *
 * No `SkillActivations` tracker is consulted here — user-explicit activations
 * happen once per task entry, before any agent round, so loop-guard / LRU
 * bookkeeping does not apply. The model_auto tracker (per-round scope) is
 * untouched.
 */

import type { Logger } from "../../logger";
import { wrapTaskReminder } from "../compaction/utils/format";
import type { ZapvolContext } from "../context";
import {
  buildSkillAuditEvent,
  emitSkillAuditEvent,
  filterByAllowedTools,
  findUnmetTools,
  isKillSwitchActive,
  resolveTrustLevel,
  skillRegistry,
  wrapWithTrustBoundary,
} from "./index";

export interface UserActivationFailure {
  skillName: string;
  code:
    | "kill_switch_active"
    | "skill_not_found"
    | "skill_gate_filtered"
    | "skill_path_invalid"
    | "skill_file_not_found";
  reason: string;
}

export interface ResolveUserSkillActivationsParams {
  skills: string[];
  context: ZapvolContext;
  log: Logger;
}

export interface ResolveUserSkillActivationsResult {
  /** `<task_reminder>` blocks, one per successfully loaded skill, in input order. */
  reminders: string[];
  /** Skills that could not be activated, with structured reason. */
  failures: UserActivationFailure[];
}

export async function resolveUserSkillActivations(
  params: ResolveUserSkillActivationsParams,
): Promise<ResolveUserSkillActivationsResult> {
  const { skills, context, log } = params;
  const reminders: string[] = [];
  const failures: UserActivationFailure[] = [];

  if (skills.length === 0) return { reminders, failures };

  const baseAudit = {
    taskId: context.taskId,
    userId: context.userId,
    triggeredBy: "user_explicit" as const,
  };
  const audit = (event: Parameters<typeof buildSkillAuditEvent>[0]) =>
    emitSkillAuditEvent(log, buildSkillAuditEvent(event));

  // Kill switch is task-wide — fail every requested skill at once, so the
  // orchestrator's failure surface lists them all instead of just the first.
  if (isKillSwitchActive(context)) {
    for (const skillName of skills) {
      const reason = "Skills are disabled (kill switch active).";
      audit({ type: "skill_kill_switched", ...baseAudit, skillName, reason });
      failures.push({ skillName, code: "kill_switch_active", reason });
    }
    return { reminders, failures };
  }

  const skillsDir = context.sandbox.skillsDir;
  if (!skillsDir) {
    for (const skillName of skills) {
      const reason = "Skill registry is not available in this sandbox.";
      audit({ type: "skill_load_failed", ...baseAudit, skillName, reason });
      failures.push({ skillName, code: "skill_not_found", reason });
    }
    return { reminders, failures };
  }

  const toolKeys = context.toolKeys;
  const toolKeySet = toolKeys && toolKeys.length > 0 ? new Set(toolKeys) : null;

  for (const skillName of skills) {
    const meta = skillRegistry.getSkill(skillName, skillsDir);
    if (!meta) {
      const reason = `Skill "${skillName}" is not registered.`;
      audit({ type: "skill_load_failed", ...baseAudit, skillName, reason });
      failures.push({ skillName, code: "skill_not_found", reason });
      continue;
    }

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

    let result: { content: string; path: string } | null = null;
    try {
      result = await skillRegistry.loadFile(skillName, "SKILL.md", context.sandbox);
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Path validation failed.";
      audit({ type: "skill_load_failed", ...baseAudit, skillName, source: meta.source, reason });
      failures.push({ skillName, code: "skill_path_invalid", reason });
      continue;
    }

    if (!result) {
      const reason = `SKILL.md not found for "${skillName}".`;
      audit({ type: "skill_load_failed", ...baseAudit, skillName, source: meta.source, reason });
      failures.push({ skillName, code: "skill_file_not_found", reason });
      continue;
    }

    // Same lifecycle as model_auto path — install deps once on SKILL.md load.
    // Failures inside ensureDependenciesInstalled are swallowed by the registry;
    // missing deps surface later via shell tool errors.
    await skillRegistry.ensureDependenciesInstalled(skillName, context.sandbox);

    const trust = resolveTrustLevel(meta.source);
    const wrapped = wrapWithTrustBoundary(result.content, trust);
    const block = wrapTaskReminder(`[User-activated skill: ${skillName}]\n${wrapped}`);
    reminders.push(block);

    audit({
      type: "skill_loaded",
      ...baseAudit,
      skillName,
      path: result.path,
      source: meta.source,
      trustLevel: trust,
      count: 1,
    });
  }

  return { reminders, failures };
}
