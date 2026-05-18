// Context
export { zapvolContextSchema, type ZapvolContext, type StreamWriter, type TeamContext } from "./context";

// Deferred Tool Pool
export { createToolDiscovery } from "./tool-discovery";
export type { ToolDiscoveryPool, DiscoverableToolEntry } from "./tool-discovery";

// Agent setup helpers — small atomic context-baseline actions shared by
// streamAgentRound / task-orchestrator / agent-handler.
export { addBaselineReminder, applyContextWorkspace, attachToolDiscoveryPool } from "./agent-setup";

// Agent
export { createAgent, type CreateAgentResult } from "./create-agent";
export { startAgentRound } from "./start-agent-round";
export { runAgentLoop, type AgentRoundResult } from "./run-agent-loop";
export { toUIMessageStream } from "./agent-ui-stream";
export { streamAgentRound, type StreamAgentRoundParams, type StreamAgentRoundResult } from "./stream-agent-round";

// Model
export { createModel, createCachedInstructions, applyCacheControl, type ProviderKey } from "./model";

// AI utilities
export { aiGenerateText, aiStreamText, aiGenerateStructured, aiStreamStructured } from "./ai";
export type { AIGenerateTextParams, AIGenerateTextResult, AIStructuredParams, AIStructuredResult } from "./ai";

// Instructions (system-level guidance — stable, cache-friendly)
export { promptRegistry } from "./prompt-registry";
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
  createStepCompactor,
  prepareInitialMessages,
  createCompactionDeps,
  generateRoundSummary,
  estimateTokens,
} from "./compaction";
export type { CompactionDeps, CompactionStorage, MessageCompaction } from "./compaction";

// Agent main-loop boundary errors
export { isContextLengthError, describeContextLength } from "./errors";

// Sandbox

// Memory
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
  isKillSwitchActive,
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
  AgentBaseParams,
  CreateAgentParams,
  CompactionCheckpoint,
  AgentRoundParams,
  UIStreamParams,
  StepUsageData,
  SubagentDefinition,
  SubagentExecution,
  AgentExecutionConfig,
  AgentRuntimeDeps,
  ContextWaitAndResume,
} from "./types";
export { EMPTY_COMPACTION_CHECKPOINT } from "./types";
