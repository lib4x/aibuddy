/**
 * Skill subsystem — public surface.
 *
 * Constraints + capabilities documented in types.ts. The orchestrator
 * (tools/view-skill.tool.ts) is the only consumer that wires all four
 * sub-modules together; downstream code (server/desktop services) should
 * only need `skillRegistry` + the data types + `defaultSkillScopes`.
 */

// Storage ports (skill-domain infra interfaces) + default in-memory meta cache.
// Concrete impls live with the host: fs-skill-storage in core, r2/redis in server.
export type { SkillStorage, SkillRawEntry } from "./skill-storage";
export { createInMemorySkillMetaCache, type SkillMetaCache } from "./skill-meta-cache";

// Data layer (registry IO + cache orchestration)
export {
  skillRegistry,
  createSkillRegistry,
  defaultSkillScopes,
  nextSkillVersion,
  SKILL_VERSION_FILE,
  type SkillRegistry,
  type SkillRegistryDeps,
  type SkillListOptions,
  type SystemFlagsProvider,
} from "./skill-registry";

// Parser + validator (pure, no IO)
export {
  parseSkillFromRaw,
  stripFrontmatter,
  updateSkillFrontmatter,
  isValidSkillName,
  type SkillMetadata,
  type ParseSkillResult,
  type SkillFrontmatterPatch,
} from "./skill-parser";

// Upload — zip → SkillFile[] conversion
export { unzipToSkillFiles, UnzipError, type UnzipErrorCode, type UnzipOptions } from "./unzip";

// Pre-load decisions
export { filterByAllowedTools, findUnmetTools, trustLevelFor, wrapWithTrustBoundary } from "./policy";

// Per-run state
export { createSkillActivations } from "./activation";

// Sandbox mount — copy an activated skill's files from the store into the task
// sandbox so `view_skill` reads and `shell` runs against one runtime home.
export {
  copySkillIntoSandbox,
  createSkillCopyTracker,
  skillMountPath,
  SANDBOX_SKILLS_DIR,
  type SkillCopyTracker,
} from "./sandbox-mount";

// User-explicit activation (`/skill-name` path) — validate-only resolver.
// Does NOT load SKILL.md content; the model loads each validated skill via the
// standard `view_skill` tool path. Message-level reminder injection lives in
// `agent/inject-user-skills.ts` so this module stays free of AppMessage /
// part-array knowledge.
export {
  validateUserSkills,
  type SkillActivationContext,
  type UserActivationFailure,
  type ValidateUserSkillsParams,
  type ValidateUserSkillsResult,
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

// Agent tool (registered by core init-tools) — the skill capability owns its view_skill tool.
export { viewSkillServerConfig } from "./view-skill.tool";
