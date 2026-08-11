/**
 * view_tool_call tool — the recovery counterpart to compaction's tool-output eviction.
 *
 * When a tool result is compacted (trim/llm), its raw input+output is offloaded to the sandbox at
 * `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`, and the placeholder left in context carries a
 * `view_tool_call("<toolCallId>")` recovery hint. This tool resolves that id → the offload path → the raw
 * bytes. Keyed by the stable `toolCallId` (what the model already sees), not a path — so the recovery
 * pointer is deployment-agnostic and short.
 *
 * Note: `drop`ped parts are NOT recoverable here — drop is a true purge (no offload, no pointer). Only
 * compacted (offloaded) tool outputs resolve; a dropped part's placeholder carries no `view_tool_call` hint.
 *
 * `read_file(<path>)` on the same offload path also works (the index card offers it too); this is the
 * ergonomic by-id alias.
 *
 * Naming aligned with `view_skill` — `view_*` = "fetch already-stored content by id".
 * Gating: registered only when the injected `deps.toolCompactionRepo` is wired (durable compaction active);
 * reads via the runtime `context.sandbox` at execute.
 */

import { zodSchema, type ToolSet } from "ai";
import { z } from "zod";

import type { ReadFileResult } from "@aibuddy/common";

import { toolOffloadPath } from "../compaction/tool/offload-path";
import { defineTool } from "./define-tool";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

const VIEW_TOOL_CALL_PARTIAL_INSTRUCTIONS = `### Tool-output recall: \`view_tool_call\`

When a tool result was compacted, its placeholder carries a \`view_tool_call("<toolCallId>")\` hint. 
Call it with that id to pull back the exact raw input/output. Escape hatch — most decisions should be made from the compacted gist; only recall when it's genuinely insufficient.`;

const VIEW_TOOL_CALL_DESCRIPTION = `Retrieve the full raw input/output of a past tool call whose output was compacted (elided to save space) from context.

## When to use

- A tool result in the transcript shows a recovery hint like \`view_tool_call("tool_…")\` (its output was elided to save space) and you need the exact values — not the compacted gist.
- You need to verify a specific value against the original tool output.

## When NOT to use

- For content still visible in the transcript — re-read it, don't re-fetch.
- Speculatively — only when the compacted gist is genuinely insufficient. This is an escape hatch.

## Input

- \`toolCallId\` — the id from the recovery hint (\`view_tool_call("<toolCallId>")\`).

## Output

- \`content\` — the raw { input, output } of that tool call.
- Or \`error\` — when it wasn't offloaded / the id is stale / it can't be read.`;

const viewToolCallInputSchema = z.object({
  toolCallId: z.string().min(1).describe('The tool call id from a recovery hint like view_tool_call("toolu_…").'),
});
type ViewToolCallInput = z.infer<typeof viewToolCallInputSchema>;
type ViewToolCallOutput = ReadFileResult | { error: string };

export const viewToolCallServerConfig: ServerToolConfig<typeof viewToolCallInputSchema, ViewToolCallOutput> = {
  name: "view_tool_call",
  inputSchema: viewToolCallInputSchema,

  instructions: async (deps: ToolBuildDeps) => {
    // Symmetric with the tool surface: only inject the partial when the tool is actually available.
    if (!deps.toolCompactionRepo) return "";
    return VIEW_TOOL_CALL_PARTIAL_INSTRUCTIONS;
  },

  createTools: async (deps: ToolBuildDeps): Promise<ToolSet> => {
    if (!deps.toolCompactionRepo) return {};

    const t = defineTool({
      description: VIEW_TOOL_CALL_DESCRIPTION,
      inputSchema: zodSchema(viewToolCallInputSchema),
      execute: async (input: ViewToolCallInput, { context, abortSignal }): Promise<ViewToolCallOutput> => {
        const { toolCallId } = input;
        const sandbox = context.sandbox;
        if (!sandbox) return { error: "No sandbox available to read the offloaded tool output." };
        // Shared path convention with the offload write side (tool-compactor) — single source, keyed by toolCallId.
        const path = toolOffloadPath(context.taskId, toolCallId);
        try {
          return await sandbox.readFile({ path, signal: abortSignal });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          return {
            error: `Could not recover tool call "${toolCallId}": ${message}. It may not have been offloaded (small / self-recovering tools aren't), or the id is stale.`,
          };
        }
      },
    });

    return { view_tool_call: t };
  },
};
