/**
 * 沙箱操作相关类型
 */

// ============================================================
// 编码 —— browser-safe:不用 node 的 `Buffer`/`BufferEncoding`,因为 @aibuddy/common 被浏览器端
// @aibuddy/app 消费(无 node 类型)。字面量都是 node `BufferEncoding` 的有效值,后端 sandbox 实现可直接透传给 fs。
// ============================================================

export type SandboxEncoding =
  | "utf-8"
  | "utf8"
  | "ascii"
  | "base64"
  | "base64url"
  | "hex"
  | "latin1"
  | "binary"
  | "ucs2"
  | "utf16le";

// ============================================================
// 基础文件类型
// ============================================================

export interface FileEntry {
  name: string;
  path: string;
  type: "file" | "directory" | "symlink";
  size?: number;
  modifiedAt?: Date;
  isHidden?: boolean;
}

export interface FileMatch {
  path: string;
  relativePath: string;
  type: "file" | "directory";
}

export interface TextMatch {
  file: string;
  line: number;
  content: string;
  matchedText: string;
}

// ============================================================
// 通用执行类型
// ============================================================

export interface ExecutionResult {
  exitCode: number;
  result: string;
  executionTime?: number;
  artifacts?: unknown;
}

export interface CodeExecuteOptions {
  argv?: string[];
  envs?: Record<string, string>;
  timeout?: number;
}

export interface CommandExecuteOptions {
  cwd?: string;
  envs?: Record<string, string>;
  timeout?: number;
}

// ============================================================
// 目录操作
// ============================================================

export interface LsOptions {
  path?: string;
  recursive?: boolean;
}

export interface LsResult {
  path: string;
  entries: FileEntry[];
  totalCount: number;
  totalFiles: number;
  totalDirectories: number;
}

// ============================================================
// 文件读取
// ============================================================

export interface ReadFileOptions {
  path: string;
  offset?: number;
  limit?: number;
  encoding?: SandboxEncoding;
}

export interface ReadFileResult {
  path: string;
  content: string;
  size: number;
  encoding: string;
  offset: number;
  limit: number;
  totalLines: number;
  linesRead: number;
}

// ============================================================
// 文件写入
// ============================================================

export interface WriteFileOptions {
  path: string;
  content: string | Uint8Array;
  encoding?: SandboxEncoding;
  createDirs?: boolean;
}

export interface WriteFileResult {
  path: string;
  bytesWritten: number;
  created: boolean;
}

// ============================================================
// 文件编辑
// ============================================================

export interface EditFileOperation {
  search: string | RegExp;
  replace: string;
  all?: boolean;
}

export interface EditFileOptions {
  path: string;
  operations: EditFileOperation[];
}

export interface EditFileResult {
  path: string;
  operationsApplied: number;
  linesChanged: number;
  diff: string;
}

// ============================================================
// Glob 搜索
// ============================================================

export interface GlobOptions {
  pattern: string;
  workspace?: string;
  maxResults?: number;
}

export interface GlobResult {
  pattern: string;
  cwd: string;
  matches: FileMatch[];
  totalMatches: number;
  truncated: boolean;
}

// ============================================================
// Grep 搜索
// ============================================================

export interface GrepOptions {
  pattern: string;
  path?: string;
  glob?: string;
  workspace?: string;
  outputMode?: "files_with_matches" | "content" | "count";
  ignoreCase?: boolean;
  maxMatches?: number;
}

interface GrepResultBase {
  pattern: string;
  searchPath: string;
  totalMatches: number;
  filesSearched: number;
  truncated: boolean;
}

export type GrepResult =
  | (GrepResultBase & {
      outputMode: "files_with_matches";
      files: string[];
    })
  | (GrepResultBase & {
      outputMode: "content";
      matches: TextMatch[];
    })
  | (GrepResultBase & {
      outputMode: "count";
      counts: Array<{ file: string; count: number }>;
    });
