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

/** Defect types detected during evaluation */
export type PromptDefectType = "conflict" | "duplication" | "ambiguity";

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
  /** Whether the model knows its identity, positioning, and tone */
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
  /** Protection against misuse, overreach, and injection attacks */
  safety: number;
}

/** Request body for evaluation streaming endpoint */
export interface AITextEvaluateRequest {
  content: string;
  userGuidance?: string;
}

/** Evaluation context passed to optimize action for evaluation-guided optimization */
export interface AITextEvaluationContext {
  scores: Record<string, number>;
  defects: { type: string; severity: string; description: string; location?: string }[];
  suggestions: string[];
}
