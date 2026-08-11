/**
 * Exa Search tools — two independent ServerToolConfigs.
 *
 * exa_people_search   — people search with structured person entities
 * exa_company_search  — company search with structured company entities
 */

import { zodSchema } from "ai";
import Exa from "exa-js";

import { withDeadline } from "@aibuddy/common";
import type {
  SearchCompaniesOutput,
  SearchCompaniesResult,
  SearchPeopleOutput,
  SearchPeopleResult,
} from "@aibuddy/common/tools/exa-search.tool";
import {
  exaCompanySearchBaseConfig,
  exaPeopleSearchBaseConfig,
  searchCompaniesInputSchema,
  searchPeopleInputSchema,
} from "@aibuddy/common/tools/exa-search.tool";

import { defineTool } from "./define-tool";
import { compacted } from "./tool-compact-helpers";
import type { ServerToolConfig } from "./types";

// ── Shared Exa client ──

let exaClient: Exa | null = null;

function getExa() {
  if (!exaClient) exaClient = new Exa(process.env.EXA_API_KEY);
  return exaClient;
}

const DEFAULT_NUM_RESULTS = 10;

/** Exa 搜索的预算 ms。30s 没回基本是上游 / 网络故障,等下去对模型无价值。 */
const EXA_SEARCH_TIMEOUT_MS = 30_000;

// ── Raw result → typed output mappers ──

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- exa-js result type is untyped
type ExaRawResult = any;

function mapBaseFields(r: ExaRawResult) {
  return {
    title: (r.title as string) ?? "",
    url: r.url as string,
    publishedDate: (r.publishedDate as string) ?? undefined,
    author: (r.author as string) ?? undefined,
    highlights: (r.highlights as string[]) ?? undefined,
    summary: (r.summary as string) ?? undefined,
  };
}

function mapPersonResult(r: ExaRawResult): SearchPeopleResult {
  const entity = r.entities?.find((e: ExaRawResult) => e.type === "person");
  return {
    ...mapBaseFields(r),
    person: entity
      ? {
          name: entity.properties.name ?? undefined,
          location: entity.properties.location ?? undefined,
          workHistory: entity.properties.workHistory?.map((w: ExaRawResult) => ({
            title: w.title ?? undefined,
            location: w.location ?? undefined,
            company: w.company ? { id: w.company.id ?? undefined, name: w.company.name ?? undefined } : undefined,
            dates: w.dates ? { from: w.dates.from ?? undefined, to: w.dates.to ?? undefined } : undefined,
          })),
        }
      : undefined,
  };
}

function mapCompanyResult(r: ExaRawResult): SearchCompaniesResult {
  const entity = r.entities?.find((e: ExaRawResult) => e.type === "company");
  const props = entity?.properties;
  return {
    ...mapBaseFields(r),
    company: props
      ? {
          name: props.name ?? undefined,
          foundedYear: props.foundedYear ?? undefined,
          description: props.description ?? undefined,
          workforce: props.workforce ? { total: props.workforce.total ?? undefined } : undefined,
          headquarters: props.headquarters
            ? {
                address: props.headquarters.address ?? undefined,
                city: props.headquarters.city ?? undefined,
                postalCode: props.headquarters.postalCode ?? undefined,
                country: props.headquarters.country ?? undefined,
              }
            : undefined,
          financials: props.financials
            ? {
                revenueAnnual: props.financials.revenueAnnual ?? undefined,
                fundingTotal: props.financials.fundingTotal ?? undefined,
                fundingLatestRound: props.financials.fundingLatestRound
                  ? {
                      name: props.financials.fundingLatestRound.name ?? undefined,
                      date: props.financials.fundingLatestRound.date ?? undefined,
                      amount: props.financials.fundingLatestRound.amount ?? undefined,
                    }
                  : undefined,
              }
            : undefined,
          webTraffic: props.webTraffic ? { visitsMonthly: props.webTraffic.visitsMonthly ?? undefined } : undefined,
        }
      : undefined,
  };
}

// ── exa_people_search ──

