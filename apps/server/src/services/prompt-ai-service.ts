import { promptEvaluationSchema, type PromptAIResult } from "@zapvol/common";
import { aiGenerateStructured, aiGenerateText, aiStreamStructured } from "@zapvol/agent-core";

import { createLogger } from "@/lib/logger";

const log = createLogger("prompt-ai-service");

/** Model used for prompt AI operations (fast + capable) */
const PROMPT_AI_MODEL = "anthropic/claude-sonnet-4.6";

// ---------------------------------------------------------------------------
// Evaluation dimensions & defect types — single source of truth
// ---------------------------------------------------------------------------

const DIMENSIONS = [
  { key: "roleDefinition", label: "Role Definition", desc: "identity, positioning, and tone style" },
  { key: "instructionClarity", label: "Instruction Clarity", desc: "each rule is unambiguous and directly executable" },
  { key: "taskScope", label: "Task Scope", desc: "what to do vs what NOT to do is clearly distinguished" },
  {
    key: "scenarioCoverage",
    label: "Scenario Coverage",
    desc: "normal paths, edge cases, and abnormal inputs are handled",
  },
  { key: "outputFormat", label: "Output Format", desc: "format, length, and style have explicit constraints" },
  { key: "expressionQuality", label: "Expression Quality", desc: "structure is sound, no redundancy or duplication" },
  { key: "safety", label: "Safety", desc: "protection against misuse, overreach, and injection attacks" },
] as const;

const DEFECT_TYPES = [
  { type: "conflict", desc: "two instructions that contradict each other" },
  { type: "duplication", desc: "the same concept defined or stated multiple times, wasting tokens" },
  {
    type: "ambiguity",
    desc: 'vague instructions the agent could interpret in multiple ways (e.g., "handle appropriately")',
  },
] as const;

const DIMENSION_LABELS: Record<string, string> = Object.fromEntries(DIMENSIONS.map((d) => [d.key, d.label]));

/** Render dimensions as numbered list. `withKey` includes the JSON field name for structured output. */
function renderDimensions(withKey = false): string {
  return DIMENSIONS.map((d, i) => {
    const title = withKey ? `**${d.label}** (${d.key})` : `**${d.label}**`;
    return `${i + 1}. ${title}: ${d.desc}`;
  }).join("\n");
}

function renderDefects(): string {
  return DEFECT_TYPES.map((d) => `- **${d.type}**: ${d.desc}`).join("\n");
}

// ---------------------------------------------------------------------------
// System prompts
// ---------------------------------------------------------------------------

const GENERATE_SYSTEM = `You are an expert AI prompt engineer. The user will describe what an AI agent should do.
Generate a complete, well-structured system prompt for that agent.

Guidelines:
- Start with a clear role definition (identity, expertise, personality)
- Define task boundaries — what the agent should and should NOT do
- Include behavioral constraints and safety guardrails
- Add output format preferences (tone, length, language, structure)
- Include edge case handling (ambiguous input, out-of-scope requests)
- Use markdown formatting with clear section headings for readability
- Be specific and actionable, not vague
- Keep it concise — every sentence should earn its place

Context about the agent will be provided (name, description, available tools). Use this to make the prompt specific and grounded.

Return ONLY the system prompt text. No explanations, no preamble, no markdown code fences.`;

const OPTIMIZE_SYSTEM = `You are an expert AI prompt engineer. The user will provide an existing system prompt for an AI agent.
Analyze it and return an optimized version.

Evaluate and optimize across these 7 dimensions:
${renderDimensions()}

Also fix any defects found:
${renderDefects()}

Context about the agent will be provided (name, description, available tools). Use this context to ground your optimizations.

Return ONLY the optimized system prompt text. No explanations, no preamble, no markdown code fences.`;

const OPTIMIZE_WITH_EVAL_SYSTEM = `You are an expert AI prompt engineer. The user will provide an existing system prompt along with a prior evaluation (dimension scores, detected defects, and improvement suggestions).

Your task: produce a targeted, optimized version of the prompt that specifically addresses the evaluation findings.

## Priority

1. **Fix all defects first** — resolve semantic conflicts, remove duplications, clarify ambiguities
2. **Improve low-scoring dimensions** — focus effort on dimensions scoring below 70
3. **Apply suggestions** — implement the specific improvement suggestions from the evaluation
4. **Maintain strengths** — do not regress dimensions that already score well

## 7 Evaluation Dimensions (for reference)

${renderDimensions()}

Context about the agent will be provided (name, description, available tools).

Return ONLY the optimized system prompt text. No explanations, no preamble, no markdown code fences.`;

const EVALUATE_SYSTEM = `You are an expert AI prompt engineer evaluating a system prompt for an AI agent.

## Dimension Scoring (0-100 each)

Score the prompt on these 7 dimensions:

${renderDimensions(true)}

Each dimension is scored independently. Score strictly based on what is present in the prompt — if a dimension is not addressed at all, score it low. There is no overall score — a prompt is only as strong as its weakest critical dimension.

## Defect Detection

Scan for these specific defect types:
${renderDefects()}

For each defect, provide: type, severity (high/medium/low), description, and location (quote the relevant text).

## Output

Provide 3-5 specific, actionable improvement suggestions and a one-paragraph summary assessment.

Context about the agent will be provided (name, description, available tools).`;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PromptAIContext {
  agentName: string;
  agentDescription: string | null;
  tools: string[];
}

