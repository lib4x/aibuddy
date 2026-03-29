/**
 * Sandbox interface — the contract that all sandbox implementations must satisfy.
 *
 * Lives in agent-core because both server and desktop depend on it.
 * Tools call these methods via context.sandbox.
 *
 * Implementations:
 * - NodeSandbox (local, for desktop + dev server)
 * - DaytonaSandbox, E2BSandbox (remote, for production server)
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

export type SandboxType = "node" | "daytona" | "e2b";

export interface SandboxSummary {
  runtime: string;
  platform: string;
}

export interface ISandbox {
  readonly id: string;
  readonly name: string;
  readonly type: SandboxType;
  readonly workspace: string;
  readonly capabilities: SandboxCapabilities;
  readonly summary: SandboxSummary;
  readonly skillsDir?: string;

  // Lifecycle
  ensureReady(): Promise<ISandbox>;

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
