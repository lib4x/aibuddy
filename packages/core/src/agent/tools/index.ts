/**
 * Tools module — barrel export.
 *
 * Exports the singleton `toolRegistry` and initialization function.
 * Business layer uses `toolRegistry.register()` to add custom tools beyond built-ins.
 */

// Registry
export {
  toolRegistry,
  createToolRegistry,
  type ToolRegistry,
  type ToolOutputReducer,
  type ToolCompactFn,
  type ToolNormalizeFn,
} from "./tool-registry";

// Execution-side types — backend-only contracts that close over RuntimeContext
export type {
  ServerToolConfig,
  ToolCompactLlm,
  ToolCompactParams,
  ToolCompactedResult,
  ToolNormalizeParams,
} from "@aibuddy/tool";

// Initialization & constants
export { initToolRegistry, CORE_TOOL_KEYS, ALL_TOOL_KEYS, EXPERIMENTAL_TOOL_KEYS } from "./init-tools";

// Stop conditions
export {
  stopOnComplete,
  stopOnSuccessfulMemberComplete,
  stopOnWaitAndResume,
  loadoutStopConditions,
} from "./stop-conditions";
