/**
 * Tool Search — server config.
 *
 * Provides tool_search for discovering and activating deferred MCP tools.
 * When many MCP tools are connected, their schemas are deferred (hidden from
 * the model via activeTools) to save context window. The model calls tool_search
 * to discover relevant MCP tools, which become visible in subsequent steps.
 *
 * If toolDiscovery is not active on context, both tools and prompt are omitted.
 */

import { zodSchema, type ToolSet } from "ai";
import { z } from "zod";

import { TOOL_NAME_TOOL_SEARCH } from "@aibuddy/common";

import type { DiscoverableToolEntry } from "../tool-discovery";
import { defineTool } from "./define-tool";
import { compacted } from "./tool-compact-helpers";
import type { ServerToolConfig, ToolBuildDeps } from "./types";

// ── Input / Output schemas ──────────────────────────────────────

const toolSearchInputSchema = z.object({
  query: z.string().describe("Search query — keywords to match against tool names and descriptions"),
  max_results: z.number().optional().default(5).describe("Maximum number of results to return (default: 5)"),
});

type ToolSearchInput = z.infer<typeof toolSearchInputSchema>;

interface ToolSearchMatch {
  name: string;
  description: string;
}

interface ToolSearchOutput {
  matches: ToolSearchMatch[];
  message: string;
}

// ── Search algorithm ────────────────────────────────────────────

const MAX_DESCRIPTION_LENGTH = 80;

function searchTools(
  entries: ReadonlyArray<DiscoverableToolEntry>,
  query: string,
  maxResults: number,
): ToolSearchMatch[] {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const scored = entries.map((entry) => {
    const nameLower = entry.name.toLowerCase();
    const haystack = `${nameLower} ${entry.description.toLowerCase()}`;
    let score = 0;

    for (const token of tokens) {
      if (haystack.includes(token)) score++;
      // Boost exact name segment match (MCP tools use serverName_toolName)
      if (nameLower.includes(token)) score += 2;
    }

    return { entry, score };
  });

  return scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxResults)
    .map((s) => ({ name: s.entry.name, description: s.entry.description }));
}

function truncateDescription(desc: string): string {
  if (desc.length <= MAX_DESCRIPTION_LENGTH) return desc;
  return desc.slice(0, MAX_DESCRIPTION_LENGTH - 3) + "...";
}

// ── Prompt template ─────────────────────────────────────────────

function buildInstructions(entries: ReadonlyArray<DiscoverableToolEntry>): string {
  const list = entries
    .map((e) => `- \`${e.name}\`: ${truncateDescription(e.description) || "(no description)"}`)
    .join("\n");

  return `### Deferred MCP Tools: \`tool_search\`

Some MCP tools are deferred to save context. Use \`tool_search\` to discover and activate them before use.

#### Available Deferred Tools

${list}

#### Usage

1. Identify the tool you need from the list above
2. Call \`tool_search\` with relevant keywords (e.g. "gmail send" or "github issue")
3. Matched tools become available immediately in the next step`;
}

// ── ServerToolConfig ────────────────────────────────────────────

export const toolSearchServerConfig: ServerToolConfig = {
  name: TOOL_NAME_TOOL_SEARCH,

  instructions: async (deps: ToolBuildDeps) => {
    const pool = deps.toolDiscovery;
    if (!pool?.active) return "";
    return buildInstructions(pool.deferred);
  },

  createTools: async (deps: ToolBuildDeps): Promise<ToolSet> => {
    const pool = deps.toolDiscovery;
    if (!pool?.active) return {};

    return {
      [TOOL_NAME_TOOL_SEARCH]: defineTool({
        description:
          "Search for and activate deferred MCP tools by keyword. " +
          "Returns matching tool names and descriptions. " +
          "Matched tools become available for use in subsequent steps.",
        inputSchema: zodSchema(toolSearchInputSchema),
        execute: async ({ query, max_results }: ToolSearchInput): Promise<ToolSearchOutput> => {
          const matches = searchTools(pool.deferred, query, max_results ?? 5);

          if (matches.length === 0) {
            return {
              matches: [],
              message: `No tools found matching "${query}". Try different keywords or check the deferred tools list in the system prompt.`,
            };
          }

          pool.discover(matches.map((m) => m.name));

          return {
            matches,
            message: `Found ${matches.length} tool(s). They are now active and available for use.`,
          };
        },
      }),
    };
  },

  compact: ({ output }) => {
    const o = output as ToolSearchOutput;
    return compacted({
      output: {
        matchCount: o.matches?.length ?? 0,
        matchNames: o.matches?.map((m) => m.name) ?? [],
        message: o.message,
      },
    });
  },

  toClientOutput: (output) => {
    const o = output as ToolSearchOutput;
    return { matches: o.matches, message: o.message };
  },
};
