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

// Factory — the only supported construction path (dispatches on SANDBOX_TYPE)
export { createSandbox } from "./factory";
export type { CreateSandboxOptions } from "./factory";

// Utils
export {
  resolvePath,
  isUnderRoot,
  getNodeWorkspace,
  getMemoryDir,
  getUploadStagingDir,
  getE2BWorkspace,
  getDaytonaWorkspace,
} from "./sandbox-utils";

// Config
export { DEFAULT_BASE_CONFIG, getDefaultSandboxType } from "./config";
