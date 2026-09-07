import { createAnthropic } from "@ai-sdk/anthropic";
import { devToolsMiddleware } from "@ai-sdk/devtools";
import { createOpenAI } from "@ai-sdk/openai";
import type { LanguageModel, ModelMessage, SystemModelMessage } from "ai";
import { gateway, wrapLanguageModel } from "ai";

import type { Logger } from "@aibuddy/logger";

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

/** Per-call reminder injection — see {@link wrapReminderInjection}. */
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
 * Wrap a model so that, right before every provider call, the current reminder text is
 * appended as a trailing `user` message — the model-boundary home for ephemeral, tail-recency
 * "anti-forgetting" reminders.
 *
 * Why here and not `prepareStep`: in AI SDK 7 a `prepareStep` `messages` override carries forward
 * as the base for later steps, so pushing a reminder there accumulates it across steps. `transformParams`
 * runs per call and the SDK rebuilds `params` each time, so the injection is ephemeral by construction —
 * present at the tail on every call, never persisted, never accumulating.
 *
 * `onInjected` fires immediately after a non-empty inject to mirror the old prepareStep "push then
 * clear `once:`" in one atomic step. Caveat: a provider-level retry re-runs `transformParams`; the
 * retried attempt won't carry a one-shot reminder already retired by the first (failed) attempt. This
 * is acceptable for one-shot nudges — the standing reminders are unaffected.
 */
export function wrapReminderInjection(model: LanguageModel, reminders: ReminderInjection): LanguageModel {
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]["model"],
    middleware: {
      transformParams: async ({ params }) => {
        const text = reminders.read();
        if (!text) return params;
        reminders.onInjected();
        return { ...params, prompt: [...params.prompt, { role: "user", content: [{ type: "text", text }] }] };
      },
    },
  });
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

export interface PrefixCacheOptions {
  /**
   * 可选 logger —— 提供时在 Anthropic 路径发 `cache.breakpoints_placed` debug 事件
   * （主缓存命中率 dashboard 的数据源）。非 Anthropic 路径不 emit。
   */
  logger?: Logger;
  /** 合并进 `cache.breakpoints_placed` event 的额外字段（如 `taskId`、`step`）。 */
  logContext?: Record<string, unknown>;
  /** 当前 step 索引（纯遥测维度）。 */
  stepIndex?: number;
}

/**
 * 把 Anthropic ephemeral cacheControl 打在该消息**最后一个 content block** 上（block 级，非 message 级）。
 *
 * 为什么 block 级:每步会有一条瞬态 reminder 作为新的尾部 user message 追加,wire 层 anthropic adapter
 * 会把它合并进前一条同 role 消息。message 级 cacheControl 会被挪到合并后的最后一块（reminder）上 → 断点
 * 落到易变内容上、每步失效。block 级 providerOptions 随该 block 穿过合并,断点稳定停在 reminder 之前。
 *
 * `as ModelMessage`:content 是按 role 区分的判别联合,改写 content 后 TS 无法把新对象收敛回联合 ——
 * 仅补 providerOptions（每个 part / message 本就允许），运行期类型不变。
 *
 * **只对非 system 消息调用**(由 `markCache` 按 role 路由保证):system 的 content 只能是 string、
 * 不能改写成 part 数组,故 system 走 `withMessageCache`,永不到这里。
 */
function withTrailingBlockCache(msg: ModelMessage): ModelMessage {
  const { content } = msg;
  const cacheControl = { type: "ephemeral" as const };

  // string content → 单 text block 承载断点（user / assistant;system 不会到这里,见上）。
  if (typeof content === "string") {
    return {
      ...msg,
      content: [{ type: "text", text: content, providerOptions: { anthropic: { cacheControl } } }],
    } as ModelMessage;
  }

  if (Array.isArray(content) && content.length > 0) {
    const parts = content.slice();
    const last = parts[parts.length - 1];
    // 部分 part 类型(ToolApprovalRequest/Response)无 `providerOptions` 字段,故结构化取/写。
    const prevOpts = (last as { providerOptions?: Record<string, Record<string, unknown>> }).providerOptions;
    parts[parts.length - 1] = {
      ...last,
      providerOptions: { ...prevOpts, anthropic: { ...(prevOpts?.anthropic ?? {}), cacheControl } },
    } as typeof last;
    return { ...msg, content: parts } as ModelMessage;
  }

  return msg;
}

