/**
 * AI Provider metadata (shared by client + server)
 *
 * Users can only add API keys for providers in this list.
 * Server registers matching SDK factories via provider-registry.ts.
 */

export interface ProviderMeta {
  /** Provider identifier (matches model.provider / userApiKey.provider) */
  id: string;
  /** Display name */
  name: string;
  /** Default base URL — pre-filled in the BYOK form; user can override */
  defaultBaseUrl?: string;
  /** Compatibility mode */
  compatMode: "native" | "openai-compatible" | "gateway";
}

export const SUPPORTED_PROVIDERS: ProviderMeta[] = [
  {
    id: "ai-gateway",
    name: "AI Gateway",
    defaultBaseUrl: "https://ai-gateway.vercel.sh/v1",
    compatMode: "gateway",
  },
  {
    id: "anthropic",
    name: "Anthropic",
    defaultBaseUrl: "https://api.anthropic.com",
    compatMode: "native",
  },
  {
    id: "openai",
    name: "OpenAI",
    defaultBaseUrl: "https://api.openai.com/v1",
    compatMode: "native",
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    defaultBaseUrl: "https://api.deepseek.com",
    compatMode: "openai-compatible",
  },
  {
    id: "minimax",
    name: "MiniMax",
    defaultBaseUrl: "https://api.minimax.chat/v1",
    compatMode: "openai-compatible",
  },
  {
    id: "qwen",
    name: "Qwen",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    compatMode: "openai-compatible",
  },
  {
    id: "doubao",
    name: "Doubao",
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    compatMode: "openai-compatible",
  },
  {
    id: "zhipu",
    name: "Zhipu",
    defaultBaseUrl: "https://open.bigmodel.cn/api/paas/v4",
    compatMode: "openai-compatible",
  },
];

/** Provider id set (for Zod enum validation) */
export const SUPPORTED_PROVIDER_IDS = SUPPORTED_PROVIDERS.map((p) => p.id);

/** Quick lookup by id */
export const providerMetaMap = Object.fromEntries(SUPPORTED_PROVIDERS.map((p) => [p.id, p])) as Record<
  string,
  ProviderMeta
>;

/** Format provider slug to display name (e.g. "openai" → "OpenAI") */
export function formatProviderName(slug: string): string {
  const meta = providerMetaMap[slug];
  if (meta) return meta.name;
  return slug.charAt(0).toUpperCase() + slug.slice(1);
}
