/**
 * Tavily Search tool — server config.
 * Ported from myna's tavily-search.tool.ts.
 */

import { tavily } from "@tavily/core";
import { tool, zodSchema } from "ai";

import type { ServerToolConfig } from "@zapvol/common";
import type { TavilySearchOutput } from "@zapvol/common/tools/tavily-search.tool";
import { tavilySearchBaseConfig, tavilySearchInputSchema } from "@zapvol/common/tools/tavily-search.tool";

const TAVILY_SEARCH_DESCRIPTION = `Search the web for real-time information about any topic. Returns summarized information from search results and relevant URLs.

Use this tool when you need up-to-date information that might not be available or correct in your training data, or when you need to verify current facts.

This includes queries about:
- Libraries, frameworks, and tools whose APIs, best practices, or usage instructions are frequently updated
- Current events or technology news
- Informational queries similar to what you might Google

Configuration:
- Includes AI-generated answer summary
- Returns up to 5 results
- Uses advanced search depth for comprehensive results
- Excludes raw content and images for efficiency`;

let tvly: ReturnType<typeof tavily> | null = null;

function getTavily() {
  if (!tvly) tvly = tavily();
  return tvly;
}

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
  compact: (_toolName, input, output) => {
    // 保留 answer 摘要 + 每条结果的标题和链接，丢弃 content 正文
    return {
      output: {
        query: input.query,
        answer: output.answer,
        resultCount: output.results?.length ?? 0,
        results: output.results?.map((r) => ({ title: r.title, url: r.url })),
      },
    };
  },
  prompt: async () => "",
  createTools: async () => ({
    [tavilySearchBaseConfig.name]: tool({
      description: TAVILY_SEARCH_DESCRIPTION,
      inputSchema: zodSchema(tavilySearchInputSchema),
      execute: async ({ query, searchDepth, topic, maxResults }): Promise<TavilySearchOutput> => {
        const results = await getTavily().search(query, {
          ...TAVILY_SEARCH_CONFIG,
          searchDepth,
          topic,
          maxResults,
        });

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
};
