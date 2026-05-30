// Interfaces & types
export type {
  ISandbox,
  SandboxType,
  SandboxSummary,
  SandboxResources,
  SandboxConfig,
  BaseSandboxConfig,
  DaytonaSandboxConfig,
  E2BSandboxConfig,
  NodeSandboxConfig,
} from "./interfaces";

// Node adapter
export { NodeSandbox } from "./node/node-sandbox";

// Scoped wrapper (used by task tool for subagent isolation — chroot semantics)
export { createScopedSandbox } from "./scoped-sandbox";

// Utils
export {
  resolvePath,
  getNodeWorkspace,
  getNodeSkillsDir,
  getMemoryWorkspace,
  getE2BWorkspace,
  getE2BSkillsDir,
  getDaytonaWorkspace,
  getDaytonaSkillsDir,
} from "./sandbox-utils";

// Config
export { DEFAULT_BASE_CONFIG, getDefaultSandboxType } from "./config";
