import { z } from "zod";

export const taskEvidenceReviewOutputSchema = z.object({
  criteria: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        requirementId: z.string().min(1),
        requirementQuote: z.string().min(1).max(2000),
        condition: z.string().min(1).max(2000),
        status: z.enum(["met", "unmet", "unknown"]),
        evidenceIds: z.array(z.string()).max(20),
        failureIds: z.array(z.string()).max(20),
        rationale: z.string().max(2000),
        nextAction: z.string().max(2000),
        verification: z.string().min(1).max(2000),
      }),
    )
    .max(30),
});
