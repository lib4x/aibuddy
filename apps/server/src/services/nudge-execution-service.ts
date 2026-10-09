/**
 * Nudge execution service — orchestrates one Nudge fire for a chat channel.
 *
 * Called by the BullMQ nudge worker after the 5-min debounce elapses. Steps:
 *
 *   1. Load conversation; abort if `nudgeAgentId` is null (Nudge unbound mid-flight).
 *   2. Race-guard: abort if last activity is < `idleWindowMs` ago — the message
 *      that beat the timer was cancelled but the job had already been picked up.
 *   3. Compute chain counter — how many consecutive nudges happened since the
 *      last non-nudge message; cap chain at `maxConsecutiveNudges` (silent
 *      audit-only fire if exceeded).
 *   4. Load message history window for analysis.
 *   5. Load the nudge agent's model + instructions.
 *   6. Run aiGenerateStructured to get verdict + message body.
 *   7. Dispatch per verdict:
 *        - complete      → audit-only
 *        - suggest_user  → write a chat message, no further action
 *        - continue_agent → write a chat message + wake conversation.defaultAgentId
 *          (downgrades to suggest_user if defaultAgentId is null)
 *   8. Append chat_nudge_run audit row with the resolved verdict + reason.
 */

import { z } from "zod";

import type { AgentDetail, ChatConversation, ChatMessageItem } from "@aibuddy/common";
import { aiGenerateStructured } from "@aibuddy/ai";
import { createAgentService } from "@aibuddy/core";

import { createLogger } from "@/lib/logger";
import { wsHub } from "@/lib/ws-hub";
import { db } from "@/db";
import { createAgentRepository } from "@/repositories/agent-repository";
import { createChatNudgeRunRepository, type NudgeVerdict } from "@/repositories/chat-nudge-run-repository";
import { createChatRepository } from "@/repositories/chat-repository";

import type { ChatOrchestrator } from "./chat-orchestrator";

const log = createLogger("nudge-execution");

// Anthropic / Bedrock / Vertex require top-level z.object — see project rule
// "Tool schema must be top-level z.object". We use a flat object with optional
// message field and validate at runtime instead of a discriminated union.
const nudgeVerdictSchema = z.object({
  verdict: z.enum(["complete", "continue_agent", "suggest_user"]),
  /**
   * Required when verdict ≠ "complete". The text the Nudge agent posts into
   * the conversation; speak as the Nudge persona itself.
   */
  message: z.string().nullable().optional(),
  /**
   * Short audit string explaining why this verdict was chosen. Always required.
   */
  reason: z.string(),
});

type NudgeVerdictPayload = z.infer<typeof nudgeVerdictSchema>;

export interface NudgeExecutionDeps {
  chatExecutionService: ChatOrchestrator;
}

export interface NudgeExecutionOptions {
  idleWindowMs?: number;
  maxConsecutiveNudges?: number;
  historyMessageLimit?: number;
}

const DEFAULT_IDLE_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_MAX_CONSECUTIVE = 2;
const DEFAULT_HISTORY_LIMIT = 20;

/**
 * Orchestrates one Nudge fire for a chat channel — invoked by the BullMQ nudge
 * worker after the idle-window debounce elapses. Loads the conversation, applies
 * the race-guard and chain-cap, runs the nudge agent's structured verdict, and
 * dispatches per verdict (audit-only / post a message / post + wake the channel
 * agent), always appending a `chat_nudge_run` audit row.
 */
export interface NudgeExecutionService {
  /**
   * Execute one nudge fire for the given conversation. No-op (audit-only or
   * silent return) when the conversation is unbound, the race-guard trips, the
   * chain is capped, the agent/model is missing, or analysis fails.
   */
  fire(conversationId: string): Promise<void>;
}

