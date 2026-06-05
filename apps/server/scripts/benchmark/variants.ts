/**
 * V4 Compaction Quality Benchmark — variant configs.
 *
 * Three configs, one per `Variant`. Each describes how to set up the compaction
 * stack for a run. The driver feeds these into the compaction deps it builds
 * before calling `runAgentLoop`.
 *
 * NOTE: V4-specific flag plumbing into runAgentLoop is added in M3 (prefix
 * builder swap). Until then, the `v4` variant has the repos wired (M1.E) but
 * the prefix is still V2 — running v4 today produces identical metrics to v2.
 * This is expected; the harness is forward-compatible.
 */

import type { Variant } from "./types";

export interface VariantConfig {
  variant: Variant;
  /** Human label for reports. */
  label: string;
  /** Switch passed into the agent loop — see `runAgentLoop` integration in M3. */
  prefixMode: "raw" | "v2-turn-replacement" | "v4-decision-log";
  /** Whether step-level compaction (precompact / promote / drop) runs at all. */
  stepCompactionEnabled: boolean;
  /** Whether the `view_turn` agent tool is registered (V4-only escape hatch). */
  viewTurnToolEnabled: boolean;
}

export const VARIANT_CONFIGS: Readonly<Record<Variant, VariantConfig>> = {
  baseline: {
    variant: "baseline",
    label: "A — Baseline (no compaction)",
    prefixMode: "raw",
    stepCompactionEnabled: false,
    viewTurnToolEnabled: false,
  },
  v2: {
    variant: "v2",
    label: "B — V2 per-turn TurnReplacement",
    prefixMode: "v2-turn-replacement",
    stepCompactionEnabled: true,
    viewTurnToolEnabled: false,
  },
  v4: {
    variant: "v4",
    label: "C — V4 decision-log",
    prefixMode: "v4-decision-log",
    stepCompactionEnabled: true,
    viewTurnToolEnabled: true,
  },
};

export function getVariantConfig(variant: Variant): VariantConfig {
  return VARIANT_CONFIGS[variant];
}
