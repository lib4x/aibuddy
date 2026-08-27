/** Neutral tool ↔ compaction hook contract. */

import type { z } from "zod";

/** `drop` is explicit and unrecoverable; `skip` leaves the part untouched for the fold fallback. */
export interface ToolCompactedResult {
  kind: "trim" | "llm" | "drop" | "skip";
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
}

/** Structured compaction primitive; `null` asks the tool to use a deterministic fallback. */
export type ToolCompactLlm = <T>(params: {
  schema: z.ZodType<T>;
  instructions: string;
  prompt: string;
}) => Promise<T | null>;

export interface ToolCompactParams<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
  toolName: string;
  input: TInput;
  output: TOutput;
  llm: ToolCompactLlm;
}

export interface ToolNormalizeParams<TInput = Record<string, unknown>, TOutput = Record<string, unknown>> {
  toolName: string;
  input: TInput;
  output: TOutput;
}

export type ToolCompactFn = (p: ToolCompactParams) => Promise<ToolCompactedResult> | ToolCompactedResult;

export type ToolNormalizeFn = (p: ToolNormalizeParams) => string | null;

export interface ToolHookProvider {
  getCompactors(): Record<string, ToolCompactFn>;
  getNormalizers(): Record<string, ToolNormalizeFn>;
}
