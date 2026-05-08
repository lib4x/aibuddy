import { createAnthropic } from "@ai-sdk/anthropic";
import { devToolsMiddleware } from "@ai-sdk/devtools";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel, ModelMessage, SystemModelMessage } from "ai";
import { gateway, wrapLanguageModel } from "ai";

import type { Logger } from "../logger";

/** BYOK provider key — a single provider's credentials */
export interface ProviderKey {
  apiKey: string;
  baseUrl?: string;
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
  if (id.startsWith("moonshot-") || id.startsWith("kimi-")) {
    return { prefix: "moonshotai", slug: id };
  }
  if (id.startsWith("deepseek-")) {
    return { prefix: "deepseek", slug: id };
  }
  if (id.startsWith("doubao-") || id.startsWith("ep-")) {
    return { prefix: "doubao", slug: id };
  }
  return { prefix: "anthropic", slug: id };
}

/**
 * Create an AI SDK language model.
 *
 * When `providerKey` is provided (BYOK):
 *   Uses the key to create a native provider client (anthropic, openai, etc.)
 *
 * When `providerKey` is omitted (platform):
 *   Uses gateway() which reads AI_GATEWAY_API_KEY from process.env.
 */
export function createModel(modelId: string, providerKey?: ProviderKey): LanguageModel {
  const { prefix, slug } = parseModelId(modelId);
  const fullId = modelId.includes("/") ? modelId : `${prefix}/${slug}`;

  if (providerKey) {
    const cast = (m: unknown) => m as any as LanguageModel;
    // DeepSeek (and any future provider that ships dual API surfaces) exposes
    // both OpenAI-compatible (`https://api.deepseek.com`) and Anthropic-
    // compatible (`https://api.deepseek.com/anthropic`) endpoints. We let the
    // user paste whichever URL DeepSeek's docs gave them and route by suffix.
    const wantsAnthropicProtocol = providerKey.baseUrl?.endsWith("/anthropic");
    if (wantsAnthropicProtocol) {
      return cast(createAnthropic({ apiKey: providerKey.apiKey, baseURL: providerKey.baseUrl })(slug));
    }
    switch (prefix) {
      case "anthropic":
        return cast(createAnthropic({ apiKey: providerKey.apiKey, baseURL: providerKey.baseUrl })(slug));
      case "openai":
      default:
        // .chat() forces Chat Completions API (/chat/completions). The default callable
        // form switched to Responses API (/responses) in @ai-sdk/openai v3, which
        // OpenAI-compatible third parties (Moonshot, DeepSeek, …) don't implement.
        return cast(createOpenAI({ apiKey: providerKey.apiKey, baseURL: providerKey.baseUrl }).chat(slug));
    }
  }

  // Platform: env-based gateway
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

export interface CacheControlOptions {
  /**
   * 由上游（step-compactor）提供的稳定压缩前缀终点下标。
   *
   * 当提供且 >= 0 时，替代原本基于 `Math.floor(length / 2)` 的启发式中点断点。
   * 该位置跨 step byte-identical（round 摘要条数稳定），是命中率最高的 mid-prefix
   * 断点。若未提供或为 -1，回退到长对话中点启发式。
   */
  extraBreakpointAt?: number;
  /**
   * 可选 logger — 若提供，`applyCacheControl` 会在 Anthropic 路径完成打点后
   * 直接发出 `cache.breakpoints_placed` debug 事件（主缓存命中率 dashboard 的数据源）。
   * 非 Anthropic 路径不 emit——文档里明确该 event 不应来自 Gemini / OpenAI 分支。
   */
  logger?: Logger;
  /** 合并进 `cache.breakpoints_placed` event 的额外字段（如 `taskId`、`step`）。 */
  logContext?: Record<string, unknown>;
}

/**
 * Add cache control breakpoints to messages.
 *
 * Follows Anthropic best practices:
 * 1. Always cache the last message (hit rate on next turn)
 * 2. Cache last user message if last isn't user (stable context during tool calls)
 * 3. Mid-prefix checkpoint:
 *    - If `extraBreakpointAt` provided (compaction boundary) → use it
 *    - Else for long conversations (>20 messages) → fall back to length/2 heuristic
 */
export function applyCacheControl(
  messages: ModelMessage[],
  model: LanguageModel,
  opts: CacheControlOptions = {},
): ModelMessage[] {
  if (!isAnthropicModel(model) || messages.length === 0) {
    return messages;
  }

  const result = [...messages];
  const lastIndex = result.length - 1;
  const marked = new Set<number>();

  const addCache = (index: number) => {
    if (index < 0 || index >= result.length || marked.has(index)) return;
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
    marked.add(index);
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

  // 3. Mid-prefix checkpoint — prefer the semantic compaction boundary over
  //    the length/2 heuristic. The boundary is stable across steps; length/2
  //    drifts as the tail grows.
  const { extraBreakpointAt } = opts;
  const extraBreakpointUsed = typeof extraBreakpointAt === "number" && extraBreakpointAt >= 0;
  if (extraBreakpointUsed) {
    addCache(extraBreakpointAt);
  } else if (result.length > 20) {
    addCache(Math.floor(result.length / 2));
  }

  // Telemetry — emit directly from here so the event is derived from the
  // authoritative `marked` set instead of re-scanning `providerOptions` in
  // the caller. Shape is load-bearing: `operations/dashboards.md` queries it
  // as the primary cache-hit-ratio data source.
  if (opts.logger) {
    opts.logger.debug("cache.breakpoints_placed", {
      ...opts.logContext,
      messagesCount: result.length,
      compactedPrefixEnd: extraBreakpointAt,
      extraBreakpointUsed,
      placedAt: [...marked].sort((a, b) => a - b),
      lastRole: result[lastIndex].role,
    });
  }

  return result;
}
