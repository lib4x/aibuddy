/**
 * Filesystem tool group — 6 tools from 1 config.
 * Ported from myna's filesystem.tool.ts.
 *
 * Tools delegate to sandbox operations via context.sandbox.
 */

import { zodSchema } from "ai";
import { z } from "zod";

import {
  TOOL_NAME_EDIT_FILE,
  TOOL_NAME_FILESYSTEM,
  TOOL_NAME_GLOB,
  TOOL_NAME_GREP,
  TOOL_NAME_LS,
  TOOL_NAME_READ_FILE,
  TOOL_NAME_WRITE_FILE,
} from "@aibuddy/common/ai/constants";
import {
  fsEditFileInputSchema,
  fsGlobInputSchema,
  fsGrepInputSchema,
  fsLsInputSchema,
  fsReadFileInputSchema,
  fsWriteFileInputSchema,
} from "@aibuddy/common/tools/filesystem.tool";

import type { ToolContext } from "@aibuddy/tool";
import { defineTool } from "@aibuddy/tool";
import { compactFilesystemOutput } from "./filesystem.compact";
import type { ServerToolConfig, ToolBuildDeps } from "@aibuddy/tool";

const FILESYSTEM_INSTRUCTIONS = `### Filesystem Tools \`ls\`, \`read_file\`, \`write_file\`, \`edit_file\`, \`glob\`, \`grep\`

You have access to a filesystem which you can interact with using these tools. Always use **absolute paths** in the
format shown in the **Execution Environment** section.

- ls: list files in a directory (path optional — defaults to workspace root)
- read_file: read a **text** file (do NOT use for binary files)
- write_file: write to a file
- edit_file: edit a file (exact string replacement)
- glob: find files matching a relative pattern (e.g., \`**/*.py\`)
- grep: search for text within files`;

function getSandbox(context: ToolContext) {
  return context.sandbox;
}

export const filesystemServerConfig: ServerToolConfig<
  z.ZodObject<Record<string, z.ZodTypeAny>>,
  Record<string, unknown>
> = {
  name: TOOL_NAME_FILESYSTEM,
  instructions: async () => FILESYSTEM_INSTRUCTIONS,

  createTools: async (_deps: ToolBuildDeps) => ({
    [TOOL_NAME_LS]: defineTool({
      description: "Lists files and directories. Use absolute paths. Useful before read_file/edit_file.",
      inputSchema: zodSchema(fsLsInputSchema),
      execute: async ({ path, recursive = false }, { abortSignal, context }) => {
        const sandbox = getSandbox(context);
        const result = await sandbox.ls({ path, recursive, signal: abortSignal });
        // Serialize Date → ISO string at the model boundary: AI SDK's jsonValueSchema
        // rejects Date instances, so a raw `modifiedAt` would fail prompt validation on
        // the follow-up model call and abort the run (mirrors complete.tool.ts).
        return {
          ...result,
          entries: result.entries.map((entry) => ({
            ...entry,
            modifiedAt: entry.modifiedAt?.toISOString(),
          })),
        };
      },
    }),

    [TOOL_NAME_READ_FILE]: defineTool({
      description:
        "Read a text file and return its contents. Not for binary files (images, PDFs, archives) — binary content cannot be decoded as text and will return garbled output.",
      inputSchema: zodSchema(fsReadFileInputSchema),
      execute: async ({ path, offset = 0, limit = 500, encoding = "utf8" }, { abortSignal, context }) => {
        const sandbox = getSandbox(context);
        return sandbox.readFile({ path, offset, limit, encoding, signal: abortSignal });
      },
    }),

    [TOOL_NAME_WRITE_FILE]: defineTool({
      description:
        "Write a file: give the absolute `path` first, then the `content`. Overwrites an existing file; parent directories are created automatically.",
      inputSchema: zodSchema(fsWriteFileInputSchema),
      execute: async ({ path, content, encoding = "utf8", createDirs = true }, { abortSignal, context }) => {
        const sandbox = getSandbox(context);
        return sandbox.writeFile({ path, content, encoding, createDirs, signal: abortSignal });
      },
    }),

    [TOOL_NAME_EDIT_FILE]: defineTool({
      description:
        "Exact string replacement in files. old_string must match exactly one location in the file — if it matches multiple locations, the edit is ambiguous and will fail. Read the file first to verify the exact text to replace.",
      inputSchema: zodSchema(fsEditFileInputSchema),
      execute: async ({ path, old_string, new_string, replace_all = false }, { abortSignal, context }) => {
        const sandbox = getSandbox(context);
        return sandbox.editFile({
          path,
          operations: [{ search: old_string, replace: new_string, all: replace_all }],
          signal: abortSignal,
        });
      },
    }),

    [TOOL_NAME_GREP]: defineTool({
      description:
        "Search for a regex pattern in files. Returns matching file paths by default, or matching lines with content mode. Use the glob parameter to narrow the search scope.",
      inputSchema: zodSchema(fsGrepInputSchema),
      execute: async (
        { pattern, path, glob, output_mode = "files_with_matches", ignoreCase, maxMatches = 1000 },
        { abortSignal, context },
      ) => {
        const sandbox = getSandbox(context);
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

    [TOOL_NAME_GLOB]: defineTool({
      description: "Find files matching a glob pattern. Patterns are relative to workspace root.",
      inputSchema: zodSchema(fsGlobInputSchema),
      execute: async ({ pattern, maxResults = 1000 }, { abortSignal, context }) => {
        const sandbox = getSandbox(context);
        return sandbox.glob({ pattern, maxResults, signal: abortSignal });
      },
    }),
  }),

  // 确定性首尾截断,零 LLM——见 filesystem.compact.ts。文件是活的可重读源:结构字段(path/行数/大小/计数)
  // 保留做锚点,内容首尾截断,恢复走 read_file(path) 重读当前文件(带 note → 不 offload、不给 view_tool_call)。
  compact: (p) => compactFilesystemOutput(p),
};
