/**
 * OpenRouter model lookup — cached in-memory, shared by admin + user routes.
 */

import { AppError } from "@aibuddy/backend";

import { createLogger } from "./logger";

// ============================================================================
// Types
// ============================================================================

interface OpenRouterModel {
  id: string;
  name: string;
  description: string | null;
  pricing: { prompt: string; completion: string } | null;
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
  threshold: number;
  capabilities: Record<string, boolean>;
}

// ============================================================================
// Cache
// ============================================================================

let cachedModels: OpenRouterModel[] | null = null;
let cacheExpiresAt = 0;
const CACHE_TTL = 60 * 60 * 1000; // 1 hour

const log = createLogger("openrouter");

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

// ============================================================================
// Public API
// ============================================================================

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
    threshold: 0.8,
    capabilities,
  };
}
