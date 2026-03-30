import { createAnthropic } from "@ai-sdk/anthropic";
import { devToolsMiddleware } from "@ai-sdk/devtools";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel, ModelMessage, SystemModelMessage } from "ai";
import { gateway, wrapLanguageModel } from "ai";

/**
 * Default gateway model ID.
 * Format: "provider/model" (e.g., "anthropic/claude-sonnet-4.6")
 *
 * The AI SDK gateway routes to the correct provider automatically.
 * Requires AI_GATEWAY_API_KEY environment variable.
 */
const DEFAULT_GATEWAY_MODEL_ID = "anthropic/claude-sonnet-4.6";

/**
 * Per-provider API keys for BYOK (desktop / self-hosted).
 * Keys: provider id (e.g. "anthropic", "openai", "ai-gateway").
 */
export interface ProviderKeyMap {
  [provider: string]: { apiKey: string; baseUrl?: string };
}

/** Parse "provider/model" or bare model slug into { prefix, slug }. */
function parseModelId(id: string): { prefix: string; slug: string } {
  if (id.includes("/")) {
    const slash = id.indexOf("/");
    return { prefix: id.slice(0, slash), slug: id.slice(slash + 1) };
  }
  if (id.startsWith("gpt-") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) {
    return { prefix: "openai", slug: id };
  }
  if (id.startsWith("claude-") || id.startsWith("claude_")) {
    return { prefix: "anthropic", slug: id };
  }
  if (id.startsWith("gemini-")) {
    return { prefix: "google", slug: id };
  }
  if (id.startsWith("grok-")) {
    return { prefix: "xai", slug: id };
  }
  return { prefix: "anthropic", slug: id };
}

/**
 * Create an AI SDK language model.
 *
 * When `providerKeys` is provided (BYOK / desktop):
 *   1. Try native provider client (anthropic, openai).
 *   2. Fall back to gateway with the stored ai-gateway key.
 *
 * When `providerKeys` is omitted (server):
 *   Uses gateway() which reads AI_GATEWAY_API_KEY from process.env.
 */
export function createModel(modelId?: string, providerKeys?: ProviderKeyMap): LanguageModel {
  const id = modelId || DEFAULT_GATEWAY_MODEL_ID;
  const { prefix, slug } = parseModelId(id);
  const fullId = id.includes("/") ? id : `${prefix}/${slug}`;

  if (providerKeys) {
    // 1. Native provider key
    const specific = providerKeys[prefix];
    if (specific) {
      const cast = (m: unknown) => m as any as LanguageModel;
      switch (prefix) {
        case "anthropic":
          return cast(createAnthropic({ apiKey: specific.apiKey, baseURL: specific.baseUrl })(slug));
        case "openai":
          return cast(createOpenAI({ apiKey: specific.apiKey, baseURL: specific.baseUrl })(slug));
        default:
          return cast(createOpenAI({ apiKey: specific.apiKey, baseURL: specific.baseUrl })(slug));
      }
    }

    // 2. AI Gateway key
    const gw = providerKeys["ai-gateway"];
    if (gw) {
      process.env.AI_GATEWAY_API_KEY = gw.apiKey;
      return wrapDevTools(gateway(fullId));
    }
  }

  // 3. Fallback: env-based gateway (server / dev with .env)
  return wrapDevTools(gateway(fullId));
}

/**
 * Wrap a gateway model with devtools middleware in development only.
 */
function wrapDevTools(model: LanguageModel): LanguageModel {
  if (process.env.NODE_ENV !== "development") return model;
  // gateway() always returns an object, safe to narrow from LanguageModel
  return wrapLanguageModel({ model: model as any, middleware: devToolsMiddleware() });
}

// ============================================================================
// Cache control — Anthropic optimization
// ============================================================================

function isAnthropicModel(model: LanguageModel): boolean {
  if (typeof model === "string") {
    return model.includes("anthropic") || model.includes("claude");
  }
  const m = model as { provider?: string; modelId?: string };
  return (
    (m.provider?.includes("anthropic") ?? false) ||
    (m.modelId?.includes("anthropic") ?? false) ||
    (m.modelId?.includes("claude") ?? false)
  );
}

/**
 * Wrap system instructions with Anthropic cache control.
 *
 * For Anthropic models, returns SystemModelMessage with ephemeral cache.
 * For other providers, returns the string as-is.
 */
export function createCachedInstructions(
  instructions: string | SystemModelMessage | SystemModelMessage[],
  model: LanguageModel,
): string | SystemModelMessage | SystemModelMessage[] {
  if (!isAnthropicModel(model)) {
    return instructions;
  }

  const cacheControl = {
    anthropic: {
      cacheControl: { type: "ephemeral" as const },
    },
  };

  if (typeof instructions === "string") {
    return {
      role: "system",
      content: instructions,
      providerOptions: cacheControl,
    };
  }

  if (Array.isArray(instructions)) {
    return instructions.map((msg) => ({
      ...msg,
      providerOptions: {
        ...msg.providerOptions,
        ...cacheControl,
      },
    }));
  }

  return {
    ...instructions,
    providerOptions: {
      ...instructions.providerOptions,
      ...cacheControl,
    },
  };
}

/**
 * Add cache control breakpoints to messages.
 *
 * Follows Anthropic best practices:
 * 1. Always cache the last message (hit rate on next turn)
 * 2. Cache last user message if last isn't user (stable context during tool calls)
 * 3. Add midpoint checkpoint for long conversations (>20 messages)
 */
export function applyCacheControl(messages: ModelMessage[], model: LanguageModel): ModelMessage[] {
  if (!isAnthropicModel(model) || messages.length === 0) {
    return messages;
  }

  const result = [...messages];
  const lastIndex = result.length - 1;

  const addCache = (index: number) => {
    if (index < 0 || index >= result.length) return;
    const msg = result[index];
    result[index] = {
      ...msg,
      providerOptions: {
        ...msg.providerOptions,
        anthropic: {
          ...(((msg.providerOptions as Record<string, unknown>)?.anthropic as Record<string, unknown>) || {}),
          cacheControl: { type: "ephemeral" as const },
        },
      },
    };
  };

  // 1. Always cache last message
  addCache(lastIndex);

  // 2. If last message is not user, cache last user message too
  if (result[lastIndex].role !== "user") {
    for (let i = lastIndex - 1; i >= 0; i--) {
      if (result[i].role === "user") {
        addCache(i);
        break;
      }
    }
  }

  // 3. For long conversations, add midpoint checkpoint
  if (result.length > 20) {
    addCache(Math.floor(result.length / 2));
  }

  return result;
}
