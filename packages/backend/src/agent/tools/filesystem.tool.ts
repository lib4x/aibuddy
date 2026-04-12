/**
 * Filesystem tool group — 6 tools from 1 config.
 * Ported from myna's filesystem.tool.ts.
 *
 * Tools delegate to sandbox operations via context.sandbox.
 */

import { tool, zodSchema } from "ai";
import { z } from "zod";

import type { ServerToolConfig } from "@zapvol/common";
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

const FILESYSTEM_PROMPT = `### Filesystem Tools \`ls\`, \`read_file\`, \`write_file\`, \`edit_file\`, \`glob\`, \`grep\`

You have access to a filesystem which you can interact with using these tools. Always use **absolute paths** in the
format shown in the **Execution Environment** section.

- ls: list files in a directory (path optional — defaults to workspace root)
- read_file: read a **text** file (do NOT use for binary files)
- write_file: write to a file
- edit_file: edit a file (exact string replacement)
- glob: find files matching a relative pattern (e.g., \`**/*.py\`)
- grep: search for text within files`;

function getSandbox(experimental_context: unknown, toolName: string) {
  const ctx = experimental_context as ZapvolContext | undefined;
  if (!ctx?.sandbox) throw new Error(`Sandbox is required for ${toolName}`);
  return ctx.sandbox;
}

export const filesystemServerConfig: ServerToolConfig<
  z.ZodObject<Record<string, z.ZodTypeAny>>,
  Record<string, unknown>
> = {
  name: TOOL_NAME_FILESYSTEM,
  requiredCapabilities: ["fileOps"],
  prompt: async () => FILESYSTEM_PROMPT,

  compact: (toolName, input, output) => {
    switch (toolName) {
      // read_file: output 大（文件内容），input 小（路径）
      case TOOL_NAME_READ_FILE: {
        return {
          output: {
            path: output.path,
            totalLines: output.totalLines,
            linesRead: output.linesRead,
            offset: output.offset,
            size: output.size,
          },
        };
      }

      // write_file: input 大（写入内容），output 小（状态）
      case TOOL_NAME_WRITE_FILE: {
        const content = input.content as string | undefined;
        return {
          input: { ...input, content: `[${content?.length ?? 0} chars written]` },
        };
      }

      // edit_file: input 大（old_string/new_string），output 含 diff
      case TOOL_NAME_EDIT_FILE: {
        const oldStr = input.old_string as string | undefined;
        const newStr = input.new_string as string | undefined;
        return {
          input: {
            ...input,
            old_string: `[${oldStr?.length ?? 0} chars]`,
            new_string: `[${newStr?.length ?? 0} chars]`,
          },
          output: {
            path: output.path,
            operationsApplied: output.operationsApplied,
            linesChanged: output.linesChanged,
          },
        };
      }

      // grep: output 大（匹配结果列表）
      case TOOL_NAME_GREP: {
        const matches = output.matches as unknown[] | undefined;
        const files = output.files as string[] | undefined;
        return {
          output: {
            pattern: output.pattern,
            searchPath: output.searchPath,
            outputMode: output.outputMode,
            totalMatches: output.totalMatches,
            filesSearched: output.filesSearched,
            ...(files && { files: files.slice(0, 10), _filesOmitted: Math.max(0, files.length - 10) }),
            ...(matches && { matches: matches.slice(0, 5), _matchesOmitted: Math.max(0, matches.length - 5) }),
          },
        };
      }

      // glob: output 大（匹配文件列表）
      case TOOL_NAME_GLOB: {
        const matches = output.matches as unknown[] | undefined;
        return {
          output: {
            pattern: output.pattern,
            totalMatches: output.totalMatches,
            matches: matches?.slice(0, 10),
            _matchesOmitted: Math.max(0, (matches?.length ?? 0) - 10),
          },
        };
      }

      // ls: output 大（目录条目列表）
      case TOOL_NAME_LS: {
        const entries = output.entries as unknown[] | undefined;
        return {
          output: {
            path: output.path,
            totalCount: output.totalCount,
            entries: entries?.slice(0, 10),
            _entriesOmitted: Math.max(0, (entries?.length ?? 0) - 10),
          },
        };
      }

      default:
        return undefined;
    }
  },

  createTools: async () => ({
    [TOOL_NAME_LS]: tool({
      description: "Lists files and directories. Use absolute paths. Useful before read_file/edit_file.",
      inputSchema: zodSchema(fsLsInputSchema),
      execute: async ({ path, recursive = false }, { experimental_context }) => {
        const sandbox = getSandbox(experimental_context, TOOL_NAME_LS);
        return sandbox.ls({ path, recursive });
      },
    }),

    [TOOL_NAME_READ_FILE]: tool({
      description:
        "Read a text file and return its contents. Not for binary files (images, PDFs, archives) — binary content cannot be decoded as text and will return garbled output.",
      inputSchema: zodSchema(fsReadFileInputSchema),
      execute: async ({ path, offset = 0, limit = 500, encoding = "utf8" }, { experimental_context }) => {
        const sandbox = getSandbox(experimental_context, TOOL_NAME_READ_FILE);
        return sandbox.readFile({ path, offset, limit, encoding });
      },
    }),

    [TOOL_NAME_WRITE_FILE]: tool({
      description: "Write content to a file. Path must be absolute. Parent directories created automatically.",
      inputSchema: zodSchema(fsWriteFileInputSchema),
      execute: async ({ path, content, encoding = "utf8", createDirs = true }, { experimental_context }) => {
        const sandbox = getSandbox(experimental_context, TOOL_NAME_WRITE_FILE);
        return sandbox.writeFile({ path, content, encoding, createDirs });
      },
    }),

    [TOOL_NAME_EDIT_FILE]: tool({
      description:
        "Exact string replacement in files. old_string must match exactly one location in the file — if it matches multiple locations, the edit is ambiguous and will fail. Read the file first to verify the exact text to replace.",
      inputSchema: zodSchema(fsEditFileInputSchema),
      execute: async ({ path, old_string, new_string, replace_all = false }, { experimental_context }) => {
        const sandbox = getSandbox(experimental_context, TOOL_NAME_EDIT_FILE);
        return sandbox.editFile({ path, operations: [{ search: old_string, replace: new_string, all: replace_all }] });
      },
    }),

    [TOOL_NAME_GREP]: tool({
      description:
        "Search for a regex pattern in files. Returns matching file paths by default, or matching lines with content mode. Use the glob parameter to narrow the search scope.",
      inputSchema: zodSchema(fsGrepInputSchema),
      execute: async (
        { pattern, path, glob, output_mode = "files_with_matches", ignoreCase, maxMatches = 1000 },
        { experimental_context },
      ) => {
        const sandbox = getSandbox(experimental_context, TOOL_NAME_GREP);
        return sandbox.grep({ pattern, path, glob, outputMode: output_mode, ignoreCase, maxMatches });
      },
    }),

    [TOOL_NAME_GLOB]: tool({
      description: "Find files matching a glob pattern. Patterns are relative to workspace root.",
      inputSchema: zodSchema(fsGlobInputSchema),
      execute: async ({ pattern, maxResults = 1000 }, { experimental_context }) => {
        const sandbox = getSandbox(experimental_context, TOOL_NAME_GLOB);
        return sandbox.glob({ pattern, maxResults });
      },
    }),
  }),
};
