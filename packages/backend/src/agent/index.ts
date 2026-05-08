// Context
export { zapvolContextSchema, type ZapvolContext, type StreamWriter, type TeamContext } from "./context";

// Deferred Tool Pool
export { createToolDiscovery } from "./tool-discovery";
export type { ToolDiscoveryPool, DiscoverableToolEntry } from "./tool-discovery";

// Agent
export { createAgent } from "./create-agent";
export { runAgentRound, type AgentRoundResult } from "./agent-round";
export { toUIMessageStream } from "./agent-ui-stream";

// Model
export { createModel, createCachedInstructions, applyCacheControl, type ProviderKey } from "./model";

// AI utilities
export { aiGenerateText, aiStreamText, aiGenerateStructured, aiStreamStructured } from "./ai";
export type { AIGenerateTextParams, AIGenerateTextResult, AIStructuredParams, AIStructuredResult } from "./ai";

// Prompts
export { promptRegistry } from "./prompt-registry";
export { MAIN_PROMPT } from "./prompts/main-prompt";
export { TASK_PROMPT } from "./prompts/task-prompt";
export { TEAM_MEMBER_PROMPT } from "./prompts/team-member-prompt";
export { interpolatePrompt } from "./prompts/interpolate";
export { TITLE_PROMPT } from "./prompts/title-prompt";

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
export { createMemoryService, type MemoryServiceInstance } from "./memory";
export { MEMORY_PARTIAL, MEMORY_TOOL_PROMPT } from "./memory";
export { extractMemories, type MemoryExtractionParams } from "./memory";

// Skills
export {
  skillRegistry,
  filterByAllowedTools,
  findUnmetTools,
  resolveTrustLevel,
  wrapWithTrustBoundary,
  isKillSwitchActive,
  createSkillActivations,
  emitSkillAuditEvent,
  buildSkillAuditEvent,
  type SkillMetadata,
  type SkillRegistry,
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
} from "./types";
export { EMPTY_COMPACTION_CHECKPOINT } from "./types";
