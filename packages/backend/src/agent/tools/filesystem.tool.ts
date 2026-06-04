/**
 * Filesystem tool group — 6 tools from 1 config.
 * Ported from myna's filesystem.tool.ts.
 *
 * Tools delegate to sandbox operations via context.sandbox.
 */

import { tool, zodSchema } from "ai";
import { z } from "zod";

import {
  TOOL_NAME_EDIT_FILE,
  TOOL_NAME_FILESYSTEM,
  TOOL_NAME_GLOB,
  TOOL_NAME_GREP,
  TOOL_NAME_LS,
  TOOL_NAME_READ_FILE,
  TOOL_NAME_WRITE_FILE,
} from "@zapvol/common/ai/constants";
import {
  fsEditFileInputSchema,
  fsGlobInputSchema,
  fsGrepInputSchema,
  fsLsInputSchema,
  fsReadFileInputSchema,
  fsWriteFileInputSchema,
} from "@zapvol/common/tools/filesystem.tool";

import type { ZapvolContext } from "../context";
import { compactFilesystemOutput } from "./filesystem.compact";
import type { ServerToolConfig } from "./types";

const FILESYSTEM_INSTRUCTIONS = `### Filesystem Tools \`ls\`, \`read_file\`, \`write_file\`, \`edit_file\`, \`glob\`, \`grep\`

You have access to a filesystem which you can interact with using these tools. Always use **absolute paths** in the
format shown in the **Execution Environment** section.

- ls: list files in a directory (path optional — defaults to workspace root)
- read_file: read a **text** file (do NOT use for binary files)
- write_file: write to a file
- edit_file: edit a file (exact string replacement)
- glob: find files matching a relative pattern (e.g., \`**/*.py\`)
- grep: search for text within files`;

function getSandbox(experimental_context: unknown) {
  return (experimental_context as ZapvolContext).sandbox;
}

export const filesystemServerConfig: ServerToolConfig<
  z.ZodObject<Record<string, z.ZodTypeAny>>,
  Record<string, unknown>
> = {
  name: TOOL_NAME_FILESYSTEM,
  prompt: async () => FILESYSTEM_INSTRUCTIONS,

  createTools: async () => ({
    [TOOL_NAME_LS]: tool({
      description: "Lists files and directories. Use absolute paths. Useful before read_file/edit_file.",
      inputSchema: zodSchema(fsLsInputSchema),
      execute: async ({ path, recursive = false }, { abortSignal, experimental_context }) => {
        const sandbox = getSandbox(experimental_context);
        return sandbox.ls({ path, recursive, signal: abortSignal });
      },
    }),

    [TOOL_NAME_READ_FILE]: tool({
      description:
        "Read a text file and return its contents. Not for binary files (images, PDFs, archives) — binary content cannot be decoded as text and will return garbled output.",
      inputSchema: zodSchema(fsReadFileInputSchema),
      execute: async ({ path, offset = 0, limit = 500, encoding = "utf8" }, { abortSignal, experimental_context }) => {
        const sandbox = getSandbox(experimental_context);
        return sandbox.readFile({ path, offset, limit, encoding, signal: abortSignal });
      },
    }),

    [TOOL_NAME_WRITE_FILE]: tool({
      description: "Write content to a file. Path must be absolute. Parent directories created automatically.",
      inputSchema: zodSchema(fsWriteFileInputSchema),
      execute: async (
        { path, content, encoding = "utf8", createDirs = true },
        { abortSignal, experimental_context },
      ) => {
        const sandbox = getSandbox(experimental_context);
        return sandbox.writeFile({ path, content, encoding, createDirs, signal: abortSignal });
      },
    }),

    [TOOL_NAME_EDIT_FILE]: tool({
      description:
        "Exact string replacement in files. old_string must match exactly one location in the file — if it matches multiple locations, the edit is ambiguous and will fail. Read the file first to verify the exact text to replace.",
      inputSchema: zodSchema(fsEditFileInputSchema),
      execute: async ({ path, old_string, new_string, replace_all = false }, { abortSignal, experimental_context }) => {
        const sandbox = getSandbox(experimental_context);
        return sandbox.editFile({
          path,
          operations: [{ search: old_string, replace: new_string, all: replace_all }],
          signal: abortSignal,
        });
      },
    }),

    [TOOL_NAME_GREP]: tool({
      description:
        "Search for a regex pattern in files. Returns matching file paths by default, or matching lines with content mode. Use the glob parameter to narrow the search scope.",
      inputSchema: zodSchema(fsGrepInputSchema),
      execute: async (
        { pattern, path, glob, output_mode = "files_with_matches", ignoreCase, maxMatches = 1000 },
        { abortSignal, experimental_context },
      ) => {
        const sandbox = getSandbox(experimental_context);
        return sandbox.grep({
          pattern,
          path,
          glob,
          outputMode: output_mode,
          ignoreCase,
          maxMatches,
          signal: abortSignal,
        });
      },
    }),

    [TOOL_NAME_GLOB]: tool({
      description: "Find files matching a glob pattern. Patterns are relative to workspace root.",
      inputSchema: zodSchema(fsGlobInputSchema),
      execute: async ({ pattern, maxResults = 1000 }, { abortSignal, experimental_context }) => {
        const sandbox = getSandbox(experimental_context);
        return sandbox.glob({ pattern, maxResults, signal: abortSignal });
      },
    }),
  }),

  // LLM 驱动的压缩——见 filesystem.compact.ts。
  // 结构化字段（path / 行数 / 大小 / 计数）永远保留做回读锚点；
  // LLM 失败会自动降级到纯结构化输出（等价于旧版行为）。
  compact: (toolName, input, output, hint, ctx) => compactFilesystemOutput(toolName, input, output, hint, ctx),

  /**
   * 资源去重(tool dedupe)钩子。按 toolName 分发:
   *
   * - `read_file`:`file:${path}:${offset}-${limit}`(offset/limit 影响输出,必须入 key)
   * - `ls`:`ls:${path}:${recursive}`(recursive 改变输出维度)
   * - `glob`:`glob:${pattern}:${maxResults}`
   * - `grep`:不参与(查询结果会因文件改动变化,且 maxMatches 上限可能截断)
   * - `write_file` / `edit_file`:不参与(写操作有副作用,绝对不能 dedup)
   *
   * key 完全决定"这次 call 的输出语义";不同 key 视为不同资源,各自独立去重。
   */
  resourceKey: (toolName, input) => {
    if (toolName === TOOL_NAME_READ_FILE) {
      const { path, offset = 0, limit = 500 } = input as { path: string; offset?: number; limit?: number };
      if (!path) return null;
      return `file:${path}:${offset}-${limit}`;
    }
    if (toolName === TOOL_NAME_LS) {
      const { path, recursive = false } = input as { path: string; recursive?: boolean };
      if (!path) return null;
      return `ls:${path}:${recursive ? "R" : ""}`;
    }
    if (toolName === TOOL_NAME_GLOB) {
      const { pattern, maxResults = 1000 } = input as { pattern: string; maxResults?: number };
      if (!pattern) return null;
      return `glob:${pattern}:${maxResults}`;
    }
    return null;
  },
};
