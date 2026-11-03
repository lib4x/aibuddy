import { randomUUID } from "node:crypto";
import { and, asc, eq, gt, gte, lt, lte, or, sql } from "drizzle-orm";

import type { ProactiveAssessmentResult, ProactiveEvaluationInput } from "@aibuddy/common";
import type { EvaluationPersistence } from "@aibuddy/core";

import type { Database } from "@/db";
import { proactiveEvaluation } from "@/db/schemas/proactive-evaluation";

export interface ProactiveEvaluationJob {
  id: string;
  token: string;
  input: ProactiveEvaluationInput;
  modelId: string;
  promptVersion: string;
}

export type EvaluationRecoveryReason = "shutdown" | "renewal_failed" | "processing_failed";
export type EvaluationRecovery = "retry_scheduled" | "exhausted" | "lease_lost";
export interface ProactiveEvaluationQueue {
  claim(now: number): Promise<ProactiveEvaluationJob | null>;
  renew(id: string, token: string): Promise<boolean>;
  complete(id: string, token: string, result: ProactiveAssessmentResult): Promise<EvaluationPersistence>;
  recover(id: string, token: string, reason: EvaluationRecoveryReason): Promise<EvaluationRecovery>;
}

export interface ProactiveEvaluationRepository extends ProactiveEvaluationQueue {
  enqueue(occurrenceId: string, input: ProactiveEvaluationInput, modelId: string, promptVersion: string): Promise<void>;
}

export function createProactiveEvaluationRepository(db: Database): ProactiveEvaluationRepository {
  const owned = (id: string, token: string) =>
    and(
      eq(proactiveEvaluation.id, id),
      eq(proactiveEvaluation.leaseToken, token),
      eq(proactiveEvaluation.status, "running"),
      gt(proactiveEvaluation.leaseUntil, new Date()),
    );
  return {
    async enqueue(occurrenceId, input, modelId, promptVersion) {
      await db
        .insert(proactiveEvaluation)
        .values({
          occurrenceId,
          input,
          mode: input.mode,
          modelId,
          promptVersion,
          scenarioId: input.scenario.id,
          scenarioVersion: input.scenario.version,
        })
        .onConflictDoNothing();
    },
    async claim(now) {
      return db.transaction(async (tx) => {
        const exhausted: ProactiveAssessmentResult = {
          status: "model_error",
          proposedDecision: null,
          modelOutput: null,
          issues: [],
          error: "Evaluation lease retry budget exhausted",
          disposition: "recorded_only",
        };
        await tx
          .update(proactiveEvaluation)
          .set({
            status: "model_error",
            result: exhausted,
            completedAt: new Date(now),
            leaseToken: null,
            leaseUntil: null,
          })
          .where(
            and(
              eq(proactiveEvaluation.status, "running"),
              lte(proactiveEvaluation.leaseUntil, new Date(now)),
              gte(proactiveEvaluation.attempts, 3),
            ),
          );
        const [row] = await tx
          .select()
          .from(proactiveEvaluation)
          .where(
            and(
              lt(proactiveEvaluation.attempts, 3),
              or(
                and(eq(proactiveEvaluation.status, "pending"), lte(proactiveEvaluation.nextAttemptAt, new Date(now))),
                and(eq(proactiveEvaluation.status, "running"), lte(proactiveEvaluation.leaseUntil, new Date(now))),
              ),
            ),
          )
          .orderBy(asc(proactiveEvaluation.createdAt))
          .limit(1)
          .for("update", { skipLocked: true });
        if (!row) return null;
        const token = randomUUID();
        await tx
          .update(proactiveEvaluation)
          .set({
            status: "running",
            leaseToken: token,
            leaseUntil: new Date(now + 90_000),
            attempts: sql`${proactiveEvaluation.attempts} + 1`,
          })
          .where(eq(proactiveEvaluation.id, row.id));
        return { id: row.id, token, input: row.input, modelId: row.modelId, promptVersion: row.promptVersion };
      });
    },
    async renew(id, token) {
      return (
        (
          await db
            .update(proactiveEvaluation)
            .set({ leaseUntil: new Date(Date.now() + 90_000) })
            .where(owned(id, token))
            .returning({ id: proactiveEvaluation.id })
        ).length === 1
      );
    },
    async complete(id, token, result) {
      const saved = await db
        .update(proactiveEvaluation)
        .set({ status: result.status, result, completedAt: new Date(), leaseToken: null, leaseUntil: null })
        .where(owned(id, token))
        .returning({ id: proactiveEvaluation.id });
      return saved.length === 1 ? "saved" : "lease_lost";
    },
    async recover(id, token, reason) {
      return db.transaction(async (tx) => {
        const [row] = await tx.select().from(proactiveEvaluation).where(owned(id, token)).for("update");
        if (!row) return "lease_lost";
        const exhausted = reason !== "shutdown" && row.attempts >= 3;
        const result: ProactiveAssessmentResult = {
          status: "model_error",
          proposedDecision: null,
          modelOutput: null,
          issues: [{ code: reason, path: "recovery", message: "Evaluation infrastructure retry budget exhausted" }],
          error: "Evaluation retry budget exhausted",
          disposition: "recorded_only",
        };
        await tx
          .update(proactiveEvaluation)
          .set({
            status: exhausted ? "model_error" : "pending",
            result: exhausted ? result : null,
            completedAt: exhausted ? new Date() : null,
            leaseToken: null,
            leaseUntil: null,
            attempts: reason === "shutdown" ? Math.max(0, row.attempts - 1) : row.attempts,
            nextAttemptAt: new Date(reason === "shutdown" ? Date.now() : Date.now() + 30_000),
          })
          .where(eq(proactiveEvaluation.id, id));
        return exhausted ? "exhausted" : "retry_scheduled";
      });
    },
  };
}
