// Context
export { runtimeContextSchema, type RuntimeContext, type StreamWriter, type TeamContext } from "./context";

// Deferred Tool Pool
export { createToolDiscovery } from "./tool-discovery";
export type { ToolDiscoveryPool, DiscoverableToolEntry } from "./tool-discovery";

// Agent setup helpers — small atomic context-baseline actions shared by the
// three main-flow callers (task-orchestrator / agent-handler / chat-execution-service).
export {
  createRuntimeContext,
  toStreamWriter,
  addSetupReminders,
  getSandboxWorkspace,
  tryAttachToolDiscovery,
  type RuntimeContextParams,
} from "./agent-setup";

// Agent
export { runAgentLoop, buildCompactionDeps, type AgentLoopResult } from "./agent-loop";
export { injectUserSkills } from "./inject-user-skills";
export { toAgentUIMessageStream } from "./agent-ui-stream";

// Model
export {
  createModel,
  createCompactionModelFactory,
  createCachedInstructions,
  markPrefixCacheBoundary,
  type ProviderKey,
} from "./model";

// AI utilities
export { aiGenerateText, aiStreamText, aiGenerateStructured, aiStreamStructured } from "./ai";
export type { AIGenerateTextParams, AIGenerateTextResult, AIStructuredParams, AIStructuredResult } from "./ai";

// Instructions (system-level guidance — stable, cache-friendly)
export { instructionsBuilder } from "./instructions-builder";
export { buildAgentInstructions, type BuildAgentInstructionsParams } from "./prompts/constitution";
export { MAIN_INSTRUCTIONS } from "./prompts/main-instructions";
export { TASK_INSTRUCTIONS } from "./prompts/task-instructions";
export { TEAM_LEAD_OVERLAY, TEAM_WORKER_INSTRUCTIONS } from "./prompts/team-instructions";
export { TITLE_INSTRUCTIONS } from "./prompts/title-instructions";

// Tools
export {
  toolRegistry,
  createToolRegistry,
  initToolRegistry,
  CORE_TOOL_KEYS,
  ALL_TOOL_KEYS,
  EXPERIMENTAL_TOOL_KEYS,
  stopOnComplete,
  stopOnWaitAndResume,
  loadoutStopConditions,
  type ToolRegistry,
  type ToolOutputReducer,
  type ToolCompactFn,
  type ServerToolConfig,
  type ToolCompactLlm,
  type ToolCompactParams,
  type ToolCompactedResult,
} from "./tools";

// Compaction
export { createCompactionDeps, estimateTokens, sanitizeForLLM } from "./compaction";
export type { CompactionDeps, CompactionStorage, CompactionRepos } from "./compaction";

// Compaction engine — agent loop only ever touches the engine interface (in-loop only).
export { createCompactionEngine } from "./compaction/engine";
export type { CompactionEngine, StepCompactor } from "./compaction/engine";

// Turn-end compaction — standalone side effect (caller calls it after persist) that writes
// the cross-turn real-usage anchor. Detached from the engine: shares no in-loop live state.
export { saveTurnAnchor } from "./compaction/finalize";
export type { SaveTurnAnchorParams, TurnEndContext } from "./compaction/finalize";

// Agent main-loop boundary errors
export { isContextLengthError, describeContextLength } from "./errors";

// Sandbox

// Memory — public surface is MemoryService only; MemoryStore + its backends createCompactionEngine
// internal to the memory module (callers never touch storage details).
export { createUserMemoryService, type MemoryService } from "./memory";
export { MEMORY_PARTIAL, MEMORY_TOOL_INSTRUCTIONS } from "./memory";
export { extractMemories, type MemoryExtractionParams } from "./memory";

// Skills
export {
  skillRegistry,
  defaultSkillScopes,
  parseSkillFromRaw,
  stripFrontmatter,
  isValidSkillName,
  unzipToSkillFiles,
  UnzipError,
  filterByAllowedTools,
  findUnmetTools,
  trustLevelFor,
  wrapWithTrustBoundary,
  createSkillActivations,
  emitSkillAuditEvent,
  buildSkillAuditEvent,
  type SkillMetadata,
  type SkillRegistry,
  type SkillRegistryDeps,
  type SkillListOptions,
  type ParseSkillResult,
  type UnzipErrorCode,
  type UnzipOptions,
  type TrustLevel,
  type ActivationRecord,
  type CreateSkillActivationsOptions,
  type SkillActivations,
  type SkillAuditEvent,
  type SkillAuditEventType,
  type SkillTriggerSource,
} from "./skill";

// Types
export type {
  AgentLoopParams,
  UIStreamParams,
  StepUsageData,
  SubagentDefinition,
  SubagentRecord,
  RuntimeConfig,
  ReasoningEffort,
  ContextWaitAndResume,
} from "./types";
