import { and, asc, desc, eq, isNull, lte } from "drizzle-orm";
import { z } from "zod";

import { findSystemAgent, type ProactiveEvaluationInput, type ProactiveValidationIssue } from "@aibuddy/common";
import {
  buildNudgeAssessmentInput,
  type ProactiveDispatchCandidate,
  type ProactiveDispatchRepository,
  type ProactiveExecutionOutcome,
  type ProactiveReservationOutcome,
} from "@aibuddy/core";

import type { Database } from "@/db";
import { agent } from "@/db/schemas/agent";
import { chatConversation, chatMember, chatMessage } from "@/db/schemas/chat";
import { proactiveAction } from "@/db/schemas/proactive-action";
import { proactiveEvaluation } from "@/db/schemas/proactive-evaluation";
import { toChatMessage, toConversationSystem } from "@/mappers/chat-mapper";

import { persistProactiveChatReminder } from "./proactive-chat-reminder";
import { loadProactiveControlSnapshot } from "./proactive-control-snapshot";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
const unavailable = (code: string): ProactiveValidationIssue[] => [
  { code, path: "dispatch", message: "Host state no longer permits this action; reassessment is required" },
];

async function loadFreshInput(
  tx: Transaction,
  input: ProactiveEvaluationInput,
  excludedActionId?: string,
): Promise<ProactiveEvaluationInput | null> {
  if (input.scenario.id !== "chat.nudge.assessment" || !z.uuid().safeParse(input.event.scopeId).success) return null;
  const [conv] = await tx
    .select()
    .from(chatConversation)
    .where(eq(chatConversation.id, input.event.scopeId))
    .for("update");
  if (!conv || !conv.nudgeAgentId || !conv.createdBy) return null;
  if (!findSystemAgent(conv.nudgeAgentId)) {
    const [boundAgent] = await tx
      .select({ id: agent.id })
      .from(agent)
      .where(eq(agent.id, conv.nudgeAgentId))
      .for("share");
    if (!boundAgent) return null;
  }
  const members = await tx.select().from(chatMember).where(eq(chatMember.conversationId, conv.id)).for("share");
  if (!members.some((member) => member.userId === conv.createdBy)) return null;
  const messages = await tx
    .select()
    .from(chatMessage)
    .where(
      and(
        eq(chatMessage.conversationId, conv.id),
        eq(chatMessage.isDeleted, false),
        eq(chatMessage.status, "completed"),
      ),
    )
    .orderBy(desc(chatMessage.createdAt), desc(chatMessage.id))
    .limit(20);
  const controls = await loadProactiveControlSnapshot(tx, conv.id, excludedActionId);
  return buildNudgeAssessmentInput({
    occurrenceId: input.event.id,
    mode: input.mode,
    context: {
      conversation: toConversationSystem(conv),
      messages: messages.reverse().map((row) => toChatMessage(row)),
      modelId: "",
      instructions: "",
    },
    ownership: [],
    controls,
    capturedAt: Date.now(),
    wakeAllowed: false,
  });
}

