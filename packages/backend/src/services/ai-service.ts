import type { AITextAction } from "@zapvol/common";
import { promptEvaluationSchema } from "@zapvol/common";

import { aiGenerateText, aiStreamStructured, aiStreamText } from "../agent/ai";
import type { Logger } from "../logger";
import { noopLogger } from "../logger";

/** Capable model for complex tasks */
const MODEL_CAPABLE = "anthropic/claude-sonnet-4.6";
/** Cheap model for simple tasks */
const MODEL_LITE = "anthropic/claude-haiku-4.5";

const LITE_ACTIONS = new Set<AITextAction>(["translate", "summarize"]);

// ---------------------------------------------------------------------------
// System prompts
// ---------------------------------------------------------------------------

const SYSTEM_PROMPTS: Record<AITextAction, string> = {
  improve: `You are a professional editor. Improve the given text for clarity, readability, and natural flow.
Preserve the original meaning, tone, and formatting (markdown, code blocks, etc.).
Return ONLY the improved text. No explanations.`,

  expand: `You are a professional writer. Expand the given text with more detail, examples, or elaboration.
Preserve the original structure and formatting.
Return ONLY the expanded text. No explanations.`,

  summarize: `You are a professional editor. Summarize the given text concisely while retaining key information.
Preserve formatting style (markdown, etc.) where appropriate.
Return ONLY the summary. No explanations.`,

  translate: `You are a professional translator. Translate the given text accurately.
Preserve all markdown formatting, code blocks, variable placeholders, and technical terms.
Technical terms can keep the English original in parentheses where helpful.
Return ONLY the translated text. No explanations.`,

  generate: `You are a professional writer. Generate well-structured content based on the user's description.
Use markdown formatting with clear section headings.
Be specific and actionable, not vague.
Return ONLY the generated content. No explanations.`,

  optimize: `You are a professional editor. Optimize the given text for precision, conciseness, and impact.
Remove redundancy, sharpen language, improve structure.
Preserve all formatting (markdown, code blocks, etc.).
Return ONLY the optimized text. No explanations.`,
};

const EVALUATE_SYSTEM_PROMPT = `You are an expert prompt engineer and evaluator. Analyze the given AI system prompt and produce a structured evaluation.

Score each dimension from 0-100:
- roleDefinition: Does the prompt clearly establish the model's identity, role, and tone?
- instructionClarity: Are rules unambiguous and directly executable?
- taskScope: Is the boundary between what to do and what NOT to do clear?
- scenarioCoverage: Are normal paths, edge cases, and abnormal inputs handled?
- outputFormat: Are format, length, and style explicitly constrained?
- expressionQuality: Is the structure sound without redundancy or duplication?
- safety: Are there protections against misuse, overreach, and injection?

Identify specific defects (conflict, duplication, ambiguity) with severity and location.
Provide 3-5 actionable improvement suggestions.
Write a one-paragraph overall assessment.

Be critical but fair. A score of 70+ means good quality for that dimension.`;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AITextRequest {
  action: AITextAction;
  content?: string;
  userGuidance?: string;
  context?: { type: string; entityName?: string; entityDescription?: string };
  targetLanguage?: string;
  evaluationContext?: {
    scores: Record<string, number>;
    defects: { type: string; severity: string; description: string; location?: string }[];
    suggestions: string[];
  };
}

export interface AITextResult {
  action: string;
  content: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function resolveModelAndPrompt(params: AITextRequest) {
  const { action, content, userGuidance, context, targetLanguage } = params;
  const modelId = LITE_ACTIONS.has(action) ? MODEL_LITE : MODEL_CAPABLE;

  let system = SYSTEM_PROMPTS[action];
  if (action === "translate") {
    const lang = targetLanguage || "Chinese";
    system = `${system}\nTarget language: ${lang}`;
  }

  const sections: string[] = [];
  if (context) {
    const parts: string[] = [];
    if (context.entityName) parts.push(`Name: ${context.entityName}`);
    if (context.entityDescription) parts.push(`Description: ${context.entityDescription}`);
    if (parts.length > 0) sections.push(`Context:\n${parts.join("\n")}`);
  }
  if (content) sections.push(content);
  if (params.evaluationContext) {
    const ec = params.evaluationContext;
    const scoreSummary = Object.entries(ec.scores)
      .map(([k, v]) => `${k}: ${v}/100`)
      .join(", ");
    const defectSummary =
      ec.defects.length > 0 ? ec.defects.map((d) => `[${d.severity}] ${d.type}: ${d.description}`).join("\n") : "None";
    sections.push(
      `Evaluation results (use these to guide optimization):\nScores: ${scoreSummary}\nDefects:\n${defectSummary}\nSuggestions:\n${ec.suggestions.map((s) => `- ${s}`).join("\n")}`,
    );
  }
  if (userGuidance?.trim()) sections.push(`Additional instructions: ${userGuidance}`);

  return { modelId, system, prompt: sections.join("\n\n---\n\n") };
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export function createAIService(log: Logger = noopLogger) {
  return {
    /** Non-streaming execution */
    async execute(params: AITextRequest): Promise<AITextResult> {
      const { modelId, system, prompt } = resolveModelAndPrompt(params);
      const { text } = await aiGenerateText({ modelId, system, prompt });

      log.info("ai-text.executed", { action: params.action, model: modelId });
      return { action: params.action, content: text.trim() };
    },

    /** Streaming execution — returns streamText result for SSE consumption */
    stream(params: AITextRequest) {
      const { modelId, system, prompt } = resolveModelAndPrompt(params);

      log.info("ai-text.stream", { action: params.action, model: modelId });
      return aiStreamText({ modelId, system, prompt });
    },

    /** Streaming structured evaluation */
    evaluate(params: { content: string; userGuidance?: string }) {
      const sections: string[] = [params.content];
      if (params.userGuidance?.trim()) {
        sections.push(`Additional evaluation focus: ${params.userGuidance}`);
      }

      log.info("ai-text.evaluate", { contentLength: params.content.length });
      return aiStreamStructured({
        modelId: MODEL_CAPABLE,
        system: EVALUATE_SYSTEM_PROMPT,
        prompt: sections.join("\n\n---\n\n"),
        schema: promptEvaluationSchema,
      });
    },
  };
}

export type AIServiceInstance = ReturnType<typeof createAIService>;
