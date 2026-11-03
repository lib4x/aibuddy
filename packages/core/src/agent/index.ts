// Context
export { runtimeContextSchema, type RuntimeContext, type StreamWriter } from "./context";

// Tool contract types (moved to @aibuddy/tool; re-exported here for engine consumers)
export { createToolDiscovery } from "@aibuddy/tool";
export type {
  ToolDiscoveryPool,
  DiscoverableToolEntry,
  Scenario,
  ScenarioDescriptor,
  TeamContext,
  SubagentDefinition,
  SubagentRecord,
} from "@aibuddy/tool";
// General-assistant base loadout. Product-scenario loadouts are composed app-side
// (see the server scenario registry) and carried on `Scenario.toolKeys`.
export { baseTaskLoadout } from "./loadout";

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
export { sanitizeUserReminders } from "./sanitize-user-reminders";
export { toAgentUIMessageStream } from "./agent-ui-stream";

// Model resolution + AI generation moved to @aibuddy/ai — import directly from there.

// Instructions (system-level guidance — stable, cache-friendly)
export { instructionsBuilder } from "./instructions-builder";
export { buildAgentInstructions } from "./prompts/agent-instructions";
export { MAIN_INSTRUCTIONS } from "./prompts/main-instructions";
export { TASK_INSTRUCTIONS } from "./prompts/task-instructions";
export { TEAM_LEAD_OVERLAY, TEAM_MEMBER_INSTRUCTIONS } from "./prompts/team-instructions";

// Tools
export {
  toolRegistry,
  createToolRegistry,
  initToolRegistry,
  CORE_TOOL_KEYS,
  ALL_TOOL_KEYS,
  EXPERIMENTAL_TOOL_KEYS,
  stopOnComplete,
  stopOnSuccessfulMemberComplete,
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
export { createCompactionDeps, estimateTokens } from "@aibuddy/compaction";
export type { CompactionDeps, CompactionStorage, CompactionRepos } from "@aibuddy/compaction";

// Compaction engine — agent loop only ever touches the engine interface (in-loop only).
export { createCompactionEngine } from "@aibuddy/compaction";
export type { CompactionEngine, StepCompactor } from "@aibuddy/compaction";

// Turn-end compaction — standalone side effect (caller calls it after persist) that writes
// the cross-turn real-usage anchor. Detached from the engine: shares no in-loop live state.
export { saveTurnAnchor } from "@aibuddy/compaction";
export type { SaveTurnAnchorParams, TurnEndContext } from "@aibuddy/compaction";

// Agent main-loop boundary errors
// Context-length errors moved to @aibuddy/errors — import directly from there.

// Sandbox

// Memory moved to @aibuddy/memory — import directly from there.

// Skills moved to @aibuddy/skill — import directly from there.

// Types
export type {
  AgentCompactionRepos,
  AgentLoopParams,
  AgentLoopModels,
  UIStreamParams,
  StepUsageData,
  RuntimeConfig,
  AgentModelSetup,
  ResolvedAgentRuntime,
  ReasoningEffort,
  ContextWaitAndResume,
} from "./types";
