/**
 * Tavily Search tool — server config.
 * Ported from myna's tavily-search.tool.ts.
 */

import { tavily } from "@tavily/core";
import { zodSchema } from "ai";

import { withDeadline } from "@aibuddy/common";
import type { TavilySearchOutput } from "@aibuddy/common/tools/tavily-search.tool";
import { tavilySearchBaseConfig, tavilySearchInputSchema } from "@aibuddy/common/tools/tavily-search.tool";

import { defineTool } from "./define-tool";
import { compacted } from "./tool-compact-helpers";
import type { ServerToolConfig } from "./types";

const TAVILY_SEARCH_INSTRUCTIONS = `### Web Search: \`tavily_search\`

Construct specific, targeted queries rather than broad ones. Synthesize results — never return raw search output.`;

const TAVILY_SEARCH_DESCRIPTION = `Search the web for real-time information. Returns an AI-generated answer summary along with up to 5 source results, each with title, URL, and content snippet.

## When to Use

- Up-to-date information not available in training data
- Verification of current facts, events, or technology news
- Libraries, frameworks, and tools with frequently updated APIs or best practices
- Informational queries similar to what you might search online

## Rules

- Use specific, targeted queries — broad queries like "tell me about React" return low-signal results, while "React 19 useActionState hook API" returns actionable information
- Multiple targeted searches are better than one broad search when covering different aspects of a topic`;

let tavily1: ReturnType<typeof tavily> | null = null;

function getTavily() {
  if (!tavily1) tavily1 = tavily();
  return tavily1;
}

/** Tavily 搜索的预算 ms。30s 没回基本是上游 / 网络故障。 */
const TAVILY_SEARCH_TIMEOUT_MS = 30_000;

const TAVILY_SEARCH_CONFIG = {
  includeAnswer: true,
  maxResults: 5,
  searchDepth: "advanced" as const,
  includeRawContent: undefined,
  includeImages: false,
  includeFavicon: true,
  includeUsage: true,
};

export const tavilySearchServerConfig: ServerToolConfig<typeof tavilySearchInputSchema, TavilySearchOutput> = {
  ...tavilySearchBaseConfig,
  instructions: async () => TAVILY_SEARCH_INSTRUCTIONS,
  createTools: async () => ({
    [tavilySearchBaseConfig.name]: defineTool({
      description: TAVILY_SEARCH_DESCRIPTION,
      inputSchema: zodSchema(tavilySearchInputSchema),
      execute: async ({ query, searchDepth, topic, maxResults }, { abortSignal }): Promise<TavilySearchOutput> => {
        // @tavily/core 不支持 AbortSignal:withDeadline 同时挂自己的 30s 预算 + 上游 signal,
        // 任一触发都会让 executeToolCall 解锁,step 推进。底层 HTTP 仍会跑完但 orphan。
        const results = await withDeadline(
          getTavily().search(query, {
            ...TAVILY_SEARCH_CONFIG,
            searchDepth,
            topic,
            maxResults,
          }),
          { ms: TAVILY_SEARCH_TIMEOUT_MS, signal: abortSignal, label: "tavily.search" },
        );

        return {
          results: results.results?.map((result) => ({
            title: result.title,
            url: result.url,
            content: result.content,
            score: result.score,
            publishedDate: result.publishedDate,
            favicon: result.favicon,
          })),
          answer: results.answer,
          query: results.query,
          responseTime: results.responseTime,
        };
      },
    }),
  }),

  compact: ({ input, output }) => {
    // 保留 answer 摘要 + 每条结果的标题和链接，丢弃 content 正文
    return compacted({
      output: {
        query: input.query,
        answer: output.answer,
        resultCount: output.results?.length ?? 0,
        results: output.results?.map((r) => ({ title: r.title, url: r.url })),
      },
    });
  },
};
