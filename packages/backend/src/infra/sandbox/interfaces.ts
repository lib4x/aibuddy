/**
 * Sandbox interfaces and types.
 *
 * ISandbox is the high-level contract — tools call these methods directly.
 * Config types support Node, Daytona, and E2B sandbox creation.
 */

import type {
  EditFileOptions,
  EditFileResult,
  ExecutionResult,
  FileEntry,
  FileMatch,
  GlobOptions,
  GrepOptions,
  GrepResult,
  LsOptions,
  LsResult,
  ReadFileOptions,
  ReadFileResult,
  SandboxCapabilities,
  WriteFileOptions,
  WriteFileResult,
} from "@zapvol/common";

// ============================================================================
// Core types
// ============================================================================

export type SandboxType = "node" | "daytona" | "e2b";

export interface SandboxSummary {
  runtime: string;
  platform: string;
}

export interface SandboxResources {
  cpu?: number;
  memory?: number;
  disk?: number;
}

// ============================================================================
// Config types
// ============================================================================

export interface BaseSandboxConfig {
  name?: string;
  resources?: SandboxResources;
  autoStopInterval?: number;
  ephemeral?: boolean;
  environment?: Record<string, string>;
  labels?: Record<string, string>;
  workspace?: string;
  skillsDir?: string;
}

export interface DaytonaSandboxConfig extends BaseSandboxConfig {
  type: "daytona";
  language?: "python" | "javascript";
  snapshot?: string;
  image?: string;
}

export interface E2BSandboxConfig extends BaseSandboxConfig {
  type: "e2b";
  template?: string;
}

export interface NodeSandboxConfig extends BaseSandboxConfig {
  type: "node";
  jupyterUrl?: string;
}

export type SandboxConfig = DaytonaSandboxConfig | E2BSandboxConfig | NodeSandboxConfig;

// ============================================================================
// ISandbox — high-level interface, tools call directly
// ============================================================================

export interface ISandbox {
  readonly id: string;
  readonly name: string;
  readonly type: SandboxType;
  readonly workspace: string;
  readonly capabilities: SandboxCapabilities;
  readonly summary: SandboxSummary;
  readonly skillsDir?: string;

  // Lifecycle (required: ensureReady; optional: start/stop/archive/destroy for remote sandboxes)
  ensureReady(): Promise<ISandbox>;
  start?(): Promise<void>;
  stop?(): Promise<void>;
  archive?(): Promise<void>;
  destroy?(): Promise<void>;

  // File operations (high-level, matching tool signatures)
  ls(options: LsOptions): Promise<LsResult>;
  readFile(options: ReadFileOptions): Promise<ReadFileResult>;
  writeFile(options: WriteFileOptions): Promise<WriteFileResult>;
  editFile(options: EditFileOptions): Promise<EditFileResult>;
  glob(
    options: GlobOptions,
  ): Promise<{ pattern: string; cwd: string; matches: FileMatch[]; totalMatches: number; truncated: boolean }>;
  grep(options: GrepOptions): Promise<GrepResult>;
  getFileInfo(path: string): Promise<FileEntry | null>;

  // Execution
  execute(options: {
    command: string;
    timeout?: number;
    cwd?: string;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
  }): Promise<ExecutionResult>;

  runCode(options: {
    code: string;
    language?: string;
    timeout?: number;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
    onArtifact?: (artifact: unknown) => void;
  }): Promise<{ exitCode: number; output: string; artifacts: unknown[]; hasError: boolean }>;
}