const EXA_PEOPLE_SEARCH_INSTRUCTIONS = `### People Search: \`exa_people_search\`

Search for people (professionals, executives, researchers) using Exa's specialized index. Returns structured person data including work history. Synthesize results — never return raw search output.`;

const EXA_PEOPLE_SEARCH_DESCRIPTION = `Search for people using Exa's index of 1B+ professional profiles. Returns structured person data including work history.

## When to Use

- Finding specific people (executives, researchers, founders, engineers)
- Looking up professional backgrounds and career histories
- Discovering people by role/company/expertise

## Rules

- Use specific queries: "John Smith CEO Acme Corp" not "find a CEO"
- For general web search, use tavily_search instead`;

export const exaPeopleSearchServerConfig: ServerToolConfig<typeof searchPeopleInputSchema, SearchPeopleOutput> = {
  ...exaPeopleSearchBaseConfig,
  instructions: async () => EXA_PEOPLE_SEARCH_INSTRUCTIONS,
  createTools: async () => ({
    [exaPeopleSearchBaseConfig.name]: defineTool({
      description: EXA_PEOPLE_SEARCH_DESCRIPTION,
      inputSchema: zodSchema(searchPeopleInputSchema),
      execute: async ({ query, numResults }, { abortSignal }): Promise<SearchPeopleOutput> => {
        // exa-js 不支持 AbortSignal:withDeadline 同时挂自己的 30s 预算 + 上游 signal,
        // 任一触发都会让 executeToolCall 解锁,step 推进。底层 HTTP 仍会跑完但 orphan。
        const results = await withDeadline(
          getExa().search(query, {
            numResults: numResults ?? DEFAULT_NUM_RESULTS,
            category: "people",
            contents: { highlights: true, summary: true },
          }),
          { ms: EXA_SEARCH_TIMEOUT_MS, signal: abortSignal, label: "exa.people" },
        );
        return { results: results.results?.map(mapPersonResult), query };
      },
    }),
  }),
  compact: ({ input, output }) =>
    compacted({
      output: {
        query: input.query,
        resultCount: output.results?.length ?? 0,
        results: output.results?.map((r) => ({ title: r.title, url: r.url })),
      },
    }),
};

// ── exa_company_search ──

const EXA_COMPANY_SEARCH_INSTRUCTIONS = `### Company Search: \`exa_company_search\`

Search for companies using Exa's specialized index. Returns structured company data including financials, workforce, and headquarters. Synthesize results — never return raw search output.`;

const EXA_COMPANY_SEARCH_DESCRIPTION = `Search for companies using Exa's index of 50M+ company pages. Returns structured company data including financials, workforce, and headquarters.

## When to Use

- Researching companies (startups, enterprises, competitors)
- Looking up company details: funding, revenue, workforce size, headquarters
- Discovering companies by industry, product, or technology

## Rules

- Use specific queries: "AI infrastructure startups Series B 2024" not "AI companies"
- For general web search, use tavily_search instead`;

export const exaCompanySearchServerConfig: ServerToolConfig<typeof searchCompaniesInputSchema, SearchCompaniesOutput> =
  {
    ...exaCompanySearchBaseConfig,
    instructions: async () => EXA_COMPANY_SEARCH_INSTRUCTIONS,
    createTools: async () => ({
      [exaCompanySearchBaseConfig.name]: defineTool({
        description: EXA_COMPANY_SEARCH_DESCRIPTION,
        inputSchema: zodSchema(searchCompaniesInputSchema),
        execute: async ({ query, numResults }, { abortSignal }): Promise<SearchCompaniesOutput> => {
          const results = await withDeadline(
            getExa().search(query, {
              numResults: numResults ?? DEFAULT_NUM_RESULTS,
              category: "company",
              contents: { highlights: true, summary: true },
            }),
            { ms: EXA_SEARCH_TIMEOUT_MS, signal: abortSignal, label: "exa.company" },
          );
          return { results: results.results?.map(mapCompanyResult), query };
        },
      }),
    }),
    compact: ({ input, output }) =>
      compacted({
        output: {
          query: input.query,
          resultCount: output.results?.length ?? 0,
          results: output.results?.map((r) => ({ title: r.title, url: r.url })),
        },
      }),
  };
