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
} from "./tool-registry";

// Execution-side types — backend-only contracts that close over ZapvolContext
export type { ServerToolConfig, CompactContext, CompactContextLogger, CompactHint, CompactResult } from "./types";

// Initialization & constants
export { initToolRegistry, CORE_TOOL_KEYS, ALL_TOOL_KEYS, EXPERIMENTAL_TOOL_KEYS } from "./init-tools";

// Stop conditions
export { stopOnComplete } from "./stop-conditions";
