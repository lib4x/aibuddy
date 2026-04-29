/**
 * Skill audit log — Stage-0 minimal version (3.9 D).
 *
 * Writes structured events through the existing logger. DB-backed retention
 * (90 days, anomaly alerts, high-sensitivity flags) is Stage-2; until then,
 * grep-friendly log lines are enough to answer "which skill loaded for this
 * task and why".
 *
 * Append-only by contract — never amend a previously emitted event. If
 * downstream needs to correct, emit a new event referencing the prior one.
 */

import type { Logger } from "../../logger";
import type { SkillAuditEvent } from "./types";

/**
 * Emit one audit line. The event type goes into the logger's name slot
 * (`audit.skill_loaded`, `audit.skill_load_failed`, …) so log aggregation can
 * pivot on it; the full event payload rides as structured fields.
 */
export function emitSkillAuditEvent(log: Logger, event: SkillAuditEvent): void {
  const { type, ...rest } = event;
  log.info(`audit.${type}`, rest);
}

/**
 * Convenience builder — ensures `timestamp` is always present so callers can
 * pass partial event shapes without forgetting the time field.
 */
export function buildSkillAuditEvent(event: Omit<SkillAuditEvent, "timestamp">): SkillAuditEvent {
  return { ...event, timestamp: Date.now() };
}
