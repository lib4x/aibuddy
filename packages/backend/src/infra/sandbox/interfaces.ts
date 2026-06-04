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
  readonly summary: SandboxSummary;
  readonly skillsDir?: string;

  // Lifecycle (required: ensureReady; optional: start/stop/archive/destroy for remote sandboxes)
  ensureReady(): Promise<ISandbox>;
  start?(): Promise<void>;
  stop?(): Promise<void>;
  archive?(): Promise<void>;
  destroy?(): Promise<void>;

  // File operations (high-level, matching tool signatures)
  //
  // 所有方法都接收 optional `signal?: AbortSignal` —— 上游 AI SDK 的
  // streamText timeout / 用户 Stop / parent agent 取消会通过 tool.execute 的
  // abortSignal 传下来,实现侧应转发到 fs/spawn/HTTP 调用以让 hang 操作能被打断。
  // 远程 sandbox(Daytona/E2B)的 HTTP client 必须接 signal,否则远端无响应时
  // 这一侧的 Promise 永挂,kill 不掉,GC 不掉(参考 feedback_gc_oom_priority)。
  ls(options: LsOptions & { signal?: AbortSignal }): Promise<LsResult>;
  readFile(options: ReadFileOptions & { signal?: AbortSignal }): Promise<ReadFileResult>;
  writeFile(options: WriteFileOptions & { signal?: AbortSignal }): Promise<WriteFileResult>;
  editFile(options: EditFileOptions & { signal?: AbortSignal }): Promise<EditFileResult>;
  glob(
    options: GlobOptions & { signal?: AbortSignal },
  ): Promise<{ pattern: string; cwd: string; matches: FileMatch[]; totalMatches: number; truncated: boolean }>;
  grep(options: GrepOptions & { signal?: AbortSignal }): Promise<GrepResult>;
  getFileInfo(path: string, options?: { signal?: AbortSignal }): Promise<FileEntry | null>;

  // Execution
  execute(options: {
    command: string;
    timeout?: number;
    cwd?: string;
    signal?: AbortSignal;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
  }): Promise<ExecutionResult>;

  runCode(options: {
    code: string;
    language?: string;
    timeout?: number;
    signal?: AbortSignal;
    onStdout?: (line: string) => void;
    onStderr?: (line: string) => void;
    onArtifact?: (artifact: unknown) => void;
  }): Promise<{ exitCode: number; output: string; artifacts: unknown[]; hasError: boolean }>;
}
