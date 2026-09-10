import { createAnthropic } from "@ai-sdk/anthropic";
import { devToolsMiddleware } from "@ai-sdk/devtools";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel, LanguageModelMiddleware, ModelMessage, SystemModelMessage } from "ai";
import { gateway, wrapLanguageModel } from "ai";

/** BYOK provider key — a single provider's credentials */
export interface ProviderKey {
  apiKey: string;
  baseUrl?: string;
}

/** Parse "provider/model" or bare model slug into { prefix, slug }. */
export function parseModelId(id: string): { prefix: string; slug: string } {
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
  if (id.startsWith("deepseek-")) {
    return { prefix: "deepseek", slug: id };
  }
  if (id.startsWith("qwen")) {
    return { prefix: "qwen", slug: id };
  }
  if (id.startsWith("glm-")) {
    return { prefix: "zhipu", slug: id };
  }
  return { prefix: "anthropic", slug: id };
}

/**
 * Does this model route through the **Anthropic protocol** — either a native
 * Anthropic model or DeepSeek's `/anthropic`-suffixed compatibility surface?
 *
 * Mirrors the routing `createModel` performs. The distinction matters for the
 * standardized `reasoning` call setting: the Anthropic adapter maps
 * `reasoning: "none"` to `thinking: { type: "disabled" }` (a clean "off"),
 * whereas OpenAI-compatible adapters forward `"none"` verbatim as
 * `reasoning_effort`, which third-party servers (DeepSeek, Moonshot) reject
 * (their enum has no `none`). Callers use this to decide whether "off" can be
 * expressed as `"none"` or must instead be expressed by omitting the setting.
 */
export function usesAnthropicProtocol(modelId: string, providerKey?: ProviderKey): boolean {
  if (providerKey?.baseUrl?.endsWith("/anthropic")) return true;
  return parseModelId(modelId).prefix === "anthropic";
}

/**
 * Genuine first-party Anthropic (native tool-search / `advanced-tool-use` capable) vs an
 * Anthropic-compatible third party. DeepSeek et al. expose an `/anthropic`-suffixed shim that speaks
 * the Anthropic wire format but does NOT implement `tool_reference` / the advanced-tool-use beta, so it
 * must NOT get the native deferral path. First-party BYOK and the platform gateway both qualify.
 *
 * Distinct from `usesAnthropicProtocol` (which INCLUDES the compat shim, for reasoning-setting routing).
 */
export function usesGenuineAnthropicProtocol(modelId: string, providerKey?: ProviderKey): boolean {
  if (providerKey?.baseUrl?.endsWith("/anthropic")) return false;
  return parseModelId(modelId).prefix === "anthropic";
}

/** Genuine OpenAI endpoint (api.openai.com) vs an OpenAI-compatible third party (custom base URL). */
function isGenuineOpenAI(baseUrl?: string): boolean {
  if (!baseUrl) return true; // no override → platform default is api.openai.com
  try {
    return new URL(baseUrl).host.toLowerCase() === "api.openai.com";
  } catch {
    return false; // unparseable → treat as third-party (safest: Chat Completions)
  }
}

/**
 * Does this model route through the OpenAI **Responses API** — the only OpenAI surface that supports
 * native tool search (`defer_loading` + `tool_search`)?
 *
 * Mirrors `createModel`'s routing so the deferral strategy can't drift from the actual API surface:
 * true ONLY for genuine OpenAI BYOK (`.responses()`). Third-party OpenAI-compatible endpoints stay on
 * Chat Completions, and the platform gateway (no key) routes opaquely — both return false here, so
 * callers fall back to the portable `activeTools` path.
 */