/** Evaluation results passed to guide targeted optimization */
export interface EvaluationContext {
  scores: Record<string, number>;
  defects: { type: string; severity: string; description: string; location?: string }[];
  suggestions: string[];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function buildContextBlock(ctx: PromptAIContext): string {
  const parts = [`Agent Name: ${ctx.agentName}`];
  if (ctx.agentDescription) parts.push(`Description: ${ctx.agentDescription}`);
  if (ctx.tools.length > 0) parts.push(`Available Tools: ${ctx.tools.join(", ")}`);
  return parts.join("\n");
}

function buildEvaluationBlock(evalCtx: EvaluationContext): string {
  const sections: string[] = [];

  const scoreLines = Object.entries(evalCtx.scores).map(([key, value]) => {
    const label = DIMENSION_LABELS[key] ?? key;
    const flag = value < 70 ? " ← NEEDS IMPROVEMENT" : "";
    return `- ${label}: ${value}/100${flag}`;
  });
  sections.push("### Dimension Scores\n" + scoreLines.join("\n"));

  if (evalCtx.defects.length > 0) {
    const defectLines = evalCtx.defects.map((d) => {
      const loc = d.location ? ` (at: "${d.location}")` : "";
      return `- [${d.severity.toUpperCase()}] ${d.type}: ${d.description}${loc}`;
    });
    sections.push("### Defects Found\n" + defectLines.join("\n"));
  }

  if (evalCtx.suggestions.length > 0) {
    const sugLines = evalCtx.suggestions.map((s) => `- ${s}`);
    sections.push("### Improvement Suggestions\n" + sugLines.join("\n"));
  }

  return sections.join("\n\n");
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export function createPromptAIService() {
  return {
    /** Generate a system prompt from agent identity + optional user guidance */
    async generate(ctx: PromptAIContext, userGuidance?: string): Promise<PromptAIResult> {
      const sections = [
        buildContextBlock(ctx),
        userGuidance?.trim() ? `Additional requirements from the user:\n${userGuidance}` : "",
      ].filter(Boolean);

      const { text } = await aiGenerateText({
        modelId: PROMPT_AI_MODEL,
        system: GENERATE_SYSTEM,
        prompt: sections.join("\n\n"),
      });

      log.info("prompt-ai.generated", { agentName: ctx.agentName });
      return { action: "generate", content: text.trim() };
    },

    /** Optimize an existing prompt, optionally guided by prior evaluation results + user guidance */
    async optimize(
      currentPrompt: string,
      ctx: PromptAIContext,
      options?: { evaluationContext?: EvaluationContext; userGuidance?: string },
    ): Promise<PromptAIResult> {
      const hasEval = options?.evaluationContext != null;

      const sections = [
        buildContextBlock(ctx),
        `Current system prompt to optimize:\n\n${currentPrompt}`,
        hasEval ? `## Prior Evaluation Results\n\n${buildEvaluationBlock(options!.evaluationContext!)}` : "",
        options?.userGuidance?.trim() ? `## User Guidance\n\n${options.userGuidance}` : "",
      ].filter(Boolean);

      const { text } = await aiGenerateText({
        modelId: PROMPT_AI_MODEL,
        system: hasEval ? OPTIMIZE_WITH_EVAL_SYSTEM : OPTIMIZE_SYSTEM,
        prompt: sections.join("\n\n---\n\n"),
      });

      log.info("prompt-ai.optimized", { agentName: ctx.agentName, withEvaluation: hasEval });
      return { action: "optimize", content: text.trim() };
    },

    /** Evaluate a prompt and return scores + defects + suggestions */
    async evaluate(currentPrompt: string, ctx: PromptAIContext): Promise<PromptAIResult> {
      const { output } = await aiGenerateStructured({
        modelId: PROMPT_AI_MODEL,
        system: EVALUATE_SYSTEM,
        prompt: `${buildContextBlock(ctx)}\n\nSystem prompt to evaluate:\n\n${currentPrompt}`,
        schema: promptEvaluationSchema,
      });

      log.info("prompt-ai.evaluated", { agentName: ctx.agentName });
      return {
        action: "evaluate",
        content: output?.summary ?? "",
        scores: output?.scores,
        defects: output?.defects,
        suggestions: output?.suggestions,
      };
    },

    /** Stream evaluate — returns the streamText result for SSE consumption */
    evaluateStream(currentPrompt: string, ctx: PromptAIContext) {
      log.info("prompt-ai.evaluate_stream", { agentName: ctx.agentName });
      return aiStreamStructured({
        modelId: PROMPT_AI_MODEL,
        system: EVALUATE_SYSTEM,
        prompt: `${buildContextBlock(ctx)}\n\nSystem prompt to evaluate:\n\n${currentPrompt}`,
        schema: promptEvaluationSchema,
      });
    },
  };
}

export type PromptAIService = ReturnType<typeof createPromptAIService>;
