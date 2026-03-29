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

import { truncateHead, truncateString } from "../compaction/utils";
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

  compact: (toolName, input, output, { budget, level }) => {
    let compactedInput: Record<string, unknown> | undefined;
    let compactedOutput: Record<string, unknown> | undefined;

    // Compress output
    switch (toolName) {
      case TOOL_NAME_READ_FILE: {
        const content = output.content as string | undefined;
        if (content && content.length > budget) {
          compactedOutput =
            level === "summary"
              ? { ...output, content: truncateHead(content, budget, `, file at ${output.path}`) }
              : { ...output, content: truncateString(content, budget >> 1, budget >> 1) };
        }
        break;
      }
      case TOOL_NAME_GREP: {
        const matches = output.matches as unknown[] | undefined;
        const keepCount = level === "summary" ? 3 : Math.max(5, Math.floor(budget / 200));
        if (matches && matches.length > keepCount) {
          compactedOutput = {
            ...output,
            matches: matches.slice(0, keepCount),
            _note: `${matches.length - keepCount} more omitted`,
          };
        }
        break;
      }
    }

    // Compress input
    switch (toolName) {
      case TOOL_NAME_WRITE_FILE: {
        const content = input.content as string | undefined;
        if (content && content.length > budget) {
          compactedInput = { ...input, content: truncateHead(content, budget, `, wrote to ${input.path}`) };
        }
        break;
      }
      case TOOL_NAME_EDIT_FILE: {
        const updates: Record<string, string> = {};
        for (const key of ["old_string", "new_string"] as const) {
          const val = input[key] as string | undefined;
          if (val && val.length > budget) {
            updates[key] = truncateHead(val, budget, `, edit in ${input.path}`);
          }
        }
        if (Object.keys(updates).length > 0) {
          compactedInput = { ...input, ...updates };
        }
        break;
      }
    }

    if (!compactedInput && !compactedOutput) return undefined;
    return { input: compactedInput, output: compactedOutput };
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
      description: "Read a text file. Do NOT use for binary files (images, PDFs, archives).",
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
      description: "Exact string replacement in files. old_string must be unique. Use read_file first.",
      inputSchema: zodSchema(fsEditFileInputSchema),
      execute: async ({ path, old_string, new_string, replace_all = false }, { experimental_context }) => {
        const sandbox = getSandbox(experimental_context, TOOL_NAME_EDIT_FILE);
        return sandbox.editFile({ path, operations: [{ search: old_string, replace: new_string, all: replace_all }] });
      },
    }),

    [TOOL_NAME_GREP]: tool({
      description: "Search for a pattern in files.",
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
