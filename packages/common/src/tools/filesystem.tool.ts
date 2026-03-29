/**
 * Filesystem 工具组 — 共享定义
 */

import { z } from "zod";

import {
  TOOL_NAME_EDIT_FILE,
  TOOL_NAME_GLOB,
  TOOL_NAME_GREP,
  TOOL_NAME_LS,
  TOOL_NAME_READ_FILE,
  TOOL_NAME_WRITE_FILE,
} from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

// ============================================================
// ls
// ============================================================

export const fsLsInputSchema = z.object({
  path: z.string().optional().describe("Absolute path to the directory to list. Defaults to workspace root."),
  recursive: z.boolean().optional().describe("List files recursively (default: false)"),
});

export type FsLsInput = z.infer<typeof fsLsInputSchema>;
export type FsLsOutput = {
  path: string;
  entries: Array<{
    name: string;
    path: string;
    type: "file" | "directory" | "symlink";
    size?: number;
    isHidden?: boolean;
  }>;
  totalCount: number;
};

export const fsLsBaseConfig: BaseToolConfig<typeof fsLsInputSchema> = {
  name: TOOL_NAME_LS,
  inputSchema: fsLsInputSchema,
};

// ============================================================
// read_file
// ============================================================

export const fsReadFileInputSchema = z.object({
  path: z.string().describe("Absolute path to the file"),
  offset: z.number().optional().describe("Line number to start reading from (default: 0)"),
  limit: z.number().optional().describe("Maximum number of lines to read (default: 500)"),
  encoding: z.enum(["utf8", "base64", "binary"]).optional().describe("File encoding (default: utf8)"),
});

export type FsReadFileInput = z.infer<typeof fsReadFileInputSchema>;
export type FsReadFileOutput = {
  path: string;
  content: string;
  size: number;
  encoding: string;
  offset: number;
  limit: number;
  totalLines: number;
  linesRead: number;
};

export const fsReadFileBaseConfig: BaseToolConfig<typeof fsReadFileInputSchema> = {
  name: TOOL_NAME_READ_FILE,
  inputSchema: fsReadFileInputSchema,
};

// ============================================================
// write_file
// ============================================================

const PATH_DESCRIPTION =
  "Absolute file path in the sandbox. Use the path separator and format shown in the Execution Environment section of your instructions.";

export const fsWriteFileInputSchema = z.object({
  path: z.string().describe(PATH_DESCRIPTION),
  content: z.string().describe("Content to write to the file"),
  encoding: z.enum(["utf8", "base64", "binary"]).optional().describe("File encoding (default: utf8)"),
  createDirs: z.boolean().optional().describe("Create parent directories (default: true)"),
});

export type FsWriteFileInput = z.infer<typeof fsWriteFileInputSchema>;
export type FsWriteFileOutput = {
  path: string;
  bytesWritten: number;
  created: boolean;
};

export const fsWriteFileBaseConfig: BaseToolConfig<typeof fsWriteFileInputSchema> = {
  name: TOOL_NAME_WRITE_FILE,
  inputSchema: fsWriteFileInputSchema,
};

// ============================================================
// edit_file
// ============================================================

export const fsEditFileInputSchema = z.object({
  path: z.string().describe("Absolute path to the file"),
  old_string: z.string().describe("The exact text to replace (must be unique in the file)"),
  new_string: z.string().describe("The replacement text"),
  replace_all: z.boolean().optional().default(false).describe("Replace all occurrences (default: false)"),
});

export type FsEditFileInput = z.infer<typeof fsEditFileInputSchema>;
export type FsEditFileOutput = {
  path: string;
  operationsApplied: number;
  linesChanged: number;
  diff: string;
};

export const fsEditFileBaseConfig: BaseToolConfig<typeof fsEditFileInputSchema> = {
  name: TOOL_NAME_EDIT_FILE,
  inputSchema: fsEditFileInputSchema,
};

// ============================================================
// grep
// ============================================================

export const fsGrepInputSchema = z.object({
  pattern: z.string().describe("Text to search for (literal string)"),
  path: z.string().optional().describe("Absolute path to search in. Defaults to workspace root."),
  glob: z.string().optional().describe('Glob pattern to filter files (e.g., "*.py", "**/*.js")'),
  output_mode: z
    .enum(["files_with_matches", "content", "count"])
    .optional()
    .describe("Output format: files_with_matches (default), content, or count"),
  ignoreCase: z.boolean().optional().describe("Case-insensitive search"),
  maxMatches: z.number().optional().describe("Maximum matches to return (default: 1000)"),
});

export type FsGrepInput = z.infer<typeof fsGrepInputSchema>;
export type FsGrepOutput = {
  pattern: string;
  searchPath: string;
  outputMode: "files_with_matches" | "content" | "count";
  files?: string[];
  matches?: Array<{ file: string; line: number; content: string; matchedText: string }>;
  counts?: Array<{ file: string; count: number }>;
  totalMatches: number;
  filesSearched: number;
  truncated: boolean;
};

export const fsGrepBaseConfig: BaseToolConfig<typeof fsGrepInputSchema> = {
  name: TOOL_NAME_GREP,
  inputSchema: fsGrepInputSchema,
};

// ============================================================
// glob
// ============================================================

export const fsGlobInputSchema = z.object({
  pattern: z.string().describe('Relative glob pattern (e.g., "**/*.py", "*.txt", "src/**/*.ts").'),
  maxResults: z.number().optional().describe("Maximum number of results to return (default: 1000)"),
});

export type FsGlobInput = z.infer<typeof fsGlobInputSchema>;
export type FsGlobOutput = {
  pattern: string;
  cwd: string;
  matches: Array<{ path: string; relativePath: string; type: "file" | "directory" }>;
  totalMatches: number;
  truncated: boolean;
};

export const fsGlobBaseConfig: BaseToolConfig<typeof fsGlobInputSchema> = {
  name: TOOL_NAME_GLOB,
  inputSchema: fsGlobInputSchema,
};
