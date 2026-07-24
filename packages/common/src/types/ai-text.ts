/**
 * AI text assistant — universal text operations (improve, expand, summarize, translate, etc.)
 */

export type AITextAction = "improve" | "expand" | "summarize" | "translate" | "generate" | "optimize";

export type AITextContextType = "prompt" | "description" | "task" | "chat" | "generic";

export interface AITextRequest {
  action: AITextAction;
  /** Existing text to operate on (required for all except generate) */
  content?: string;
  /** Optional user guidance / instructions */
  userGuidance?: string;
  /** Context about what's being edited */
  context?: {
    type: AITextContextType;
    entityName?: string;
    entityDescription?: string;
    /** When type === "prompt": output language the assistant should write in. */
    agentLocale?: "en" | "zh";
  };
  /** Target language for translate action (default: "zh") */
  targetLanguage?: string;
}

export interface AITextResult {
  action: AITextAction;
  content: string;
}

// ============================================================================
// Evaluation types (used by PromptEvaluator)
// ============================================================================

/** Severity level for prompt defects */
export type PromptDefectSeverity = "high" | "medium" | "low";

/**
 * Defect types detected during evaluation.
 *
 * - `conflict` — two rules give contradicting guidance
 * - `duplication` — same rule restated multiple times without intent
 * - `ambiguity` — a rule the model cannot self-check while generating
 * - `ai-slop` — emoji, "you are a helpful assistant", marketing adjectives, persuasive prose
 * - `missing-self-trigger` — negation/red-line without self-checkable trigger or positive dual
 * - `vague-quantifier` — "be concise / appropriate length" without a concrete number
 * - `flat-rule-list` — pile of bullets at the same emphasis level, no priority signal
 * - `frame-duplication` — restates something the frame / tool layer already owns (policy, workflow, delivery, tool usage)
 * - `mode-coupled-vocab` — names "the Lead" / a tool instead of the abstract "your principal" / "your channel"
 */
export type PromptDefectType =
  | "conflict"
  | "duplication"
  | "ambiguity"
  | "ai-slop"
  | "missing-self-trigger"
  | "vague-quantifier"
  | "flat-rule-list"
  | "frame-duplication"
  | "mode-coupled-vocab";

/** A specific defect found in the prompt */
export interface PromptDefect {
  type: PromptDefectType;
  severity: PromptDefectSeverity;
  description: string;
  /** Optional: where in the prompt the defect occurs */
  location?: string;
}

/** Dimension scores for prompt evaluation (each 0-100) */
export interface PromptEvaluationScores {
  /** Delta: Identity + Responsibilities — who the agent is and what is / isn't its job */
  roleDefinition: number;
  /** Each rule is unambiguous and directly executable, no guessing needed */
  instructionClarity: number;
  /** What to do vs what NOT to do is clearly distinguished */
  taskScope: number;
  /** Normal paths, edge cases, and abnormal inputs are all handled */
  scenarioCoverage: number;
  /** Format, length, and style have explicit constraints */
  outputFormat: number;
  /** Structure is sound, no redundancy or duplication */
  expressionQuality: number;
  /** Frame discipline: defers to the frame (doesn't restate policy / workflow / tool usage), never weakens guardrails */
  safety: number;
}

/** Request body for evaluation streaming endpoint */
export interface AITextEvaluateRequest {
  content: string;
  userGuidance?: string;
  /** Optional agent context — same shape as AITextRequest.context (when type === "prompt"). */
  context?: AITextRequest["context"];
}

/** Evaluation context passed to optimize action for evaluation-guided optimization */
export interface AITextEvaluationContext {
  scores: Record<string, number>;
  defects: { type: string; severity: string; description: string; location?: string }[];
  suggestions: string[];
}
