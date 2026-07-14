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
    .describe(
      "Whether the compacted form accurately represents the raw content, without misrepresenting or fabricating.",
    ),
  lostItems: z
    .array(z.string())
    .describe(
      "Specific important pieces of information present in the raw content but missing or obscured after compaction. Empty when nothing important was lost.",
    ),
  reasoning: z.string().describe("One or two sentences justifying the verdict."),
  promptFindings: z
    .array(
      z.object({
        problem: z
          .string()
          .describe(
            "A concrete quality defect observed in THIS output that is attributable to a gap in the generating prompt — name the symptom and, where it maps to one, the prompt principle / named failure mode it violates.",
          ),
        suggestion: z
          .string()
          .describe(
            "A specific, minimal edit to the generating prompt that would prevent this defect (add / strengthen / disambiguate an instruction).",
          ),
      }),
    )
    .describe(
      "Prompt-attributable defects and the prompt edits that would fix them — populated ONLY when evaluating a summary fold (which is produced by a tunable prompt). A defect where the prompt was already clear and the model simply ignored it is a model slip, NOT a prompt finding: leave it out (it belongs in reasoning). Empty when the output is clean or all defects are model slips.",
    )
    .optional(),
});

export type CompactionEval = z.infer<typeof compactionEvalSchema>;

/** Request body for POST /api/admin/tasks/:id/context/evaluate — which part to judge. */
export const adminCompactionEvalRequestSchema = z.object({
  /** Snapshot key to evaluate: a content-addressed part (`t:*` / `c:*` / `e:*`) or a summary
   *  generation (`summary:<coverage>`). */
  partKey: z.string().min(1),
});

export type AdminCompactionEvalRequest = z.infer<typeof adminCompactionEvalRequestSchema>;
