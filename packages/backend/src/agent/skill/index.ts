/**
 * Skill subsystem — public surface.
 *
 * Constraints + capabilities documented in types.ts. The orchestrator
 * (tools/view-skill.tool.ts) is the only consumer that wires all four
 * sub-modules together; downstream code (server/desktop services) should
 * only need `skillRegistry` + the data types + `defaultSkillScopes`.
 */

// Data layer (registry IO + cache orchestration)
export {
  skillRegistry,
  createSkillRegistry,
  defaultSkillScopes,
  type SkillRegistry,
  type SkillRegistryDeps,
  type SkillListOptions,
  type SystemFlagsProvider,
} from "./skill-registry";

// Parser + validator (pure, no IO)
export {
  parseSkillFromRaw,
  stripFrontmatter,
  isValidSkillName,
  type SkillMetadata,
  type ParseSkillResult,
} from "./skill-parser";

// Upload — zip → SkillFile[] conversion
export { unzipToSkillFiles, UnzipError, type UnzipErrorCode, type UnzipOptions } from "./unzip";

// Pre-load decisions
export {
  filterByAllowedTools,
  findUnmetTools,
  resolveTrustLevel,
  wrapWithTrustBoundary,
  isKillSwitchActive,
} from "./policy";

// Per-run state
export { createSkillActivations } from "./activation";

// User-explicit activation (`/skill-name` path) — name-list resolver only.
// Message-level injection lives in `agent/inject-user-skills.ts` so the
// skill module stays free of ZapvolMessage / part-array knowledge.
export {
  resolveUserSkillActivations,
  type UserActivationFailure,
  type ResolveUserSkillActivationsParams,
  type ResolveUserSkillActivationsResult,
} from "./user-activation";

// Observability
export { emitSkillAuditEvent, buildSkillAuditEvent } from "./audit";

// Types
export type {
  TrustLevel,
  ActivationRecord,
  CreateSkillActivationsOptions,
  SkillActivations,
  SkillAuditEvent,
  SkillAuditEventType,
  SkillTriggerSource,
} from "./types";
