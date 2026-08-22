import type { LanguageModel, LanguageModelUsage, ModelMessage } from "ai";
import { generateText, Output, streamText } from "ai";
import type { ZodType } from "zod";

import { getLogger } from "@aibuddy/logger";
import { formatErrorLine } from "@aibuddy/errors";
import { DEFAULT_MAX_RETRIES, withProviderRetry, type ProviderRetryOptions } from "./retry";
import { createModel, type ProviderKey } from "./model";
import { aiTelemetry } from "./telemetry";

const log = getLogger("ai");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface AIBaseParams {
  /** System prompt */
  instructions: string;
  /** User prompt — string or message array */
  prompt: string | ModelMessage[];
  /** Pre-created model instance. Takes precedence over modelId/providerKey. */
  model?: LanguageModel;
  /** Model ID, e.g. "anthropic/claude-sonnet-4.6". Ignored if `model` is provided. */
  modelId?: string;
  /** BYOK provider key. Ignored if `model` is provided. */
  providerKey?: ProviderKey;
  /** Cancels the underlying model call — e.g. background tool compaction on task abort. */
  abortSignal?: AbortSignal;
  /** Groups the emitted OTel spans (operational tracing). Defaults per call kind. */
  functionId?: string;
}

export type AIGenerateTextParams = AIBaseParams;

export interface AIGenerateTextResult {
  text: string;
  usage: LanguageModelUsage;
}

export interface AIStructuredParams<T> extends AIBaseParams {
  /** Zod schemas for structured output */
  schema: ZodType<T>;
}

export interface AIStructuredResult<T> {
  output: T | null;
  usage: LanguageModelUsage;
}

// ---------------------------------------------------------------------------
// Internal
// ---------------------------------------------------------------------------

function resolveModel(params: AIBaseParams): LanguageModel {
  if (params.model) return params.model;
  if (!params.modelId) throw new Error("Either model or modelId must be provided");
  return createModel(params.modelId, params.providerKey);
}

/**
 * Bounded-retry options for a one-shot call — carries the caller's abort signal
 * (so a backoff sleep cancels with the request) and logs each retry with the
 * flattened error line (undici's real cause survives, see `formatErrorLine`).
 */
function retryOptions(params: AIBaseParams, functionId: string): ProviderRetryOptions {
  return {
    signal: params.abortSignal,
    onRetry: (attempt, delayMs, error) =>
      log.warn("ai.retry", { functionId, attempt, delayMs, error: formatErrorLine(error) }),
  };
}

// ---------------------------------------------------------------------------
// Functions
// ---------------------------------------------------------------------------

/**
 * Generate plain text using an AI model.
 *
 * All model creation goes through `createModel()` unless a pre-built
 * `model` instance is provided (e.g. from dependency injection).
 */
export async function aiGenerateText(params: AIGenerateTextParams): Promise<AIGenerateTextResult> {
  const functionId = params.functionId ?? "ai.generate-text";
  const model = resolveModel(params);
  const result = await withProviderRetry(
    () =>
      generateText({
        model,
        instructions: params.instructions,
        prompt: params.prompt,
        abortSignal: params.abortSignal,
        // Retry is owned by withProviderRetry (single, transport-aware policy) — disable the SDK's.
        maxRetries: 0,
        telemetry: aiTelemetry(functionId),
      }),
    retryOptions(params, functionId),
  );

  return {
    text: result.text,
    usage: result.usage,
  };
}

/**
 * Generate structured (JSON) output using an AI model + Zod schemas.
 *
 * Uses `Output.object({ schemas })` for reliable structured extraction.
 */
export async function aiGenerateStructured<T>(params: AIStructuredParams<T>): Promise<AIStructuredResult<T>> {
  const functionId = params.functionId ?? "ai.generate-structured";
  const model = resolveModel(params);
  const result = await withProviderRetry(
    () =>
      generateText({
        model,
        instructions: params.instructions,
        prompt: params.prompt,
        output: Output.object({ schema: params.schema }),
        abortSignal: params.abortSignal,
        // Retry is owned by withProviderRetry (single, transport-aware policy) — disable the SDK's.
        maxRetries: 0,
        telemetry: aiTelemetry(functionId),
      }),
    retryOptions(params, functionId),
  );

  return {
    output: result.output ?? null,
    usage: result.usage,
  };
}

/**
 * Stream plain text using an AI model.
 *
 * Returns the streamText result directly — caller can consume
 * `textStream` or convert to response via `toTextStreamResponse()`.
 */
export function aiStreamText(params: AIGenerateTextParams) {
  return streamText({
    model: resolveModel(params),
    instructions: params.instructions,
    prompt: params.prompt,
    abortSignal: params.abortSignal,
    // Streaming can't use withProviderRetry: once chunks are consumed the stream can't be
    // rewound. The SDK's maxRetries retries only the initial request (pre-first-chunk).
    maxRetries: DEFAULT_MAX_RETRIES,
    telemetry: aiTelemetry(params.functionId ?? "ai.stream-text"),
  });
}

/**
 * Stream structured (JSON) output using an AI model + Zod schemas.
 *
 * Returns the streamText result directly — caller can consume
 * `partialOutputStream`, `textStream`, or await `output` / `usage`.
 */
export function aiStreamStructured<T>(params: AIStructuredParams<T>) {
  return streamText({
    model: resolveModel(params),
    instructions: params.instructions,
    prompt: params.prompt,
    output: Output.object({ schema: params.schema }),
    abortSignal: params.abortSignal,
    // See aiStreamText: SDK-level pre-first-chunk retry only; a consumed stream can't be rewound.
    maxRetries: DEFAULT_MAX_RETRIES,
    telemetry: aiTelemetry(params.functionId ?? "ai.stream-structured"),
  });
}
