import { z } from "zod";

const capabilityRefSchema = z.object({
  name: z.string().max(200),
  description: z.string().max(1000).optional(),
});

const aiTextContextSchema = z.object({
  type: z.enum(["prompt", "description", "task", "chat", "generic"]),
  entityName: z.string().max(200).optional(),
  entityDescription: z.string().max(2000).optional(),
  agentTools: z.array(capabilityRefSchema).max(64).optional(),
  agentSkills: z.array(capabilityRefSchema).max(64).optional(),
  agentMcpServers: z.array(capabilityRefSchema).max(32).optional(),
  agentLocale: z.enum(["en", "zh"]).optional(),
});

export const aiTextSchema = z.object({
  action: z.enum(["improve", "expand", "summarize", "translate", "generate", "optimize"]),
  content: z.string().max(50000).optional(),
  userGuidance: z.string().max(2000).optional(),
  context: aiTextContextSchema.optional(),
  targetLanguage: z.string().max(10).optional(),
});

/** Request schemas for evaluation streaming endpoint */
export const aiTextEvaluateSchema = z.object({
  content: z.string().min(1).max(50000),
  userGuidance: z.string().max(2000).optional(),
  context: aiTextContextSchema.optional(),
});

/** Structured output schemas for prompt evaluation — shared between server and client (useObject) */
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
        type: z
          .enum([
            "conflict",
            "duplication",
            "ambiguity",
            "ai-slop",
            "missing-self-trigger",
            "vague-quantifier",
            "flat-rule-list",
          ])
          .describe("Defect type"),
        severity: z.enum(["high", "medium", "low"]).describe("Severity level"),
        description: z.string().describe("What the defect is"),
        location: z.string().optional().describe("Quoted text from the prompt where the defect occurs"),
      }),
    )
    .describe("Specific defects found in the prompt"),
  suggestions: z.array(z.string()).min(3).max(5).describe("Specific actionable improvement suggestions"),
  summary: z.string().describe("One-paragraph overall assessment"),
});
