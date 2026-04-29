/**
 * Skill subsystem — public surface.
 *
 * Constraints + capabilities documented in types.ts. The orchestrator
 * (tools/load-skill.tool.ts) is the only consumer that wires all four
 * sub-modules together; downstream code (server/desktop repos, handlers)
 * should only need `skillRegistry` + the data types.
 */

// Data layer (registry IO + cache)
export { skillRegistry, type SkillRegistry, type SkillMetadata, type SkillFull } from "./registry";

// Pre-load decisions
export {
  filterByAllowedTools,
  findUnmetTools,
  resolveTrustLevel,
  wrapWithTrustBoundary,
  isKillSwitchActive,
} from "./policy";

// Per-run state
export { createSkillActivationTracker } from "./activation";

// Observability
export { emitSkillAuditEvent, buildSkillAuditEvent } from "./audit";

// Types
export type {
  TrustLevel,
  ActivationRecord,
  CreateSkillActivationTrackerOptions,
  SkillActivationTracker,
  SkillAuditEvent,
  SkillAuditEventType,
  SkillTriggerSource,
  SkillLoadErrorCode,
} from "./types";