function isTransactionConflict(error: unknown): boolean {
  let current: unknown = error;
  for (let i = 0; i < 4 && typeof current === "object" && current !== null; i++) {
    if ("code" in current && (current.code === "40001" || current.code === "40P01")) return true;
    current = "cause" in current ? current.cause : null;
  }
  return false;
}
function failureIssues(phase: "dispatch" | "execution", exhausted: boolean): ProactiveValidationIssue[] {
  return [
    {
      code: exhausted ? "retry_exhausted" : "retry_scheduled",
      path: phase,
      message: exhausted
        ? "Transaction retry budget exhausted; no effect was committed"
        : "Transaction failed; retry scheduled",
    },
  ];
}
/** A savepoint rolls back effects before persisting per-record backoff in the enclosing claim transaction. */
export function createProactiveDispatchRepository(db: Database): ProactiveDispatchRepository {
  return {
    async dispatchNext(check, signal) {
      return db.transaction(
        async (tx): Promise<ProactiveReservationOutcome | null> => {
          signal?.throwIfAborted();
          const [evaluation] = await tx
            .select()
            .from(proactiveEvaluation)
            .where(
              and(
                eq(proactiveEvaluation.status, "valid"),
                eq(proactiveEvaluation.mode, "active"),
                isNull(proactiveEvaluation.dispatchStatus),
                lte(proactiveEvaluation.dispatchNextAttemptAt, new Date()),
              ),
            )
            .orderBy(asc(proactiveEvaluation.createdAt))
            .limit(1)
            .for("update", { skipLocked: true });
          if (!evaluation) return null;
          const attempts = evaluation.dispatchAttempts + 1;
          await tx
            .update(proactiveEvaluation)
            .set({ dispatchAttempts: attempts })
            .where(eq(proactiveEvaluation.id, evaluation.id));
          try {
            return await tx.transaction(async (work): Promise<ProactiveReservationOutcome> => {
              const candidate: ProactiveDispatchCandidate = {
                evaluationId: evaluation.id,
                input: evaluation.input,
                result: evaluation.result!,
                promptVersion: evaluation.promptVersion,
              };
              if (
                !candidate.result ||
                !["act", "route_existing"].includes(candidate.result.proposedDecision?.decision ?? "")
              ) {
                await work
                  .update(proactiveEvaluation)
                  .set({ dispatchStatus: "not_applicable", dispatchIssues: [] })
                  .where(eq(proactiveEvaluation.id, evaluation.id));
                return { status: "not_applicable", evaluationId: evaluation.id, actionId: null, issues: [] };
              }
              const fresh = await loadFreshInput(work, evaluation.input);
              if (fresh) {
                const [prior] = await work
                  .select()
                  .from(proactiveAction)
                  .where(
                    and(
                      eq(proactiveAction.conversationId, fresh.event.scopeId),
                      eq(proactiveAction.scenarioId, evaluation.scenarioId),
                      eq(proactiveAction.deduplicationKey, evaluation.input.businessKey),
                    ),
                  )
                  .limit(1);
                if (prior) {
                  await work
                    .update(proactiveEvaluation)
                    .set({ dispatchStatus: "duplicate", dispatchIssues: [] })
                    .where(eq(proactiveEvaluation.id, evaluation.id));
                  return { status: "duplicate", evaluationId: evaluation.id, actionId: prior.id, issues: [] };
                }
              }
              const issues = fresh ? await check(candidate, fresh) : unavailable("host_scope_unavailable");
              signal?.throwIfAborted();
              if (issues.length) {
                await work
                  .update(proactiveEvaluation)
                  .set({ dispatchStatus: "blocked", dispatchIssues: issues })
                  .where(eq(proactiveEvaluation.id, evaluation.id));
                return { status: "blocked", evaluationId: evaluation.id, actionId: null, issues };
              }
              const [action] = await work
                .insert(proactiveAction)
                .values({
                  evaluationId: evaluation.id,
                  conversationId: fresh!.event.scopeId,
                  scenarioId: evaluation.scenarioId,
                  deduplicationKey: evaluation.input.businessKey,
                  adapter: "chat.reminder.v1",
                  contract: candidate.result.proposedDecision!.action_contract!,
                  stateKey: fresh!.controlStateKey!,
                })
                .onConflictDoNothing()
                .returning();
              await work
                .update(proactiveEvaluation)
                .set({ dispatchStatus: action ? "enqueued" : "duplicate", dispatchIssues: [] })
                .where(eq(proactiveEvaluation.id, evaluation.id));
              return action
                ? { status: "enqueued", evaluationId: evaluation.id, actionId: action.id, issues: [] }
                : { status: "duplicate", evaluationId: evaluation.id, actionId: null, issues: [] };
            });
          } catch (error) {
            if (signal?.aborted || isTransactionConflict(error)) throw error;
            const exhausted = attempts >= 3,
              issues = failureIssues("dispatch", exhausted);
            await tx
              .update(proactiveEvaluation)
              .set({
                dispatchStatus: exhausted ? "failed" : null,
                dispatchIssues: issues,
                dispatchNextAttemptAt: new Date(Date.now() + 30_000),
              })
              .where(eq(proactiveEvaluation.id, evaluation.id));
            return { status: exhausted ? "failed" : "deferred", evaluationId: evaluation.id, actionId: null, issues };
          }
        },
        { isolationLevel: "serializable" },
      );
    },
    async consumeNext(check, signal) {
      return db.transaction(
        async (tx): Promise<ProactiveExecutionOutcome | null> => {
          signal?.throwIfAborted();
          const [action] = await tx
            .select()
            .from(proactiveAction)
            .where(and(eq(proactiveAction.status, "pending"), lte(proactiveAction.nextAttemptAt, new Date())))
            .orderBy(asc(proactiveAction.createdAt))
            .limit(1)
            .for("update", { skipLocked: true });
          if (!action) return null;
          const attempts = action.attempts + 1;
          await tx.update(proactiveAction).set({ attempts }).where(eq(proactiveAction.id, action.id));
          try {
            return await tx.transaction(async (work): Promise<ProactiveExecutionOutcome> => {
              const [evaluation] = await work
                .select()
                .from(proactiveEvaluation)
                .where(eq(proactiveEvaluation.id, action.evaluationId));
              const fresh = evaluation ? await loadFreshInput(work, evaluation.input, action.id) : null;
              let issues =
                fresh && evaluation?.result
                  ? await check(
                      {
                        evaluationId: evaluation.id,
                        actionId: action.id,
                        input: evaluation.input,
                        result: evaluation.result,
                        promptVersion: evaluation.promptVersion,
                      },
                      fresh,
                    )
                  : unavailable("host_scope_unavailable");
              signal?.throwIfAborted();
              if (
                action.adapter !== "chat.reminder.v1" ||
                evaluation?.status !== "valid" ||
                evaluation.mode !== "active" ||
                action.conversationId !== evaluation.input.event.scopeId ||
                action.scenarioId !== evaluation.input.scenario.id ||
                action.deduplicationKey !== evaluation.input.businessKey ||
                JSON.stringify(action.contract) !==
                  JSON.stringify(evaluation?.result?.proposedDecision?.action_contract) ||
                action.stateKey !== fresh?.controlStateKey
              )
                issues = [...issues, ...unavailable("changed_intent")];
              if (issues.length) {
                await work
                  .update(proactiveAction)
                  .set({ status: "cancelled", issues, finishedAt: new Date() })
                  .where(eq(proactiveAction.id, action.id));
                return { status: "cancelled", evaluationId: action.evaluationId, actionId: action.id, issues };
              }
              const now = new Date();
              const published = await persistProactiveChatReminder(work, {
                id: action.id,
                conversationId: action.conversationId,
                text: action.contract.goal,
                now,
              });
              await work
                .update(proactiveAction)
                .set({ status: "succeeded", finishedAt: now })
                .where(eq(proactiveAction.id, action.id));
              return {
                status: "published",
                evaluationId: action.evaluationId,
                actionId: action.id,
                issues: [],
                publication: { conversationId: action.conversationId, message: published },
              };
            });
          } catch (error) {
            if (signal?.aborted || isTransactionConflict(error)) throw error;
            const exhausted = attempts >= 3,
              issues = failureIssues("execution", exhausted);
            await tx
              .update(proactiveAction)
              .set({
                status: exhausted ? "failed" : "pending",
                issues,
                finishedAt: exhausted ? new Date() : null,
                nextAttemptAt: new Date(Date.now() + 30_000),
              })
              .where(eq(proactiveAction.id, action.id));
            return {
              status: exhausted ? "failed" : "deferred",
              evaluationId: action.evaluationId,
              actionId: action.id,
              issues,
            };
          }
        },
        { isolationLevel: "serializable" },
      );
    },
  };
}
