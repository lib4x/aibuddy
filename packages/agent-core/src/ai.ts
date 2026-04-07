import type { LanguageModel, LanguageModelUsage, ModelMessage } from "ai";
import { generateText, Output, streamText } from "ai";
import type { ZodType } from "zod";

import { createModel, type ProviderKeyMap } from "./model";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface AIBaseParams {
  /** System prompt */
  system: string;
  /** User prompt — string or message array */
  prompt: string | ModelMessage[];
  /** Pre-created model instance. Takes precedence over modelId/providerKeys. */
  model?: LanguageModel;
  /** Model ID, e.g. "anthropic/claude-sonnet-4.6". Ignored if `model` is provided. */
  modelId?: string;
  /** BYOK provider keys (desktop / self-hosted). Ignored if `model` is provided. */
  providerKeys?: ProviderKeyMap;
}

export type AITextParams = AIBaseParams;

export interface AITextResult {
  text: string;
  usage: LanguageModelUsage;
}

export interface AIStructuredParams<T> extends AIBaseParams {
  /** Zod schema for structured output */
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
  return createModel(params.modelId, params.providerKeys);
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
export async function aiGenerateText(params: AITextParams): Promise<AITextResult> {
  const result = await generateText({
    model: resolveModel(params),
    system: params.system,
    prompt: params.prompt,
  });

  return {
    text: result.text,
    usage: result.usage,
  };
}

/**
 * Generate structured (JSON) output using an AI model + Zod schema.
 *
 * Uses `Output.object({ schema })` for reliable structured extraction.
 */
export async function aiGenerateStructured<T>(params: AIStructuredParams<T>): Promise<AIStructuredResult<T>> {
  const result = await generateText({
    model: resolveModel(params),
    system: params.system,
    prompt: params.prompt,
    output: Output.object({ schema: params.schema }),
  });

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
export function aiStreamText(params: AITextParams) {
  return streamText({
    model: resolveModel(params),
    system: params.system,
    prompt: params.prompt,
  });
}

/**
 * Stream structured (JSON) output using an AI model + Zod schema.
 *
 * Returns the streamText result directly — caller can consume
 * `partialOutputStream`, `textStream`, or await `output` / `usage`.
 */
export function aiStreamStructured<T>(params: AIStructuredParams<T>) {
  return streamText({
    model: resolveModel(params),
    system: params.system,
    prompt: params.prompt,
    output: Output.object({ schema: params.schema }),
  });
}