/**
 * 在某条消息上打 **message 级** Anthropic cacheControl。
 *
 * **仅用于 system 锚点**（②,以及退化情形下的 system tail）—— `SystemModelMessage.content` 只允许
 * string,不能像 block 级那样改写成 part 数组;且 adapter 会把 system 消息提升进顶层 system 字段、
 * 按 message-级 providerOptions 读 cacheControl,所以 message 级对 system 是正确且必要的。
 * 非 system 锚点一律走 block 级 `withTrailingBlockCache`(见 `markCache`)。
 */
function withMessageCache(msg: ModelMessage): ModelMessage {
  const prev = (msg.providerOptions as Record<string, unknown> | undefined)?.anthropic as
    | Record<string, unknown>
    | undefined;
  return {
    ...msg,
    providerOptions: { ...msg.providerOptions, anthropic: { ...(prev ?? {}), cacheControl: { type: "ephemeral" } } },
  };
}

/**
 * 内部 provider 命名空间 —— 不被任何 provider adapter 读取(anthropic adapter 只看 `.anthropic`),
 * 仅供本进程在 `prepareStep` 里识别缓存锚点。`standardizePrompt` 保留 `providerOptions`,故标记
 * 能穿过 `agent.stream({messages})` → SDK → `prepareStep({messages})` 的往返活到这里。
 */
const AIBUDDY_PROVIDER_NS = "aibuddy";

/**
 * 给 Task Context(② turn 压缩点)那条消息打锚点标记。compaction 的 `buildTurnInput` 渲染完
 * Task Context **user** 消息后调用;`computeInnerAnchors` 据此(而非 role)定位摘要块 —— Task
 * Context 不再是 system 消息,无法再靠"开头连续 system"识别。标记不影响 wire(provider 忽略
 * `aibuddy` 命名空间),仅作进程内的缓存锚点信号。
 */
export function markSummaryBoundary<T extends ModelMessage>(msg: T): T {
  const prev = msg.providerOptions as Record<string, unknown> | undefined;
  return { ...msg, providerOptions: { ...prev, [AIBUDDY_PROVIDER_NS]: { summaryBoundary: true } } };
}

function isSummaryBoundary(msg: ModelMessage): boolean {
  const ns = (msg.providerOptions as Record<string, Record<string, unknown>> | undefined)?.[AIBUDDY_PROVIDER_NS];
  return ns?.summaryBoundary === true;
}

/**
 * 给 ③ tool-reduce boundary(最新一个被削减的 tool 的消息)打锚点标记。compaction 在压缩产出后调用
 * (`markToolBoundary`);`computeInnerAnchors` 据此定位。boundary 之前的削减态在两次工具压缩之间字节稳定
 * (下一次工具压缩只向前延伸它),故是 ②(summary)与 ④(tail)之间的稳定中途锚。标记不影响 wire
 * (`aibuddy` 命名空间被 provider 忽略),仅作进程内缓存锚点信号。
 */
export function markToolBoundary<T extends ModelMessage>(msg: T): T {
  const prev = msg.providerOptions as Record<string, unknown> | undefined;
  return { ...msg, providerOptions: { ...prev, [AIBUDDY_PROVIDER_NS]: { toolBoundary: true } } };
}

function isToolBoundary(msg: ModelMessage): boolean {
  const ns = (msg.providerOptions as Record<string, Record<string, unknown>> | undefined)?.[AIBUDDY_PROVIDER_NS];
  return ns?.toolBoundary === true;
}

/**
 * 算出两个**可选**的内部锚点下标（升序、各 < tailIdx）—— 都由 compaction 标记、无需上游喂边界。两者都是
 * **压缩产物,稳定到下次同类压缩**(turn-agnostic —— 不依赖"轮"的概念):
 *
 *   ② fold boundary —— 带 `aibuddy.summaryBoundary` 标记的 Task Context 摘要块（user role）。summary 是 fold
 *      输出,两次 **fold** 之间字节稳定。
 *   ③ tool-reduce boundary —— 带 `aibuddy.toolBoundary` 标记的、最新一个被削减 tool 的消息。工具削减
 *      oldest-first 单调向前,故 boundary 之前在两次**工具压缩**之间稳定;一次工具压缩只延伸 boundary、
 *      不改其前字节,缓存因此能命中到上一个 boundary(而不必回落到 ②)。
 *
 * 二者按需出现(没摘要 / 没削过 tool 就不放),自然退化:冷启动只剩 ④(+①)。嵌套兜底 ②⊂③⊂④。
 */
