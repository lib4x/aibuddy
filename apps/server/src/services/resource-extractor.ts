/**
 * Resource Extractor — scans agent messages for search tool outputs
 * and persists structured results (people/companies) to resource tables.
 *
 * Designed to run as fire-and-forget in onFinish — never blocks the main flow.
 * Fully decoupled: receives messages + repo, knows nothing about agent lifecycle.
 */

import { getToolName, isToolUIPart } from "ai";

import type { AppMessage, CreateResourceCompanyInput, CreateResourcePersonInput } from "@aibuddy/common";
import { TOOL_NAME_EXA_COMPANY_SEARCH, TOOL_NAME_EXA_PEOPLE_SEARCH } from "@aibuddy/common/ai/constants";
import type { SearchCompaniesOutput, SearchPeopleOutput } from "@aibuddy/common/tools/exa-search.tool";
import type { ResourceRepository } from "@aibuddy/backend";

import type { Logger } from "@/lib/logger";

// ── Result → Resource mappers ──

function toPersonResources(output: SearchPeopleOutput): CreateResourcePersonInput[] {
  if (!output.results?.length) return [];
  const query = output.query ?? "";
  return output.results.map((r) => ({
    url: r.url,
    title: r.title,
    name: r.person?.name,
    location: r.person?.location,
    summary: r.summary,
    highlights: r.highlights,
    workHistory: r.person?.workHistory,
    source: "exa",
    sourceQuery: query,
  }));
}

function toCompanyResources(output: SearchCompaniesOutput): CreateResourceCompanyInput[] {
  if (!output.results?.length) return [];
  const query = output.query ?? "";
  return output.results.map((r) => ({
    url: r.url,
    title: r.title,
    name: r.company?.name,
    description: r.company?.description,
    foundedYear: r.company?.foundedYear,
    summary: r.summary,
    highlights: r.highlights,
    workforce: r.company?.workforce?.total,
    headquarters: r.company?.headquarters,
    financials: r.company?.financials,
    webTrafficMonthly: r.company?.webTraffic?.visitsMonthly,
    source: "exa",
    sourceQuery: query,
  }));
}

// ── Main extractor ──

/**
 * Extract search results from a single assistant message and persist to resource tables.
 *
 * Scans one assistant message's parts for exa tool invocations with completed output,
 * then batch-upserts to resource_person / resource_company tables.
 *
 * Runs once per turn on the just-completed assistant message — earlier turns were
 * already indexed at their own turn-end, so re-scanning full history would only
 * redo persisted work (and inflate same-url collisions within one batch upsert).
 */
export async function indexSearchResources(
  message: AppMessage,
  userId: string,
  taskId: string,
  resourceRepo: ResourceRepository,
  log: Logger,
): Promise<void> {
  if (message.role !== "assistant") return;

  const persons: CreateResourcePersonInput[] = [];
  const companies: CreateResourceCompanyInput[] = [];

  for (const part of message.parts) {
    if (!isToolUIPart(part)) continue;
    if (part.state !== "output-available") continue;

    const toolName = getToolName(part);
    if (toolName === TOOL_NAME_EXA_PEOPLE_SEARCH) {
      persons.push(...toPersonResources(part.output as SearchPeopleOutput));
    } else if (toolName === TOOL_NAME_EXA_COMPANY_SEARCH) {
      companies.push(...toCompanyResources(part.output as SearchCompaniesOutput));
    }
  }

  if (persons.length === 0 && companies.length === 0) return;

  try {
    const ops: Promise<unknown>[] = [];
    if (persons.length > 0) ops.push(resourceRepo.upsertPersonBatch(userId, taskId, persons));
    if (companies.length > 0) ops.push(resourceRepo.upsertCompanyBatch(userId, taskId, companies));
    await Promise.all(ops);

    log.info("resource.extracted", {
      taskId,
      persons: persons.length,
      companies: companies.length,
    });
  } catch (error) {
    log.error("resource.extract_failed", { taskId, error });
  }
}