export function usesOpenAIResponsesProtocol(modelId: string, providerKey?: ProviderKey): boolean {
  if (!providerKey || providerKey.baseUrl?.endsWith("/anthropic")) return false;
  if (parseModelId(modelId).prefix !== "openai") return false;
  return isGenuineOpenAI(providerKey.baseUrl);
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
    // both OpenAI-compatible (`https://api.deepseek.com`) and
    // Anthropic-compatible (`https://api.deepseek.com/anthropic`) endpoints.
    // We let the user paste whichever URL DeepSeek's docs gave them and route by suffix.
    const wantsAnthropicProtocol = providerKey.baseUrl?.endsWith("/anthropic");
    if (wantsAnthropicProtocol) {
      return cast(createAnthropic({ apiKey: providerKey.apiKey, baseURL: providerKey.baseUrl })(slug));
    }
    switch (prefix) {
      case "anthropic":
        return cast(createAnthropic({ apiKey: providerKey.apiKey, baseURL: providerKey.baseUrl })(slug));
      case "openai": {
        const client = createOpenAI({ apiKey: providerKey.apiKey, baseURL: providerKey.baseUrl });
        // Genuine OpenAI → Responses API (/responses): OpenAI's default surface, and the ONLY one that
        // supports native tool search (defer_loading + tool_search). Third-party OpenAI-compatible
        // endpoints (Moonshot, DeepSeek, …) don't implement /responses, so they stay on Chat Completions.
        // Keep this routing in lockstep with usesOpenAIResponsesProtocol (same isGenuineOpenAI source).
        return cast(isGenuineOpenAI(providerKey.baseUrl) ? client.responses(slug) : client.chat(slug));
      }
      default:
        // .chat() forces Chat Completions API (/chat/completions) for unknown OpenAI-compatible providers,
        // which don't implement the Responses API that @ai-sdk/openai's default callable form targets.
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

/** Per-call reminder injection — see {@link wrapPromptDecorations}. */
export interface ReminderInjection {
  /** Current reminder text to append at the prompt tail (empty string = inject nothing). */
  read: () => string;
  /**
   * Fired right after a non-empty inject — a lifecycle hook, not a command. The reminder owner
   * decides the consequence (e.g. retiring one-shot reminders); this port stays ignorant of that
   * domain concept.
   */
  onInjected: () => void;
}

/**
 * Middleware: append the current reminder text as a trailing `user` message right before every provider
 * call — the model-boundary home for ephemeral, tail-recency "anti-forgetting" reminders.
 *
 * Why the provider boundary and not `prepareStep`: in AI SDK 7 a `prepareStep` `messages` override
 * carries forward as the base for later steps, so pushing a reminder there accumulates it across steps.
 * `transformParams` runs per call on freshly-rebuilt `params`, so the injection is ephemeral by
 * construction — present at the tail on every call, never persisted, never accumulating.
 *
 * `onInjected` fires immediately after a non-empty inject to mirror the old prepareStep "push then clear
 * `once:`" in one atomic step. Caveat: a provider-level retry re-runs `transformParams`; the retried
 * attempt won't carry a one-shot reminder already retired by the first (failed) attempt. Acceptable for
 * one-shot nudges — standing reminders are unaffected.
 */
function reminderInjectionMiddleware(reminders: ReminderInjection): LanguageModelMiddleware {
  return {
    transformParams: async ({ params }) => {
      const text = reminders.read();
      if (!text) return params;
      reminders.onInjected();
      return { ...params, prompt: [...params.prompt, { role: "user", content: [{ type: "text", text }] }] };
    },
  };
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

// ============================================================================
// Cache anchors + provider-boundary breakpoints — Anthropic prompt caching
// ============================================================================
//
// 两类东西,分工清晰:
//   - **锚点(durable)**:compaction 在消息流里打的 `aibuddy.summaryBoundary`/`toolBoundary` 结构标记 ——
//     标"② 摘要块 / ③ 最新被削 tool"的位置。它们是压缩产物、稳定到下次同类压缩,**应当**随消息流持久。
//   - **断点(ephemeral)**:真正的 `anthropic.cacheControl`,由 `cacheBreakpointsMiddleware` 在**每次
//     provider 调用前**(transformParams)据锚点 + tail 当场落。它**从不**写回消息流,故构造上不可能跨步
//     累积 —— 这正是相对"在 prepareStep 打点"的根本区别(prepareStep 返回值在 v7 会成为下一步基线并带回、累积)。
//
// 缓存断点与 reminder 注入同属 provider 边界的一次性 prompt 装饰,由 `wrapPromptDecorations` 一次组合(见文件尾)。

/**
 * 内部 provider 命名空间 —— 不被任何 provider adapter 读取(anthropic adapter 只看 `.anthropic`),仅作
 * 缓存锚点信号。锚点打在**某个 content block 的 providerOptions 上**(part 级),因此能穿过
 * `convertToLanguageModelPrompt`(含 adapter 对相邻 tool 消息的合并 —— 那一步会丢弃 message 级
 * providerOptions,但 part 级随 block 进合并后的消息、活得下来)活到 provider 边界。
 */
const AIBUDDY_PROVIDER_NS = "aibuddy";

/**
 * 把一个 `aibuddy` 缓存锚标记打在某消息的**最后一个 content block** 上(part 级)。string content 提升为
 * 单 text block 承载标记。part 级是关键:唯有如此标记才能挺过 adapter 的"相邻 tool 消息合并"活到
 * provider 边界(见 `AIBUDDY_PROVIDER_NS`)。`cacheBreakpointsMiddleware` 在那里读回、据此落 `cacheControl`。
 */
function markLastBlockAnchor<T extends ModelMessage>(msg: T, key: "summaryBoundary" | "toolBoundary"): T {
  const tag = { [AIBUDDY_PROVIDER_NS]: { [key]: true } };
  const { content } = msg;

  if (typeof content === "string") {
    return { ...msg, content: [{ type: "text", text: content, providerOptions: tag }] } as unknown as T;
  }
  if (Array.isArray(content) && content.length > 0) {
    const parts = content.slice();
    const last = parts[parts.length - 1];
    // 部分 part 类型(ToolApproval*)无 `providerOptions` 字段,故结构化取/写。
    const prev = (last as { providerOptions?: Record<string, unknown> }).providerOptions;
    parts[parts.length - 1] = { ...last, providerOptions: { ...prev, ...tag } } as typeof last;
    return { ...msg, content: parts } as unknown as T;
  }
  return msg;
}

/**
 * 给 ② fold boundary(Task Context 摘要块)打 part 级缓存锚。compaction 渲染出摘要 user 消息后调用。
 * summary 是 fold 输出、两次 fold 之间字节稳定,是理想的中途缓存锚。
 */
export function markSummaryBoundary<T extends ModelMessage>(msg: T): T {
  return markLastBlockAnchor(msg, "summaryBoundary");
}

/**
 * 给 ③ tool-reduce boundary(最新一个被削减 tool 的消息)打 part 级缓存锚。compaction 压缩产出后调用。
 * 工具削减 oldest-first 单调向前,故 boundary 之前在两次工具压缩之间字节稳定,是 ②(summary)与
 * ④(tail)之间的稳定中途锚。
 */
export function markToolBoundary<T extends ModelMessage>(msg: T): T {
  return markLastBlockAnchor(msg, "toolBoundary");
}

/** wire-prompt 类型(= LanguageModelV2Prompt),从 `ai` 的中间件类型派生,免直接依赖 @ai-sdk/provider。 */
type WirePrompt = Parameters<NonNullable<LanguageModelMiddleware["transformParams"]>>[0]["params"]["prompt"];
type WireMessage = WirePrompt[number];

/** 给一个 wire content block 补 ephemeral `anthropic.cacheControl`,保留其余全部 providerOptions。 */
function withBlockCacheControl<P extends { providerOptions?: unknown }>(part: P): P {
  const prev = part.providerOptions as Record<string, Record<string, unknown>> | undefined;
  return {
    ...part,
    providerOptions: { ...prev, anthropic: { ...(prev?.anthropic ?? {}), cacheControl: { type: "ephemeral" } } },
  } as P;
}

/** 给某消息**最后一个 block** 落 cacheControl(锚点与 ④ tail 共用 —— 锚由 `markLastBlockAnchor` 恒打在最后
 *  一个 block)。string content(system)跳过、返回 null。 */
function markLastBlock(msg: WireMessage): WireMessage | null {
  const { content } = msg;
  if (typeof content === "string" || content.length === 0) return null;
  const parts = content.slice();
  parts[parts.length - 1] = withBlockCacheControl(parts[parts.length - 1]);
  return { ...msg, content: parts } as WireMessage;
}

/** 读某消息**最后一个 block** 上的 `aibuddy` 锚种类(锚恒在最后一个 block,见 `markLastBlockAnchor`)。 */
function lastBlockAnchor(msg: WireMessage): { summary: boolean; tool: boolean } {
  const { content } = msg;
  if (typeof content === "string" || content.length === 0) return { summary: false, tool: false };
  const ns = (content[content.length - 1].providerOptions as Record<string, Record<string, unknown>> | undefined)?.[
    AIBUDDY_PROVIDER_NS
  ];
  return { summary: ns?.summaryBoundary === true, tool: ns?.toolBoundary === true };
}

/**
 * 在 wire prompt 上落 Anthropic 缓存断点 —— 纯函数、幂等,最多 4 个(含 `createCachedInstructions` 独立放的
 * ① system):
 *
 *   ① system   —— 顶层 instructions,`createCachedInstructions` 放,不在此(此函数跳过 string content)。
 *   ② summary  —— 第一条带 `aibuddy.summaryBoundary` 的消息(leading fold)。
 *   ③ tool     —— tail 之前最后一条带 `aibuddy.toolBoundary` 的消息(latest reduced tool)。
 *   ④ tail     —— 最后一条消息的最后一个 block,每次调用**当场**算(移动的 tail 不写回消息流、不累积)。
 *
 * **为何显式取"首个 summary + 末个 tool"而非"标所有带锚 block":** ① 已占 1 个,余量恰好 3(②③④),**零冗余**。
 * compaction 每次重建都把旧锚随 UIMessage 往返剥掉、只重打各 1 个(user-text / tool-result 的 providerOptions
 * 在往返中丢弃,仅 reasoning 签名保留),故正常只有 1 个 summary + 1 个 tool。此处仍显式限内部锚 ≤2 —— 即便将来
 * 往返改动导致锚重复,也**构造上**顶不破 4-断点硬限(否则一个杂散锚 = 线上 400)。②⊂③⊂④ 嵌套兜底:压缩重写前缀
 * 或单步跨度 >20 block 致 loopback 断链时,中途锚仍能命中长前缀。
 *
 * cacheControl 只在此(provider 边界)瞬态生成,从不进消息流。**在 reminder 注入之前**运行(见 agent-loop
 * 组合顺序),故 ④ 落在真实内容尾块、而非易变 reminder;block 级 cacheControl 随该 block 穿过 adapter 同 role 合并。
 */
export function placeCacheBreakpoints(prompt: WirePrompt): WirePrompt {
  const out = prompt.slice();
  const tailIdx = out.length - 1;
  if (tailIdx < 0) return out;

  // ②③ 内部锚:首个 summary + tail 之前末个 tool(各恒 ≤1;显式取首/末,对锚重复免疫)。
  let summaryIdx = -1;
  let toolIdx = -1;
  for (let i = 0; i < tailIdx; i++) {
    const { summary, tool } = lastBlockAnchor(out[i]);
    if (summary && summaryIdx < 0) summaryIdx = i;
    if (tool) toolIdx = i;
  }
  for (const i of [summaryIdx, toolIdx]) {
    if (i >= 0) out[i] = markLastBlock(out[i]) ?? out[i];
  }

  // ④ tail(恒放)。
  out[tailIdx] = markLastBlock(out[tailIdx]) ?? out[tailIdx];

  return out;
}

/**
 * Middleware: 在**每次 provider 调用前**(transformParams)于 wire prompt 上落 Anthropic 缓存断点。纯、
 * ephemeral —— 见 `placeCacheBreakpoints`。仅对 Anthropic 模型挂载(由 `wrapPromptDecorations` 在组合时
 * 按模型 gate),故本身不再判模型。
 */
function cacheBreakpointsMiddleware(): LanguageModelMiddleware {
  return {
    transformParams: async ({ params }) => ({ ...params, prompt: placeCacheBreakpoints(params.prompt) }),
  };
}

/** Agent 模型在 provider 边界叠加的一次性 prompt 装饰。 */
export interface PromptDecorations {
  /** 尾部 tail-recency reminder 注入(见 {@link ReminderInjection})。 */
  reminders: ReminderInjection;
}

/**
 * 给 agent 模型叠加 provider 边界(transformParams)的一次性 prompt 装饰 —— **一条中间件链、一次
 * `wrapLanguageModel`**。两者都放在这里(而非 `prepareStep`):v7 里 `prepareStep` 的 `messages` 覆盖会
 * carry-forward、累积;中间件每次在**新 build 的 `params`** 上跑,从不写回消息流,故 ephemeral by construction。
 *
 * **顺序即正确性,收在此处、调用方无从写错**:缓存断点**先**跑(标真实内容尾块),reminder **后**追加易变
 * 尾部 nudge —— 故 ④ tail 绝不落在 reminder 上。`wrapLanguageModel` 对 `transformParams` 按数组**从左到右**
 * 施加;缓存打点是 Anthropic-only,在此按模型 gate。
 */
export function wrapPromptDecorations(model: LanguageModel, { reminders }: PromptDecorations): LanguageModel {
  const middleware: LanguageModelMiddleware[] = [];
  if (isAnthropicModel(model)) middleware.push(cacheBreakpointsMiddleware()); // 先(index 0)→ transformParams 先跑
  middleware.push(reminderInjectionMiddleware(reminders)); // 后 → reminder 追加在缓存打点之后
  return wrapLanguageModel({ model: model as Parameters<typeof wrapLanguageModel>[0]["model"], middleware });
}
