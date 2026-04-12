/**
 * Exa Search 工具 - 共享定义
 *
 * 两个独立工具：exa_people_search / exa_company_search，各有专属输出结构。
 */

import { z } from "zod";

import { TOOL_NAME_EXA_COMPANY_SEARCH, TOOL_NAME_EXA_PEOPLE_SEARCH } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

// ── exa_people_search ──

export const searchPeopleInputSchema = z.object({
  query: z.string().describe("Search query for finding people (e.g. 'AI researchers at Google', 'CEO of Stripe')"),
  numResults: z.number().default(5).describe("Number of results to return (default: 5)"),
});

const personWorkHistorySchema = z.object({
  title: z.string().optional().describe("Job title"),
  location: z.string().optional().describe("Work location"),
  company: z
    .object({
      id: z.string().optional(),
      name: z.string().optional(),
    })
    .optional()
    .describe("Company reference"),
  dates: z
    .object({
      from: z.string().optional(),
      to: z.string().optional(),
    })
    .optional()
    .describe("Employment date range"),
});

const personEntitySchema = z.object({
  name: z.string().optional().describe("Person's full name"),
  location: z.string().optional().describe("Person's location"),
  workHistory: z.array(personWorkHistorySchema).optional().describe("Employment history"),
});

export const searchPeopleResultSchema = z.object({
  title: z.string().describe("Result title"),
  url: z.string().describe("Result URL"),
  publishedDate: z.string().optional().describe("Publication date"),
  author: z.string().optional().describe("Author name"),
  highlights: z.array(z.string()).optional().describe("Relevant text highlights"),
  summary: z.string().optional().describe("AI-generated summary"),
  person: personEntitySchema.optional().describe("Structured person data"),
});

export const searchPeopleOutputSchema = z.object({
  results: z.array(searchPeopleResultSchema).optional().describe("People search results"),
  query: z.string().optional().describe("Original search query"),
});

export type SearchPeopleInput = z.infer<typeof searchPeopleInputSchema>;
export type SearchPeopleResult = z.infer<typeof searchPeopleResultSchema>;
export type SearchPeopleOutput = z.infer<typeof searchPeopleOutputSchema>;

// ── exa_company_search ──

export const searchCompaniesInputSchema = z.object({
  query: z
    .string()
    .describe("Search query for finding companies (e.g. 'AI startups in SF', 'cloud infrastructure companies')"),
  numResults: z.number().optional().describe("Number of results to return (default: 5)"),
});

const companyEntitySchema = z.object({
  name: z.string().optional().describe("Company name"),
  foundedYear: z.number().optional().describe("Year founded"),
  description: z.string().optional().describe("Company description"),
  workforce: z
    .object({
      total: z.number().optional(),
    })
    .optional()
    .describe("Workforce size"),
  headquarters: z
    .object({
      address: z.string().optional(),
      city: z.string().optional(),
      postalCode: z.string().optional(),
      country: z.string().optional(),
    })
    .optional()
    .describe("Headquarters location"),
  financials: z
    .object({
      revenueAnnual: z.number().optional(),
      fundingTotal: z.number().optional(),
      fundingLatestRound: z
        .object({
          name: z.string().optional(),
          date: z.string().optional(),
          amount: z.number().optional(),
        })
        .optional(),
    })
    .optional()
    .describe("Financial information"),
  webTraffic: z
    .object({
      visitsMonthly: z.number().optional(),
    })
    .optional()
    .describe("Web traffic data"),
});

export const searchCompaniesResultSchema = z.object({
  title: z.string().describe("Result title"),
  url: z.string().describe("Result URL"),
  publishedDate: z.string().optional().describe("Publication date"),
  author: z.string().optional().describe("Author name"),
  highlights: z.array(z.string()).optional().describe("Relevant text highlights"),
  summary: z.string().optional().describe("AI-generated summary"),
  company: companyEntitySchema.optional().describe("Structured company data"),
});

export const searchCompaniesOutputSchema = z.object({
  results: z.array(searchCompaniesResultSchema).optional().describe("Company search results"),
  query: z.string().optional().describe("Original search query"),
});

export type SearchCompaniesInput = z.infer<typeof searchCompaniesInputSchema>;
export type SearchCompaniesResult = z.infer<typeof searchCompaniesResultSchema>;
export type SearchCompaniesOutput = z.infer<typeof searchCompaniesOutputSchema>;

// ── Base configs ──

export const exaPeopleSearchBaseConfig: BaseToolConfig<typeof searchPeopleInputSchema> = {
  name: TOOL_NAME_EXA_PEOPLE_SEARCH,
  inputSchema: searchPeopleInputSchema,
};

export const exaCompanySearchBaseConfig: BaseToolConfig<typeof searchCompaniesInputSchema> = {
  name: TOOL_NAME_EXA_COMPANY_SEARCH,
  inputSchema: searchCompaniesInputSchema,
};
