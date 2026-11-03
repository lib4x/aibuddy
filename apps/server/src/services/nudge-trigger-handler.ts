import { CHAT_NUDGE_TRIGGER } from "@aibuddy/common";
import {
  createAgentService,
  createNudgePolicy,
  parseNudgeCheckpoint,
  type NudgeAction,
  type NudgeCheckpoint,
  type NudgeContext,
  type ProactiveService,
} from "@aibuddy/core";
import type { TriggerDispatcher } from "@aibuddy/trigger";

import { createLogger } from "@/lib/logger";
import { wsHub } from "@/lib/ws-hub";
import type { Database } from "@/db";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createChatNudgeRunRepository } from "@/repositories/chat-nudge-run-repository";
import { createChatRepository } from "@/repositories/chat-repository";
import { createNudgeTriggerRepository } from "@/repositories/nudge-trigger-repository";
import { createTriggerRepository } from "@/repositories/trigger-repository";
import type { NudgeObservationService } from "@/services/proactive/nudge-observation-service";

export interface NudgeTriggerHandlerDeps {
  db: Database;
  policy?: ProactiveService<NudgeContext, NudgeAction>;
  observer?: NudgeObservationService;
  assessmentMode?: "observe" | "active";
}

/** Business handler: delivery reliability belongs to trigger; evaluation belongs to core. */
export function createNudgeTriggerHandler(deps: NudgeTriggerHandlerDeps): TriggerDispatcher {
  const chat = createChatRepository(deps.db);
  const agents = createAgentService(createAgentRepository(deps.db));
  const runs = createChatNudgeRunRepository(deps.db);
  const triggers = createTriggerRepository(deps.db);
  const publication = createNudgeTriggerRepository(deps.db);
  const policy = deps.policy ?? createNudgePolicy();
  const log = createLogger("nudge-trigger");

  return {
    async dispatch({ occurrence, token, signal }) {
      if (occurrence.handler !== CHAT_NUDGE_TRIGGER.handler)
        throw new Error(`Unknown trigger handler: ${occurrence.handler}`);
      if (await publication.hasCommitted(occurrence.id)) return;
      const event = occurrence.event;
      if (
        event.scopeId !== event.subjectId ||
        event.type !== CHAT_NUDGE_TRIGGER.eventType ||
        event.version !== CHAT_NUDGE_TRIGGER.eventVersion ||
        occurrence.triggerId !== CHAT_NUDGE_TRIGGER.id
      ) {
        throw new Error("Invalid chat nudge event");
      }
      const saved = occurrence.checkpoint == null ? null : parseNudgeCheckpoint(occurrence.checkpoint);
      if (saved && saved.kind !== "native") return;
      const conv = await chat.findConversationById(event.subjectId);
      const observedAt = conv?.lastMessageAt ? new Date(conv.lastMessageAt).getTime() : 0;
      if (
        !conv ||
        !conv.nudgeAgentId ||
        conv.nudgeAgentId !== event.data.nudgeAgentId ||
        observedAt !== event.occurredAt
      ) {
        if (
          !(await triggers.saveCheckpoint(occurrence.id, token, {
            version: 2,
            kind: "skipped",
            reason: "activity_superseded_or_nudge_unbound",
          }))
        )
          throw new Error("Trigger lease lost");
        return;
      }
      if (deps.assessmentMode === "active") {
        // Exclusive ownership: active evaluation failure must never fall through to the native executor.
        if (!deps.observer) throw new Error("Active assessment publisher is unavailable");
        if (saved) {
          if (
            !(await triggers.saveCheckpoint(occurrence.id, token, {
              version: 2,
              kind: "skipped",
              reason: "mode_changed_native_cancelled",
            }))
          )
            throw new Error("Trigger lease lost");
          return;
        }
        const agent = await agents.get(conv.nudgeAgentId);
        if (!agent.modelId) throw new Error("Nudge agent has no configured model");
        const outcome = await deps.observer.enqueue(occurrence.id, {
          conversation: conv,
          messages: await publication.getRecentMessages(conv.id),
          modelId: agent.modelId,
          instructions: agent.instructions ?? "",
        });
        signal.throwIfAborted();
        if (
          !(await triggers.saveCheckpoint(occurrence.id, token, {
            version: 2,
            kind: "assessment",
            mode: "active",
            outcome,
          }))
        )
          throw new Error("Trigger lease lost");
        return;
      }
      let checkpoint: Extract<NudgeCheckpoint, { kind: "native" }>;
      if (saved) {
        checkpoint = saved;
      } else {
        const previous = await runs.findLatest(conv.id);
        const others = previous
          ? await runs.countMessagesAfter(conv.id, new Date(previous.firedAt), conv.nudgeAgentId)
          : 1;
        const consecutive = previous && others === 0 ? previous.consecutiveSinceUserOrPeerAgent + 1 : 1;
        if (consecutive > 2) {
          checkpoint = {
            version: 2 as const,
            kind: "native" as const,
            nudgeAgentId: conv.nudgeAgentId,
            observedAt,
            consecutive,
            decision: { kind: "ignore" as const, reason: "chain_capped" },
          };
        } else {
          const agent = await agents.get(conv.nudgeAgentId);
          if (!agent.modelId) throw new Error("Nudge agent has no configured model");
          const messages = await publication.getRecentMessages(conv.id);
          const context: NudgeContext = {
            conversation: conv,
            messages,
            modelId: agent.modelId,
            instructions: agent.instructions ?? "",
          };
          if (deps.observer) {
            await deps.observer.enqueue(occurrence.id, context).catch((error) => {
              log.warn("proactive.observation_enqueue_failed", { occurrenceId: occurrence.id, error });
            });
          }
          checkpoint = {
            version: 2 as const,
            kind: "native" as const,
            nudgeAgentId: agent.id,
            observedAt,
            consecutive,
            decision: await policy.evaluate(context, signal),
          };
        }
        signal.throwIfAborted();
        if (!(await triggers.saveCheckpoint(occurrence.id, token, checkpoint))) throw new Error("Trigger lease lost");
      }
      if (checkpoint.observedAt !== observedAt || checkpoint.nudgeAgentId !== conv.nudgeAgentId) return;
      const decision = checkpoint.decision;
      const action = decision.kind === "act" ? decision.action : null;
      const committed = await publication.commit({
        occurrenceId: occurrence.id,
        token,
        conversationId: conv.id,
        nudgeAgentId: checkpoint.nudgeAgentId,
        observedAt,
        consecutive: checkpoint.consecutive,
        reason: decision.reason,
        verdict: action?.kind ?? "complete",
        message: action?.message ?? null,
      });
      if (!committed || !action) return;
      wsHub.broadcast(conv.id, {
        type: "message:new",
        conversationId: conv.id,
        message: {
          id: occurrence.id,
          senderType: "agent",
          senderId: checkpoint.nudgeAgentId,
          parts: [{ type: "text", text: action.message }],
          status: "completed",
          createdAt: new Date().toISOString(),
        },
      });
    },
  };
}
