// Context
export { zapvolContextSchema, type ZapvolContext, type StreamWriter, type TeamContext } from "./context";

// Deferred Tool Pool
export { createToolDiscovery } from "./tool-discovery";
export type { ToolDiscoveryPool, DiscoverableToolEntry } from "./tool-discovery";

// Agent setup helpers — small atomic context-baseline actions shared by the
// three main-flow callers (task-orchestrator / agent-handler / chat-execution-service).
export {
  createAgentContext,
  addBaselineReminder,
  applyContextWorkspace,
  attachToolDiscoveryPool,
  type CreateAgentContextParams,
} from "./agent-setup";

// Agent
export { runAgentLoop, type AgentLoopResult } from "./agent-loop";
export { injectUserSkills } from "./inject-user-skills";
export { toUIMessageStream } from "./agent-ui-stream";

// Model
export { createModel, createCachedInstructions, applyCacheControl, type ProviderKey } from "./model";

// AI utilities
export { aiGenerateText, aiStreamText, aiGenerateStructured, aiStreamStructured } from "./ai";
export type { AIGenerateTextParams, AIGenerateTextResult, AIStructuredParams, AIStructuredResult } from "./ai";

// Instructions (system-level guidance — stable, cache-friendly)
export { promptBuilder } from "./prompt-builder";
export { MAIN_INSTRUCTIONS } from "./prompts/main-instructions";
export { TASK_INSTRUCTIONS } from "./prompts/task-instructions";
export { TEAM_MEMBER_INSTRUCTIONS } from "./prompts/team-member-instructions";
export { interpolatePrompt } from "./prompts/interpolate";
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
  type ToolRegistry,
  type ToolOutputReducer,
  type ToolCompactFn,
  type ServerToolConfig,
  type CompactContext,
  type CompactContextLogger,
  type CompactHint,
  type CompactResult,
} from "./tools";

// Compaction
export {
  createStepRunner,
  buildTurnInput,
  createCompactionDeps,
  estimateTokens,
  // turn-end rolling fold
  pickTurnUserAndAssistant,
  runCompactionJob,
  DeferredFoldError,
  sanitizeForLLM,
  renderRollingSummary,
} from "./compaction";
export type { CompactionDeps, CompactionStorage } from "./compaction";

// Compaction engine — single flag-gated selection point for v1/v2 (in-loop + turn-end).
// The v1/v2 internals (deps adapters, turn-end fold, flag reader) are deliberately
// not re-exported: callers only ever touch the engine interface.
export { createCompactionEngine } from "./compaction/engine";
export type { CompactionEngine, StepCompactor, TurnEndContext } from "./compaction/engine";

// Agent main-loop boundary errors
export { isContextLengthError, describeContextLength } from "./errors";

// Sandbox

// Memory
export { createSandboxMemoryStore, type MemoryStore, type MemoryStoreEntry } from "./memory";
export { createMemoryService, type MemoryService } from "./memory";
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
  areSkillsDisabled,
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
  SubagentExecution,
  AgentRunConfig,
  ContextWaitAndResume,
} from "./types";
