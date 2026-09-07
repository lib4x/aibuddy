import type { StepUsageData } from "../../agent";

/**
 * One (model, usage) slice — the unit of cost-based billing. A round's steps
 * aggregate into these; the host resolves each model's pricing and sums the cost.
 * Structurally a host-side `BillableModelUsage`.
 */
export interface ModelUsageSlice {
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/** Aggregate a round's step usages per model (main-turn slice of cost-based billing). */
export function aggregateUsageByModel(stepUsages: StepUsageData[]): ModelUsageSlice[] {
  const byModel = new Map<string, ModelUsageSlice>();
  for (const s of stepUsages) {
    const modelId = s.model ?? "unknown";
    const e = byModel.get(modelId) ?? {
      modelId,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    };
    e.inputTokens += s.usage.inputTokens ?? 0;
    e.outputTokens += s.usage.outputTokens ?? 0;
    e.cacheReadTokens += s.usage.inputTokenDetails?.cacheReadTokens ?? 0;
    e.cacheWriteTokens += s.usage.inputTokenDetails?.cacheWriteTokens ?? 0;
    byModel.set(modelId, e);
  }
  return [...byModel.values()];
}
