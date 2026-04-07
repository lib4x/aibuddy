// Context
export { zapvolContextSchema, type ZapvolContext, type StreamWriter } from "./context";

// Logger
export { noopLogger, type Logger } from "./logger";

// Agent
export { agentFactory } from "./agent-factory";
export { buildAgentStream } from "./agent-stream";

// Model
export { createModel, createCachedInstructions, applyCacheControl, type ProviderKeyMap } from "./model";

// AI utilities
export { aiGenerateText, aiStreamText, aiGenerateStructured, aiStreamStructured } from "./ai";
export type { AITextParams, AITextResult, AIStructuredParams, AIStructuredResult } from "./ai";

// Prompts
export { promptRegistry } from "./prompt-registry";
export { MAIN_PROMPT } from "./prompts/main-prompt";
export { interpolatePrompt } from "./prompts/interpolate";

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
export { createStepCompactor, prepareInitialMessages, modelMessagesToUI } from "./compaction";
export { generateRoundSummary } from "./compaction";
export { truncateString, truncateHead, estimateTokens } from "./compaction";
export type { CompactionDeps, CompactionStorage } from "./compaction";
export type { MessageCompaction, ConversationRound, RoundSummary } from "./compaction";

// Tool registration
export { registerCoreTools, CORE_TOOL_KEYS, ALL_TOOL_KEYS } from "./tools/register-core-tools";
export { stopOnComplete } from "./tools/stop-conditions";

// Sandbox
export type { ISandbox, SandboxType, SandboxSummary } from "@zapvol/sandbox";

// Skills
export { skillRegistry, type SkillMetadata, type SkillFull } from "./skill-registry";

// Types
export type {
  AgentBaseParams,
  AgentBuildParams,
  AgentStreamParams,
  StepUsageData,
  SubagentDefinition,
  SubagentExecution,
} from "./types";
