/**
 * Agent prompt versioning — track, score, and activate prompt versions.
 */

export type AgentPromptStatus = "draft" | "published";

export interface AgentPrompt {
  id: string;
  agentId: string;
  version: number;
  content: string;
  /** Chinese reference translation (not sent to model) */
  contentZh: string | null;
  score: number | null;
  status: AgentPromptStatus;
  note: string | null;
  /** Model override snapshotted at save time; null = platform default */
  modelId: string | null;
  /** Tool selection snapshotted at save time; null = all tools (tier default) */
  tools: string[] | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// Evaluation types moved to ai-text.ts — re-export for backward compatibility
export type { PromptDefectSeverity, PromptDefectType, PromptDefect, PromptEvaluationScores } from "./ai-text";