function computeInnerAnchors(messages: ModelMessage[], tailIdx: number): number[] {
  const out: number[] = [];

  // ② Task Context 摘要块(compaction 打 aibuddy.summaryBoundary 标记;user role,块级缓存)
  const summaryIdx = messages.findIndex(isSummaryBoundary);
  if (summaryIdx >= 0 && summaryIdx < tailIdx) out.push(summaryIdx);

  // ③ tool-reduce boundary(compaction 打 aibuddy.toolBoundary 标记;须在 ② 之后、tail 之前)
  const boundaryIdx = messages.findIndex(isToolBoundary);
  if (boundaryIdx > summaryIdx && boundaryIdx < tailIdx) out.push(boundaryIdx);

  return out;
}

/**
 * 按 role 选 cache 打法:**system → message 级**(`withMessageCache`),**其余(user/assistant/tool)
 * → block 级**(`withTrailingBlockCache`)。
 *
 * compaction 路径下 messages 数组里**已无 system**(constitution 走顶层 `instructions`、① 由
 * `createCachedInstructions` 单独放;Task Context ② 现为 user)。故 system 分支是**防御性兜底**,当前
 * 所有锚(② user、③ tool/assistant、④ tail)都走 block 级:
 *   - 非 system 锚一律 block 级 —— block 级 providerOptions 随该 part 穿过 adapter 的"同 role 合并"
 *     (尾部 reminder 合并、或 tool 消息折进相邻 user 块),断点不丢。③ 若是 tool 消息,message 级会被
 *     合并挪走/丢弃,故必须 block 级;
 *   - system(若将来出现)content 必须是 string、不能改写成 part 数组,且 adapter 把它提升进顶层、按
 *     message 级读 cacheControl,故唯独 system 走 message 级。
 */
function markCache(msg: ModelMessage): ModelMessage {
  return msg.role === "system" ? withMessageCache(msg) : withTrailingBlockCache(msg);
}

/**
 * 放 Anthropic cache 断点 —— 最多 4 个（含 `createCachedInstructions` 独立放的 ① system）:
 *
 *   ① system          —— tools + system,`createCachedInstructions` 放,恒在(不在此函数)。
 *   ② fold boundary    —— Task Context 摘要块(可选;user → block 级,靠 `aibuddy.summaryBoundary` 标记定位)。
 *   ③ tool-reduce boundary —— 最新被削 tool 的消息(可选;非 system → block 级,靠 `aibuddy.toolBoundary` 标记)。
 *   ④ tail            —— 最后一块(恒放;非 system → block 级,挺过 adapter 的同 role 合并)。
 *
 * 打法由 `markCache` 按 role 统一裁决(system→message 级,其余→block 级),不在此特判。②③ 都是 compaction
 * 打的标记 —— **压缩产物,稳定到下次同类压缩**(turn-agnostic,不依赖"轮")。
 *
 * ②③ 是稳定的中途锚:tail(④)随 step 前移、靠 Anthropic 20-block loopback 链式命中,但一旦压缩重写
 * 前缀或单步跨度 >20 block,loopback 断链 —— 中途锚让读仍能命中一长段前缀(②⊂③⊂④ 嵌套,逐层兜底)。
 * 无稳定标记(冷启动/无摘要/未削过 tool)就不放,退化回 ①④。
 *
 * **关于 reminder**:每步瞬态 reminder 由 `wrapReminderInjection` 在 **provider 边界(transformParams)** 注入
 * —— 在本函数**之后**、且不在消息构建路径里。故此函数恒见**无 reminder** 的 messages,④ 天然落在真实尾块;
 * ④ 走 block 级正是为挺过 adapter 把追加的 reminder 合并进 ④ 那条同 role 消息(合并后 message 级会失效)。
 */
export function markPrefixCacheBoundary(messages: ModelMessage[], model: LanguageModel): ModelMessage[] {
  if (!isAnthropicModel(model) || messages.length === 0) {
    return messages;
  }

  const result = messages.slice();
  const tailIdx = result.length - 1;

  // 内部锚点 ②③。最多 2 个 → 加上 ④ 是 3,再加独立的 ① system 恰好 ≤ 4 上限。
  // 打法按 role 裁决(见 `markCache`):compaction 路径无 system,② user / ③ tool/assistant 均走 block 级。
  const inner = computeInnerAnchors(result, tailIdx);
  for (const i of inner) result[i] = markCache(result[i]);

  // ④ 尾块。非 system → block 级(挺过 adapter 合并 transformParams 追加的 reminder);system tail(退化)→ message 级。
  result[tailIdx] = markCache(result[tailIdx]);

  return result;
}
