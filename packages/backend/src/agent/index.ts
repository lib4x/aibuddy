// Context
export { zapvolContextSchema, type ZapvolContext, type StreamWriter, type TeamContext } from "./context";

// Deferred Tool Pool
export { createToolDiscovery, estimateMcpSchemaTokens } from "./tool-discovery";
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
  type ToolCompactor,
} from "./tools";

// Compaction
export { createStepCompactor, prepareInitialMessages, modelMessagesToUI, createCompactionDeps } from "./compaction";
export { generateRoundSummary } from "./compaction";
export { truncateString, truncateHead, countTokens } from "./compaction";
export type { CompactionDeps, CompactionStorage } from "./compaction";
export type { MessageCompaction, ConversationRound, RoundSummary } from "./compaction";
export {
  ContextLengthError,
  CONTEXT_LENGTH_CODE,
  isContextLengthError,
  describeContextLength,
  type ContextLengthDescription,
} from "./compaction";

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
  createSkillActivationTracker,
  emitSkillAuditEvent,
  buildSkillAuditEvent,
  type SkillMetadata,
  type SkillFull,
  type SkillRegistry,
  type TrustLevel,
  type ActivationRecord,
  type CreateSkillActivationTrackerOptions,
  type SkillActivationTracker,
  type SkillAuditEvent,
  type SkillAuditEventType,
  type SkillTriggerSource,
  type SkillLoadErrorCode,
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
