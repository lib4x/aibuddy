// Context
export { zapvolContextSchema, type ZapvolContext, type StreamWriter } from "./context";

// Agent
export { agentFactory } from "./agent-factory";
export { runAgentStream, toUIMessageStream, type AgentRunResult } from "./agent-stream";

// Model
export { createModel, createCachedInstructions, applyCacheControl, type ProviderKeyMap } from "./model";

// AI utilities
export { aiGenerateText, aiStreamText, aiGenerateStructured, aiStreamStructured } from "./ai";
export type { AIGenerateTextParams, AIGenerateTextResult, AIStructuredParams, AIStructuredResult } from "./ai";

// Prompts
export { promptRegistry } from "./prompt-registry";
export { MAIN_PROMPT } from "./prompts/main-prompt";
export { interpolatePrompt } from "./prompts/interpolate";
export { TITLE_PROMPT } from "./prompts/title-prompt";

// Tools
export {
  serverToolConfigs,
  registerToolConfig,
  registerToolNameMappings,
  getServerTools,
  getServerToolConfigByKey,
  getServerToolConfigByName,
  buildToolInstructionsText,
  filterToolsByCapabilities,
  getToolOutputReducers,
  getToolCompactors,
  type ToolOutputReducer,
  type ToolCompactor,
} from "./tools";

// Compaction
export { createStepCompactor, prepareInitialMessages, modelMessagesToUI, createCompactionDeps } from "./compaction";
export { generateRoundSummary } from "./compaction";
export { truncateString, truncateHead, estimateTokens } from "./compaction";
export type { CompactionDeps, CompactionStorage } from "./compaction";
export type { MessageCompaction, ConversationRound, RoundSummary } from "./compaction";

// Tool registration
export { registerCoreTools, CORE_TOOL_KEYS, ALL_TOOL_KEYS } from "./tools/register-core-tools";
export { stopOnComplete } from "./tools/stop-conditions";

// Sandbox

// Memory
export { createMemoryService, type MemoryServiceInstance } from "./memory";
export { MEMORY_PARTIAL, MEMORY_TOOL_PROMPT } from "./memory";
export { extractMemories, type MemoryExtractionParams } from "./memory";

// Skills
export { skillRegistry, type SkillMetadata, type SkillFull } from "./skill-registry";

// Types
export type {
  AgentBaseParams,
  AgentBuildParams,
  AgentRunParams,
  UIStreamOptions,
  StepUsageData,
  SubagentDefinition,
  SubagentExecution,
} from "./types";
