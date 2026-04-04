import { z } from "zod";

export const promptAISchema = z.object({
  action: z.enum(["generate", "optimize", "evaluate"]),
  /** For optimize/evaluate: the current prompt content. For generate: not required. */
  content: z.string().max(50000).optional(),
  /** Optional user guidance: supplementary requirements (generate) or optimization direction (optimize). */
  userGuidance: z.string().max(2000).optional(),
  /** Optional: pass evaluation results to guide targeted optimization */
  evaluationContext: z
    .object({
      scores: z.record(z.string(), z.number()),
      defects: z.array(
        z.object({
          type: z.string(),
          severity: z.string(),
          description: z.string(),
          location: z.string().optional(),
        }),
      ),
      suggestions: z.array(z.string()),
    })
    .optional(),
});

export const createAgentPromptSchema = z.object({
  content: z.string().min(1).max(50000),
  note: z.string().max(500).optional(),
  /** If true, set status to "published" immediately */
  publish: z.boolean().optional(),
  /** If true, also activate this prompt after creation (requires publish) */
  activate: z.boolean().optional(),
});

export const updateAgentPromptSchema = z.object({
  content: z.string().min(1).max(50000).optional(),
  score: z.number().int().min(0).max(100).nullable().optional(),
  note: z.string().max(500).nullable().optional(),
});

export const publishAgentPromptSchema = z.object({
  /** If true, also activate this prompt after publishing */
  activate: z.boolean().optional(),
});

/** Structured output schema for prompt evaluation — shared between server and client (useObject) */
export const promptEvaluationSchema = z.object({
  scores: z.object({
    roleDefinition: z.number().int().min(0).max(100).describe("Role definition score"),
    instructionClarity: z.number().int().min(0).max(100).describe("Instruction clarity score"),
    taskScope: z.number().int().min(0).max(100).describe("Task scope score"),
    scenarioCoverage: z.number().int().min(0).max(100).describe("Scenario coverage score"),
    outputFormat: z.number().int().min(0).max(100).describe("Output format score"),
    expressionQuality: z.number().int().min(0).max(100).describe("Expression quality score"),
    safety: z.number().int().min(0).max(100).describe("Safety score"),
  }),
  defects: z
    .array(
      z.object({
        type: z.enum(["conflict", "duplication", "ambiguity"]).describe("Defect type"),
        severity: z.enum(["high", "medium", "low"]).describe("Severity level"),
        description: z.string().describe("What the defect is"),
        location: z.string().optional().describe("Quoted text from the prompt where the defect occurs"),
      }),
    )
    .describe("Specific defects found in the prompt"),
  suggestions: z.array(z.string()).min(3).max(5).describe("Specific actionable improvement suggestions"),
  summary: z.string().describe("One-paragraph overall assessment"),
});
