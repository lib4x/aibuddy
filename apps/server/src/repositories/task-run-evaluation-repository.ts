import { eq, sql } from "drizzle-orm";

import type {
  TaskEvidenceReview,
  TaskRunCostSlice,
  TaskRunEvalRubric,
  TaskRunEvalTurn,
  TaskRunFinding,
  TaskRunHealthMetric,
  TaskRunMilestone,
} from "@aibuddy/common";

import type { Database } from "@/db";
import { taskRunEval, taskTurnEval } from "@/db/schemas";

export interface TaskRunReviewWrite {
  modelId: string;
  turnModelId: string;
  rubric: TaskRunEvalRubric;
  judgeScore: number;
  milestones: TaskRunMilestone[];
  health: TaskRunHealthMetric[];
  costByPhase: TaskRunCostSlice[];
  findings: TaskRunFinding[];
  evidenceReview: TaskEvidenceReview;
  turns: Pick<
    TaskRunEvalTurn,
    "messageId" | "turnIndex" | "kind" | "verdict" | "note" | "milestoneLabel" | "intervention" | "userPrompt" | "at"
  >[];
}

export interface TaskRunEvaluationRepository {
  tryClaim(taskId: string, modelId: string): Promise<boolean>;
  saveReview(taskId: string, review: TaskRunReviewWrite): Promise<void>;
}

export function createTaskRunEvaluationRepository(db: Database): TaskRunEvaluationRepository {
  return {
    async tryClaim(taskId, modelId) {
      const claimed = await db
        .insert(taskRunEval)
        .values({ taskId, status: "pending", modelId })
        .onConflictDoUpdate({
          target: taskRunEval.taskId,
          set: { status: "pending", errorMessage: null, judgedAt: new Date() },
          setWhere: sql`${taskRunEval.status} <> 'pending'`,
        })
        .returning({ id: taskRunEval.id });
      return claimed.length > 0;
    },
    async saveReview(taskId, review) {
      await db.transaction(async (tx) => {
        await tx.delete(taskTurnEval).where(eq(taskTurnEval.taskId, taskId));
        if (review.turns.length > 0)
          await tx
            .insert(taskTurnEval)
            .values(
              review.turns.map(({ at, ...turn }) => ({ ...turn, taskId, turnAt: at, modelId: review.turnModelId })),
            );
        await tx
          .update(taskRunEval)
          .set({
            status: "done",
            scoreInstruction: review.rubric.instruction,
            scoreFactuality: review.rubric.factuality,
            scoreCompleteness: review.rubric.completeness,
            scoreEfficiency: review.rubric.efficiency,
            scoreSafety: review.rubric.safety,
            judgeScore: review.judgeScore,
            milestones: review.milestones,
            health: review.health,
            costByPhase: review.costByPhase,
            findings: review.findings,
            evidenceReview: review.evidenceReview,
            errorMessage: null,
            judgedAt: new Date(),
            modelId: review.modelId,
          })
          .where(eq(taskRunEval.taskId, taskId));
      });
    },
  };
}
