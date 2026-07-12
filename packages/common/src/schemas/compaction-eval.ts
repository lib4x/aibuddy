import { z } from "zod";

/**
 * LLM-as-judge verdict on a SINGLE part's compaction (raw → compacted). Produced by the admin
 * "Context compaction" tab's per-part evaluate action. Kept compact on purpose — this judges one
 * reduction, not a whole report.
 */
export const compactionEvalSchema = z.object({
  verdict: z
    .enum(["ok", "minor", "major"])
    .describe(
      "Overall severity: 'ok' = the compaction preserved what matters; 'minor' = small, tolerable loss; 'major' = important information lost or misrepresented.",
    ),
  faithful: z
    .boolean()
    .describe("Whether the compacted form accurately represents the raw content, without misrepresenting or fabricating."),
  lostItems: z
    .array(z.string())
    .describe(
      "Specific important pieces of information present in the raw content but missing or obscured after compaction. Empty when nothing important was lost.",
    ),
  reasoning: z.string().describe("One or two sentences justifying the verdict."),
});

export type CompactionEval = z.infer<typeof compactionEvalSchema>;

/** Request body for POST /api/admin/tasks/:id/context/evaluate — which part to judge. */
export const adminCompactionEvalRequestSchema = z.object({
  /** Content-addressed key of the part to evaluate (`t:*` / `c:*` / `e:*`). */
  partKey: z.string().min(1),
});

export type AdminCompactionEvalRequest = z.infer<typeof adminCompactionEvalRequestSchema>;
