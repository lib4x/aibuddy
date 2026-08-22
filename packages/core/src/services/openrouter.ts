/**
 * OpenRouter model lookup — fetch the public model catalog, cache it in-memory
 * (1h TTL), and project one model id into our model-row shape.
 *
 * Shared by every host that manages models: server admin + user model routes, and
 * the desktop model handler. Pure external-catalog logic — `fetch` only, no repo /
 * platform deps — so it lives in core and both hosts import the one implementation.
 */

import { AppError } from "@aibuddy/errors";
import { getLogger } from "@aibuddy/logger";

interface OpenRouterModel {
  id: string;
  name: string;
  description: string | null;
  pricing: {
    prompt: string;
    completion: string;
    /** Cache-write (creation) price per token, as a decimal string. Absent for models without prompt caching. */
    input_cache_write?: string;
    /** Cache-read (hit) price per token, as a decimal string. */
    input_cache_read?: string;
  } | null;
  context_length: number | null;
  top_provider: { max_completion_tokens: number | null } | null;
  architecture: { modality: string; input_modalities: string[]; output_modalities: string[] } | null;
}

export interface OpenRouterLookupResult {
  slug: string;
  name: string;
  description: string;
  provider: string;
  gatewayModelId: string;
  providers: string[];
  contextWindow: number;
  maxOutput: number;
  inputPrice: number;
  outputPrice: number;
  cacheWritePrice: number;
  cacheReadPrice: number;
  threshold: number;
  capabilities: Record<string, boolean>;
}

const log = getLogger("openrouter");

let cachedModels: OpenRouterModel[] | null = null;
let cacheExpiresAt = 0;
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

async function getModels(): Promise<OpenRouterModel[]> {
  if (cachedModels && Date.now() < cacheExpiresAt) {
    return cachedModels;
  }
  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`OpenRouter API error: ${res.status}`);
  const { data } = (await res.json()) as { data: OpenRouterModel[] };
  cachedModels = data;
  cacheExpiresAt = Date.now() + CACHE_TTL;
  return data;
}

/** Look up one OpenRouter model id and project it into our model-row shape. */
export async function lookupOpenRouterModel(openRouterId: string): Promise<OpenRouterLookupResult> {
  let models: OpenRouterModel[];
  try {
    models = await getModels();
  } catch (e) {
    log.error("openrouter.fetchFailed", { error: (e as Error).message });
    throw AppError.validation(`Failed to fetch OpenRouter models: ${(e as Error).message}`);
  }

  const found = models.find((m) => m.id === openRouterId);
  if (!found) {
    log.error("openrouter.notFound", { openRouterId, totalModels: models.length });
    throw AppError.notFound(`Model "${openRouterId}" not found on OpenRouter (searched ${models.length} models)`);
  }

  const slashIdx = found.id.indexOf("/");
  const providerSlug = slashIdx > 0 ? found.id.slice(0, slashIdx) : found.id;
  const slug = slashIdx > 0 ? found.id.slice(slashIdx + 1) : found.id;

  const inputPrice = found.pricing?.prompt ? parseFloat(found.pricing.prompt) * 1_000_000 : 0;
  const outputPrice = found.pricing?.completion ? parseFloat(found.pricing.completion) * 1_000_000 : 0;
  const cacheWritePrice = found.pricing?.input_cache_write
    ? parseFloat(found.pricing.input_cache_write) * 1_000_000
    : 0;
  const cacheReadPrice = found.pricing?.input_cache_read ? parseFloat(found.pricing.input_cache_read) * 1_000_000 : 0;

  const capabilities: Record<string, boolean> = { tools: true };
  if (found.architecture?.input_modalities?.includes("image")) {
    capabilities.vision = true;
  }

  return {
    slug,
    name: found.name,
    description: found.description ?? "",
    provider: providerSlug,
    gatewayModelId: found.id,
    providers: [providerSlug],
    contextWindow: found.context_length ?? 128000,
    maxOutput: found.top_provider?.max_completion_tokens ?? 4096,
    inputPrice: Math.round(inputPrice * 10000) / 10000,
    outputPrice: Math.round(outputPrice * 10000) / 10000,
    cacheWritePrice: Math.round(cacheWritePrice * 10000) / 10000,
    cacheReadPrice: Math.round(cacheReadPrice * 10000) / 10000,
    threshold: 0.8,
    capabilities,
  };
}
