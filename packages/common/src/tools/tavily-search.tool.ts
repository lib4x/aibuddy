/**
 * Tavily Search 工具 - 共享定义
 */

import { z } from "zod";

import { TOOL_NAME_TAVILY_SEARCH } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const tavilySearchInputSchema = z.object({
  query: z.string().describe("Search query"),
  searchDepth: z.enum(["basic", "advanced", "fast", "ultra-fast"]).optional().describe("Search depth level"),
  topic: z.enum(["general", "news", "finance"]).optional().describe("Search topic category"),
  maxResults: z.number().optional().describe("Maximum number of results to return (default: 5)"),
});

export const tavilySearchResultSchema = z.object({
  title: z.string().describe("Result title"),
  url: z.string().describe("Result URL"),
  content: z.string().describe("Result content snippet"),
  score: z.number().optional().describe("Relevance score"),
  publishedDate: z.string().optional().describe("Publication date"),
  favicon: z.string().optional().describe("Website favicon URL"),
});

export const tavilySearchOutputSchema = z.object({
  results: z.array(tavilySearchResultSchema).optional().describe("Search results"),
  answer: z.string().optional().describe("AI-generated answer summary"),
  query: z.string().optional().describe("Original search query"),
  responseTime: z.number().optional().describe("Response time in seconds"),
});

export type TavilySearchInput = z.infer<typeof tavilySearchInputSchema>;
export type TavilySearchResult = z.infer<typeof tavilySearchResultSchema>;
export type TavilySearchOutput = z.infer<typeof tavilySearchOutputSchema>;

export const tavilySearchBaseConfig: BaseToolConfig<typeof tavilySearchInputSchema> = {
  name: TOOL_NAME_TAVILY_SEARCH,
  inputSchema: tavilySearchInputSchema,
};
