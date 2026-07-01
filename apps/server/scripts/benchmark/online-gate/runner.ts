/**
 * Online outcome-gate runner — drives the REAL agent loop over a scripted
 * multi-turn case, once per variant, and collects gate metrics.
 *
 *   baseline = rolling OFF (no compactionRepo → all-raw prefix, no fold) — the
 *              decision-quality CEILING. Cases are sized to fit the window so
 *              baseline never overflows; that is what makes it a valid ceiling.
 *   v6       = rolling ON (production config + RAW_WINDOW_BUDGET_RATIO) — the
 *              candidate. Fold runs inline + awaited after each turn so the next
 *              turn's prefix deterministically sees the committed summary.
 *
 * Multi-turn = a scripted sequence of user messages; each drives one
 * `runAgentLoop` (= one assistant turn = one fold). Later turns depend on earlier
 * (now-compressed) context, so a fidelity regression shows up as a wrong answer.
 *
 * SUBSTRATE: in-memory compaction repos (zero DB) + NodeSandbox + tier-resolved
 * model. The agent model + compaction model come from the inline TIER constant
 * (`TIER`); the provider API key is read from env by `createModel` (gateway/BYOK).
 *
 * NOTE: this needs a real provider key in env to run — it executes the live agent
 * loop. Without one it throws at the first model call. Typechecks standalone.
 */

import { randomUUID } from "node:crypto";
import { createUIMessageStream, createUIMessageStreamResponse, isToolUIPart, isStepCount } from "ai";

import { asUIMessages, type ZapvolMessage, type ZapvolMessagePart, type ZapvolUIMessage } from "@zapvol/common";
import {
  createAgentContext,
  createCompactionDeps,
  createModel,
  createSandbox,
  isContextLengthError,
  runAgentLoop,
  runCompactionJob,
  runSegmentedCompactionJob,
  toAgentUIMessageStream,
  type AgentRunConfig,
  type Logger,
} from "@zapvol/backend";

import { createInMemoryCompactionStore } from "./in-memory-repos";
import type { OnlineCase, ToolCallTrace, TurnOutcome, Variant } from "./types";

const USER_ID = "bench-user";

// ============================================================================
// Inline tier constant — the controlled variable (model + compaction model).
// "Tier-resolved" model: change these to test a different tier's loadout.
// modelId / compactionModelId are "provider:slug"; the key comes from env.
// ============================================================================
export const TIER = {
  modelId: "anthropic:claude-haiku-4-5",
  compactionModelId: "anthropic:claude-haiku-4-5",
  contextWindow: 200_000,
  maxSteps: 30,
  /** Config keys (TOOL_KEY_TO_NAMES). Adjust to match the registry's tool surface. */
  toolKeys: ["filesystem", "view_turn", "complete"] as const,
} as const;

function buildConfig(compactionEngine: "rolling" | "segmented"): AgentRunConfig {
  return {
    modelId: TIER.modelId,
    maxSteps: TIER.maxSteps,
    toolKeys: TIER.toolKeys,
    stopConditions: [isStepCount(TIER.maxSteps)],
    contextWindow: TIER.contextWindow,
    compactionModel: { id: TIER.compactionModelId, contextWindow: TIER.contextWindow },
    compactionEngine,
  };
}

// ============================================================================
// Run one case under one variant
// ============================================================================

export interface RunResult {
  caseId: string;
  variant: Variant;
  turns: TurnOutcome[];
  finalAssistantText: string;
  allToolCalls: ToolCallTrace[];
  contextLengthErrors: number;
  /** Threw before producing any assistant message (wiring / model error). */
  fatalError: string | null;
}

