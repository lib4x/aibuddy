/**
 * Online outcome-gate types (rolling).
 *
 * The gate answers ONE question the offline calibrator can't: does rolling
 * compression at the chosen ratio hurt the agent's answers vs. the all-raw
 * ceiling? Recency + cache + size are already proven offline.
 */

import type { ZapvolMessage } from "@zapvol/common";

export type Variant = "baseline" | "v6" | "segmented";
export const VARIANTS: readonly Variant[] = ["baseline", "v6", "segmented"] as const;

/**
 * One scripted multi-turn case. `userTurns` drives one agent turn each; later
 * turns should depend on earlier (now-compressed) context so a fidelity
 * regression surfaces as a failed ground-truth check.
 */
export interface OnlineCase {
  caseId: string;
  description: string;
  /** Optional seed history prepended before the first user turn. */
  buildSeedMessages?: () => ZapvolMessage[];
  /** Sequence of user messages — one agent turn (one fold) each. */
  userTurns: string[];
  /** Verify the run's final state. Pure — inspects collected text + tool calls. */
  checkGroundTruth: (input: GroundTruthInput) => GroundTruthResult;
}

export interface ToolCallTrace {
  toolName: string;
  input: unknown;
  output: unknown;
  assistantId: string;
  turnIndex: number;
}

export interface TurnOutcome {
  turnIndex: number;
  assistantId: string;
  text: string;
  toolCalls: number;
}

export interface GroundTruthInput {
  finalAssistantText: string;
  turns: readonly TurnOutcome[];
  allToolCalls: readonly ToolCallTrace[];
}

export interface GroundTruthResult {
  outcomeCorrect: boolean;
  criteria: Array<{ name: string; pass: boolean; detail?: string }>;
}

/** Per (case, variant) gate metrics. */
export interface GateMetrics {
  caseId: string;
  variant: Variant;
  outcomeCorrect: boolean;
  criteria: GroundTruthResult["criteria"];
  turns: number;
  totalToolCalls: number;
  /** view_turn recall calls — long-horizon signal: how often old/dropped context had to be re-fetched. */
  viewTurnCalls: number;
  contextLengthErrors: number;
  fatalError: string | null;
  durationMs: number;
}
