/**
 * @aibuddy/tool — the tool DEFINITION contract (capability-free, engine-free leaf).
 *
 * Everything needed to *define* a tool: the `ServerToolConfig` contract + `defineTool`
 * helper, the narrowed `ToolContext` a tool's execute sees, capability ports (DIP),
 * compaction hooks, tool-discovery, and subagent contracts. The tool REGISTRY + agent
 * loop live in core (orchestration) — this package is only the contract, so capability
 * packages (memory / skill / knowledge) can define their own tools against it.
 */

export * from "./types";
export * from "./define-tool";
export * from "./model-input-schema";
export * from "./tool-compact-helpers";
export * from "./ports";
export * from "./tool-discovery";
export * from "./tool-context";
export * from "./subagent-types";
