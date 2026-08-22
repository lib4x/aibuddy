// AI SDK wrapper — model resolution, text/structured generation + streaming,
// telemetry, and provider retry. The one place @ai-sdk/* is imported.

// Generation / streaming
export { aiGenerateText, aiGenerateStructured, aiStreamText, aiStreamStructured } from "./ai";
export type { AIGenerateTextParams, AIGenerateTextResult, AIStructuredParams, AIStructuredResult } from "./ai";

// Model resolution + prompt caching
export {
  createModel,
  parseModelId,
  usesAnthropicProtocol,
  usesGenuineAnthropicProtocol,
  usesOpenAIResponsesProtocol,
  createCompactionModelFactory,
  createCachedInstructions,
  markTaskContextAnchor,
  markPrefixCacheBoundary,
} from "./model";
export type { ProviderKey, CompactionModelFactory, PrefixCacheOptions } from "./model";

// Telemetry
export { aiTelemetry } from "./telemetry";

// Provider retry
export { isRetryableError, withProviderRetry, DEFAULT_MAX_RETRIES, DEFAULT_RETRY_BASE_DELAY_MS } from "./retry";
export type { ProviderRetryOptions } from "./retry";