export function createNudgeExecutionService(
  deps: NudgeExecutionDeps,
  opts: NudgeExecutionOptions = {},
): NudgeExecutionService {
  const idleWindowMs = opts.idleWindowMs ?? DEFAULT_IDLE_WINDOW_MS;
  const maxConsecutiveNudges = opts.maxConsecutiveNudges ?? DEFAULT_MAX_CONSECUTIVE;
  const historyLimit = opts.historyMessageLimit ?? DEFAULT_HISTORY_LIMIT;

  const chatRepo = createChatRepository(db);
  const agentService = createAgentService(createAgentRepository(db));
  const nudgeRunRepo = createChatNudgeRunRepository(db);

  async function fire(conversationId: string): Promise<void> {
    const conv = await chatRepo.findConversationById(conversationId);
    if (!conv) {
      log.warn("nudge.fire_conv_missing", { conversationId });
      return;
    }
    if (!conv.nudgeAgentId) {
      log.debug("nudge.fire_skipped_unbound", { conversationId });
      return;
    }

    // Race guard — message arrived just before fire kicked off.
    const lastMessageAt = conv.lastMessageAt ? new Date(conv.lastMessageAt).getTime() : 0;
    const elapsed = Date.now() - lastMessageAt;
    if (lastMessageAt > 0 && elapsed < idleWindowMs) {
      log.debug("nudge.fire_skipped_race", { conversationId, elapsed });
      return;
    }

    // Chain counter: how many consecutive nudges with no non-nudge activity?
    const previous = await nudgeRunRepo.findLatest(conversationId);
    let consecutive = 1;
    if (previous) {
      const others = await nudgeRunRepo.countMessagesAfter(
        conversationId,
        new Date(previous.firedAt),
        conv.nudgeAgentId,
      );
      consecutive = others === 0 ? previous.consecutiveSinceUserOrPeerAgent + 1 : 1;
    }

    if (consecutive > maxConsecutiveNudges) {
      log.info("nudge.chain_capped", { conversationId, consecutive });
      await nudgeRunRepo.insert({
        conversationId,
        nudgeAgentId: conv.nudgeAgentId,
        verdict: "complete",
        reason: `chain_capped: consecutive=${consecutive} > max=${maxConsecutiveNudges}`,
        messageId: null,
        consecutiveSinceUserOrPeerAgent: consecutive,
      });
      return;
    }

    // Load nudge agent details.
    let nudgeAgent: AgentDetail;
    try {
      nudgeAgent = await agentService.get(conv.nudgeAgentId);
    } catch (err) {
      log.warn("nudge.fire_agent_missing", {
        conversationId,
        nudgeAgentId: conv.nudgeAgentId,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }
    if (!nudgeAgent.modelId) {
      log.warn("nudge.fire_no_model", { conversationId, nudgeAgentId: nudgeAgent.id });
      return;
    }

    // Load recent history — go through repo directly (system actor; no userId
    // membership check). chat-service.getMessages would assertAccess and fail.
    const recent = await chatRepo.getMessages(conversationId, { limit: historyLimit });

    // Build prompt.
    const conversationDescription = describeConversation(conv);
    const transcript = recent.map(formatMessage).join("\n\n");
    const systemPrompt =
      (nudgeAgent.instructions?.trim() ?? "") +
      `\n\nYou are observing the conversation between users and agents in this channel. ` +
      `Decide one of three verdicts:\n` +
      `  - "complete": the conversation is genuinely finished, nothing useful to add.\n` +
      `  - "suggest_user": users would benefit from a suggestion / reminder / wrap-up; you speak to them.\n` +
      `  - "continue_agent": the channel's main agent should keep going (something left undone); you write a short prompt asking it to continue.\n` +
      `When verdict ≠ "complete", set "message" to the text you want posted into the channel verbatim. ` +
      `Keep it concise and on-topic. Always set "reason" with a short audit phrase explaining your call.`;

    const userPrompt = `Channel context:\n${conversationDescription}\n\nRecent transcript (oldest first):\n${transcript}`;

    let analysis: NudgeVerdictPayload | null;
    try {
      const result = await aiGenerateStructured({
        usageSource: "nudge",
        modelId: nudgeAgent.modelId,
        instructions: systemPrompt,
        prompt: userPrompt,
        schema: nudgeVerdictSchema,
      });
      analysis = result.output;
    } catch (err) {
      log.error("nudge.analysis_failed", {
        conversationId,
        nudgeAgentId: nudgeAgent.id,
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    if (!analysis) {
      log.warn("nudge.analysis_empty", { conversationId });
      return;
    }

    const verdict = await dispatchVerdict({
      conv,
      nudgeAgentId: nudgeAgent.id,
      analysis,
    });

    await nudgeRunRepo.insert({
      conversationId,
      nudgeAgentId: nudgeAgent.id,
      verdict: verdict.resolvedVerdict,
      reason: analysis.reason,
      messageId: verdict.messageId,
      consecutiveSinceUserOrPeerAgent: consecutive,
    });
  }

  async function dispatchVerdict(args: {
    conv: ChatConversation;
    nudgeAgentId: string;
    analysis: NudgeVerdictPayload;
  }): Promise<{ resolvedVerdict: NudgeVerdict; messageId: string | null }> {
    const { conv, nudgeAgentId, analysis } = args;
    const { verdict, message } = analysis;

    if (verdict === "complete") {
      return { resolvedVerdict: "complete", messageId: null };
    }

    if (!message || message.trim().length === 0) {
      log.warn("nudge.empty_message", { conversationId: conv.id, verdict });
      return { resolvedVerdict: "complete", messageId: null };
    }

    // Decide actual dispatch — continue_agent downgrades to suggest_user when
    // the channel has no defaultAgentId to wake.
    const effectiveVerdict: NudgeVerdict =
      verdict === "continue_agent" && !conv.defaultAgentId ? "suggest_user" : verdict;

    // Write the nudge's chat message via the repo directly — no user-context
    // assertAccess is needed for system actor writes and chatService doesn't
    // expose a path that skips it.
    const { id: messageId } = await chatRepo.createAgentMessage(conv.id, nudgeAgentId);
    const parts = [{ type: "text", text: message }];
    await chatRepo.finalizeAgentMessage(messageId, conv.id, nudgeAgentId, parts, "completed");

    wsHub.broadcast(conv.id, {
      type: "message:new",
      conversationId: conv.id,
      message: {
        id: messageId,
        senderType: "agent",
        senderId: nudgeAgentId,
        parts,
        status: "completed",
        createdAt: new Date().toISOString(),
      },
    });

    if (effectiveVerdict === "continue_agent" && conv.defaultAgentId) {
      // wake() needs a user context (assertAccess + credit attribution).
      // Channel creator is the natural pick — they're guaranteed to be a
      // member (owner role) and they're the "responsible party" for any
      // costs nudge-triggered agent runs incur. If somehow missing, fall
      // back to suggest_user (message stays posted; agent isn't waken).
      if (!conv.createdBy) {
        log.warn("nudge.wake_no_creator", { conversationId: conv.id });
        return { resolvedVerdict: "suggest_user", messageId };
      }
      void deps.chatExecutionService.wake(conv.createdBy, conv.id, conv.defaultAgentId, message).catch((err) => {
        log.error("nudge.wake_failed", { conversationId: conv.id, error: err });
      });
    }

    return { resolvedVerdict: effectiveVerdict, messageId };
  }

  return { fire };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function describeConversation(conv: ChatConversation): string {
  const lines: string[] = [];
  lines.push(`Channel: ${conv.name ?? "(unnamed)"}${conv.slug ? ` (#${conv.slug})` : ""}`);
  if (conv.description) lines.push(`Description: ${conv.description}`);
  if (conv.topic) lines.push(`Topic: ${conv.topic}`);
  return lines.join("\n");
}

function formatMessage(m: ChatMessageItem): string {
  const role = m.senderType === "user" ? "User" : "Agent";
  const text = extractText(m.parts).trim();
  if (!text) return `${role}: [non-text content]`;
  return `${role}: ${text}`;
}

function extractText(parts: unknown[]): string {
  if (!Array.isArray(parts)) return "";
  return parts
    .map((p) => {
      if (typeof p === "object" && p !== null) {
        const entry = p as { type?: string; text?: string };
        if (entry.type === "text" && typeof entry.text === "string") return entry.text;
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
}