export async function runOnlineCase(testCase: OnlineCase, variant: Variant, log: Logger): Promise<RunResult> {
  const compactionOn = variant !== "baseline";
  const segmented = variant === "segmented";
  const taskId = `gate-${testCase.caseId}-${randomUUID().split("-")[0]}`;
  const messages: ZapvolMessage[] = [...(testCase.buildSeedMessages?.() ?? [])];
  const store = createInMemoryCompactionStore(taskId, () => messages);
  // Engine is injected via config → deps (createCompactionEngine reads
  // deps.compactionEngine); no global env. The inline fold below branches explicitly.
  const config = buildConfig(segmented ? "segmented" : "rolling");

  const turns: TurnOutcome[] = [];
  const allToolCalls: ToolCallTrace[] = [];
  let contextLengthErrors = 0;
  let fatalError: string | null = null;

  const sandbox = createSandbox({ id: taskId });
  await sandbox.ensureReady();

  // Fold deps are identical across turns (stable store / sandbox / config) — build once.
  const foldDeps = compactionOn
    ? createCompactionDeps({
        taskId,
        sandbox,
        createModel: (m: string) => createModel(m),
        contextWindow: config.contextWindow,
        compactionModel: config.compactionModel,
        logger: log,
        compactionRepo: store.compactionRepo,
        compactionJobRepo: store.compactionJobRepo,
        toolCompactionRepo: store.toolCompactionRepo,
      })
    : null;

  for (let turnIndex = 0; turnIndex < testCase.userTurns.length; turnIndex++) {
    const userText = testCase.userTurns[turnIndex];
    const userMsg = {
      id: `u${turnIndex}-${randomUUID().split("-")[0]}`,
      role: "user",
      parts: [{ type: "text", text: userText }],
    } as unknown as ZapvolMessage;
    messages.push(userMsg);

    const assistantMessageId = `a${turnIndex}-${randomUUID().split("-")[0]}`;
    const createdAt = Date.now();
    const abort = new AbortController();
    // Holder (not a bare `let`): the assignment happens inside onFinish, and TS's
    // control-flow would otherwise narrow a closure-assigned `let` to its `null`
    // initializer at the read site below. A property keeps the declared type.
    const captured: { message: ZapvolUIMessage | null } = { message: null };

    const uiStream = createUIMessageStream<ZapvolUIMessage>({
      // meta role is not a UIMessage — asUIMessages narrows + drops it (mirrors orchestrator).
      originalMessages: asUIMessages(messages),
      generateId: () => assistantMessageId,
      execute: async ({ writer }) => {
        // The agent loop builds its OWN compaction deps from context.toolDeps +
        // config; rolling is toggled purely by whether these repos are present.
        const context = createAgentContext({ taskId, userId: USER_ID, sandbox });
        if (compactionOn) {
          context.toolDeps.compactionRepo = store.compactionRepo;
          context.toolDeps.toolCompactionRepo = store.toolCompactionRepo;
        }

        const runResult = await runAgentLoop({
          context,
          config,
          logger: log,
          input: { messages },
          control: { abortSignal: abort.signal },
        });

        const ui = toAgentUIMessageStream(runResult.agentStream, {
          context,
          modelId: config.modelId,
          assistantMessageId,
          createdAt,
          messages,
        });
        writer.merge(ui);
      },
      onEnd: ({ messages: finalized }) => {
        const last = finalized?.[finalized.length - 1];
        if (last && last.role === "assistant") captured.message = last;
      },
      onError: (error) => {
        if (isContextLengthError(error)) {
          contextLengthErrors++;
          return "context length exceeded";
        }
        log.error("gate.turn_error", { taskId, turnIndex, error });
        return error instanceof Error ? error.message : "error";
      },
    });

    // Drive the stream to completion (this is what actually executes the turn).
    await drain(createUIMessageStreamResponse({ stream: uiStream }).body);

    const finished = captured.message;
    if (!finished) {
      fatalError = `turn ${turnIndex} produced no assistant message`;
      break;
    }
    messages.push(finished as ZapvolMessage);

    const parts = (finished.parts ?? []) as ZapvolMessagePart[];
    const turnToolCalls = extractToolCalls(parts, finished.id, turnIndex);
    allToolCalls.push(...turnToolCalls);
    turns.push({ turnIndex, assistantId: finished.id, text: textOf(parts), toolCalls: turnToolCalls.length });

    // Fold — inline + AWAITED so the next turn's prefix sees the summary.
    // segmented folds this turn alone (no ordering); v6 folds incrementally.
    if (foldDeps) {
      const fold = segmented
        ? runSegmentedCompactionJob({ taskId, assistantId: finished.id, deps: foldDeps })
        : runCompactionJob({ taskId, assistantId: finished.id, deps: foldDeps });
      await fold.catch((err) => log.error("gate.fold_failed", { taskId, turnIndex, err }));
    }
  }

  return {
    caseId: testCase.caseId,
    variant,
    turns,
    finalAssistantText: turns.length ? turns[turns.length - 1].text : "",
    allToolCalls,
    contextLengthErrors,
    fatalError,
  };
}

// ============================================================================
// Helpers
// ============================================================================

async function drain(body: ReadableStream<Uint8Array> | null): Promise<void> {
  if (!body) return;
  const reader = body.getReader();
  try {
    for (;;) {
      const { done } = await reader.read();
      if (done) break;
    }
  } finally {
    reader.releaseLock();
  }
}

function textOf(parts: readonly ZapvolMessagePart[]): string {
  return parts
    .filter((p) => (p as { type?: string }).type === "text")
    .map((p) => (p as { text?: string }).text ?? "")
    .join("\n");
}

function extractToolCalls(
  parts: readonly ZapvolMessagePart[],
  assistantId: string,
  turnIndex: number,
): ToolCallTrace[] {
  const out: ToolCallTrace[] = [];
  for (const part of parts) {
    if (!isToolUIPart(part)) continue;
    const type = (part as { type?: string }).type ?? "";
    out.push({
      toolName: type.startsWith("tool-") ? type.slice("tool-".length) : type,
      input: (part as { input?: unknown }).input,
      output: (part as { output?: unknown }).output,
      assistantId,
      turnIndex,
    });
  }
  return out;
}
