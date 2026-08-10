import { eq } from "drizzle-orm";
import { ipcMain } from "electron";

import type { ModelService } from "@aibuddy/backend";

import type { DesktopDatabase } from "../db";
import { model } from "../db/schemas";

// ============================================================================
// OpenRouter lookup (same as server's admin-service.ts)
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

let cachedModels: OpenRouterModel[] | null = null;
let cacheExpiresAt = 0;

async function getOpenRouterModels(): Promise<OpenRouterModel[]> {
  if (cachedModels && Date.now() < cacheExpiresAt) return cachedModels;

  const res = await fetch("https://openrouter.ai/api/v1/models", {
    headers: { "Content-Type": "application/json" },
  });
  if (!res.ok) throw new Error(`OpenRouter API error: ${res.status}`);

  const { data } = (await res.json()) as { data: OpenRouterModel[] };
  cachedModels = data;
  cacheExpiresAt = Date.now() + 60 * 60 * 1000; // 1 hour
  return data;
}

function lookupFromOpenRouter(models: OpenRouterModel[], openRouterId: string) {
  const found = models.find((m) => m.id === openRouterId);
  if (!found) return null;

  const slashIdx = found.id.indexOf("/");
  const providerSlug = slashIdx > 0 ? found.id.slice(0, slashIdx) : found.id;
  const slug = slashIdx > 0 ? found.id.slice(slashIdx + 1) : found.id;

  const inputPrice = found.pricing?.prompt ? parseFloat(found.pricing.prompt) * 1_000_000 : 0;
  const outputPrice = found.pricing?.completion ? parseFloat(found.pricing.completion) * 1_000_000 : 0;

  return {
    slug,
    name: found.name,
    description: found.description ?? "",
    provider: providerSlug,
    gatewayModelId: found.id,
    contextWindow: found.context_length ?? 128000,
    maxOutput: found.top_provider?.max_completion_tokens ?? 4096,
    inputPrice: Math.round(inputPrice * 10000) / 10000,
    outputPrice: Math.round(outputPrice * 10000) / 10000,
  };
}

// ============================================================================
// Handlers
// ============================================================================

export function registerModelHandlers(modelService: ModelService, db?: DesktopDatabase) {
  ipcMain.handle("model:list", async () => {
    return modelService.list();
  });

  ipcMain.handle("model:get", async (_event, slug: string) => {
    return modelService.getSysModelBySlug(slug);
  });

  ipcMain.handle("model:listUser", async () => {
    return modelService.list();
  });

  ipcMain.handle(
    "model:addUser",
    async (
      _event,
      input: {
        provider: string;
        modelId: string;
        displayName: string;
        contextWindow: number;
        maxOutput: number;
        inputPrice: number;
        outputPrice: number;
        reasoningEffort?: string;
      },
    ) => {
      if (!db) throw new Error("Database not available");

      const id = crypto.randomUUID();

      db.insert(model)
        .values({
          id,
          slug: input.modelId,
          name: input.displayName,
          provider: input.provider,
          providers: JSON.stringify([input.provider]),
          contextWindow: input.contextWindow,
          maxOutput: input.maxOutput,
          inputPrice: input.inputPrice,
          outputPrice: input.outputPrice,
          threshold: 0.8,
          minTier: "pro",
          capabilities: JSON.stringify({ tools: true }),
          ...(input.reasoningEffort !== undefined && { reasoningEffort: input.reasoningEffort }),
          enabled: 1,
          sortOrder: Date.now(),
        })
        .run();

      return { id, slug: input.modelId, name: input.displayName, provider: input.provider };
    },
  );

  ipcMain.handle(
    "model:updateUser",
    async (
      _event,
      id: string,
      input: {
        modelId?: string;
        displayName?: string;
        contextWindow?: number;
        maxOutput?: number;
        inputPrice?: number;
        outputPrice?: number;
        reasoningEffort?: string;
      },
    ) => {
      if (!db) throw new Error("Database not available");

      db.update(model)
        .set({
          ...(input.modelId !== undefined && { slug: input.modelId }),
          ...(input.displayName !== undefined && { name: input.displayName }),
          ...(input.contextWindow !== undefined && { contextWindow: input.contextWindow }),
          ...(input.maxOutput !== undefined && { maxOutput: input.maxOutput }),
          ...(input.inputPrice !== undefined && { inputPrice: input.inputPrice }),
          ...(input.outputPrice !== undefined && { outputPrice: input.outputPrice }),
          ...(input.reasoningEffort !== undefined && { reasoningEffort: input.reasoningEffort }),
        })
        .where(eq(model.id, id))
        .run();

      const row = db.select().from(model).where(eq(model.id, id)).get();
      return row;
    },
  );

  ipcMain.handle("model:removeUser", async (_event, id: string) => {
    if (!db) throw new Error("Database not available");
    db.delete(model).where(eq(model.id, id)).run();
  });

  ipcMain.handle("model:lookup", async (_event, openRouterId: string) => {
    let models: OpenRouterModel[];
    try {
      models = await getOpenRouterModels();
    } catch (e) {
      throw new Error(`Failed to fetch OpenRouter models: ${(e as Error).message}`);
    }

    const result = lookupFromOpenRouter(models, openRouterId);
    if (!result) {
      throw new Error(`Model "${openRouterId}" not found on OpenRouter (searched ${models.length} models)`);
    }

    return result;
  });
}
