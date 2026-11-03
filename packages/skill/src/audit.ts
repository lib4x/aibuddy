/**
 * Skill audit log — append-only structured events through the logger. The
 * event type rides in the logger's name slot (`audit.skill_loaded`, …) so log
 * aggregation can pivot on it.
 */

import type { Logger } from "@aibuddy/logger";

import type { SkillAuditEvent } from "./types";

export function emitSkillAuditEvent(log: Logger, event: SkillAuditEvent): void {
  const { type, ...rest } = event;
  log.info(`audit.${type}`, rest);
}

export function buildSkillAuditEvent(event: Omit<SkillAuditEvent, "timestamp">): SkillAuditEvent {
  return { ...event, timestamp: Date.now() };
}
