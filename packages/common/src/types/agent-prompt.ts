/**
 * Agent prompt versioning — track, score, and activate prompt versions.
 */

export type AgentPromptStatus = "draft" | "published";

export interface AgentPrompt {
  id: string;
  agentId: string;
  version: number;
  content: string;
  score: number | null;
  status: AgentPromptStatus;
  note: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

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

/** Result from AI-assisted prompt operations */
export interface PromptAIResult {
  action: "generate" | "optimize" | "evaluate";
  content: string;
  scores?: PromptEvaluationScores;
  defects?: PromptDefect[];
  suggestions?: string[];
}
