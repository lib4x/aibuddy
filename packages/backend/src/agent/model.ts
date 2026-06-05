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
   * 当提供且 >= 0 时，标记此处为 mid-prefix cache breakpoint。该位置跨 step
   * byte-identical（turn 摘要条数稳定），是命中率最高的断点。
   *
   * **v2 设计**：当此值在跨步间从 `priorExtraBreakpointAt` 变到 `extraBreakpointAt`
   * （turn replace / K_RECENT 触发激活了新的 turn summary），同时放旧位置 + 新位置两个 breakpoint —— 旧 cache
   * 仍存活,本步至少 hit 到旧位置;新位置为下一步 hit 铺垫。
   */
  extraBreakpointAt?: number;
  /**
   * 上一步的 `extraBreakpointAt`。当 `extraBreakpointAt !== priorExtraBreakpointAt`
   * 且两者都 >= 0 时，触发"双 breakpoint"优化 —— 同时标记新旧两个位置。
   */
  priorExtraBreakpointAt?: number;
  /**
   * 当前 step 索引（0-based）。step 0 是 turn 内第一次 LLM 调用，cache 还未建立 →
   * 跳过 mid-prefix breakpoint（写无人读，纯亏 25%）。
   */
  stepIndex?: number;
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
 * **v2 设计：按 expected reads ≥ 2 决定放不放**。
 *
 * Anthropic cache_write = 1.25× input, cache_read = 0.10× input。盈亏平衡 N ≈ 1.28
 * （prefix 被读 ≥ 2 次才不亏）。每个 breakpoint 都要算预期 reads:
 *
 * 1. **mid-prefix**（stablePrefixEnd）—— 整 loop 内每步都读，N≫2，**正 ROI**。
 *    条件:`stepIndex >= 1` 且 `extraBreakpointAt >= 0`。Step 0 跳过（无后续 read）。
 *
 * 2. **last user** —— 长 ReAct 内多次读。条件:消息中存在 tool_use（暗示进入多 step loop）。
 *    无 tool 的简单单轮对话不放（N≈1 边缘亏）。
 *
 * 3. **last message** —— 只下一步读一次，N≈1 边缘负 ROI。**v2 默认不放**。
 *
 * 4. **double breakpoint**（turn replace / K_RECENT 触发的那一步）—— 当 `extraBreakpointAt` 从
 *    `priorExtraBreakpointAt` 移动，同时标记新旧两位置:旧 cache 仍存活 hit 到旧点,
 *    新点为下一步铺垫。几乎零额外成本（marker 是位置标记，不重算 write）。
 *
 * 跨轮 cache 不投入（TTL 5min 大概率过期，write 钱白花）。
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

  const { extraBreakpointAt, priorExtraBreakpointAt, stepIndex = 0 } = opts;
  const extraBreakpointValid = typeof extraBreakpointAt === "number" && extraBreakpointAt >= 0;
  const priorBreakpointValid = typeof priorExtraBreakpointAt === "number" && priorExtraBreakpointAt >= 0;
  const hasToolUse = detectToolUse(result);

  // 1. mid-prefix —— 仅 step >= 1 且 extraBreakpointAt 有效时放
  //    Step 0 跳过：cache 还未建立，写无人读 → 纯亏
  if (stepIndex >= 1 && extraBreakpointValid) {
    addCache(extraBreakpointAt);
  }

  // 2. double breakpoint —— extraBreakpointAt 跨步移动时同时放旧位置
  //    旧 cache 仍存活，本步至少 hit 到旧点 → 减少触发那步的 cache miss tokens
  if (stepIndex >= 1 && extraBreakpointValid && priorBreakpointValid && priorExtraBreakpointAt !== extraBreakpointAt) {
    addCache(priorExtraBreakpointAt);
  }

  // 3. last user —— 仅有 tool_use（多 step ReAct）时放
  //    简单单轮无工具对话跳过，N≈1 亏 25%
  if (hasToolUse) {
    for (let i = lastIndex; i >= 0; i--) {
      if (result[i].role === "user") {
        addCache(i);
        break;
      }
    }
  }

  // 注意:v1 的"always cache last message"已删除 —— N≈1 边缘负 ROI。

  // Telemetry — emit directly from here so the event is derived from the
  // authoritative `marked` set instead of re-scanning `providerOptions` in
  // the caller. Shape is load-bearing: `operations/dashboards.md` queries it
  // as the primary cache-hit-ratio data source.
  if (opts.logger) {
    opts.logger.debug("cache.breakpoints_placed", {
      ...opts.logContext,
      messagesCount: result.length,
      compactedPrefixEnd: extraBreakpointAt,
      priorCompactedPrefixEnd: priorExtraBreakpointAt,
      stepIndex,
      hasToolUse,
      midPrefixPlaced: stepIndex >= 1 && extraBreakpointValid,
      doubleBreakpoint:
        stepIndex >= 1 && extraBreakpointValid && priorBreakpointValid && priorExtraBreakpointAt !== extraBreakpointAt,
      placedAt: [...marked].sort((a, b) => a - b),
      lastRole: result[lastIndex].role,
    });
  }

  return result;
}

/**
 * 检测 messages 中是否含 tool-use（多 step ReAct 信号）。
 *
 * 扫 assistant 消息的 content 是否含 type=tool-call 的 part。
 * 浅扫，命中即返回（多数对话 tool-use 在前几条 assistant 就出现）。
 */
function detectToolUse(messages: ModelMessage[]): boolean {
  for (const msg of messages) {
    if (msg.role !== "assistant") continue;
    if (typeof msg.content === "string") continue;
    if (!Array.isArray(msg.content)) continue;
    for (const part of msg.content) {
      if ((part as { type?: string }).type === "tool-call") return true;
    }
  }
  return false;
}
