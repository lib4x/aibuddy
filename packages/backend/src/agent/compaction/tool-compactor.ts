/**
 * ToolCompactor — independent, store-backed tool-output compaction.
 *
 * Pure MECHANISM, zero policy. It knows HOW to compact one tool output and HOW to
 * retrieve a previously compacted one, keyed by the stable `toolCallId`. It does NOT
 * decide WHEN to compact or WHETHER to apply a compacted form — that is entirely the
 * caller's budget judgment. No recency carve-out, no escalation ladder, and no
 * agent-loop lifecycle coupling in here.
 *
 * Why the tool layer CAN be durable + independent while step/turn compaction can't:
 * the tool granularity has a stable key available IN-LOOP — `toolCallId` lives in
 * message content and survives the ModelMessage round-trip (`model-to-ui.ts:255`),
 * unlike message ids which `toUIMessages` re-mints. So tool-compaction state lives in a
 * durable store keyed by toolCallId (`ToolCompactionRepository`, currently
 * `task_tool_compaction`) instead of in-memory Maps that need `serialize()` /
 * `inFlightTurn` to survive a crash or HITL pause.
 *
 * Store + cache are INTERNAL implementation details. Callers see only
 * `compact()` / `findCompactedPart()`. The cache is a pure write-through speedup —
 * the repo is the source of truth, so the cache is disposable and rebuilt on read.
 *
 * `createOnToolExecutionEnd` (bottom of this file) is the eager-write DRIVER of the same
 * compactor: the `onToolExecutionEnd` callback that calls `compact()` when a
 * tool finishes over the size threshold. Mechanism + its tool-finish trigger live together.
 */

import { isToolUIPart, type ToolExecutionEndEvent } from "ai";

import { toolRegistry } from "../tools";
import type { CompactHint } from "../tools";
import { TOOL_PRECOMPACT_THRESHOLD, TOOL_TRUNCATE_BUDGET } from "./config";
import type { ToolPart } from "./tool/build-part";
import { buildCompactedToolPart } from "./tool/build-part";
import type { CompactionDeps } from "./types";
import { estimateTokens, makeCompactContext } from "./utils/messages";
import { stringifyValue } from "./utils/text";

export interface ToolCompactor {
  /**
   * Compact one tool output and store it by `toolCallId`. Returns the compacted part,
   * or `null` if the tool has no registered compactor / compaction produced nothing.
   * Re-compacting the same call overwrites the stored form.
   *
   * `signal` cancels the compaction LLM call — the eager driver runs this in the
   * background (see `createOnToolExecutionEnd`), so a task abort must be able to kill
   * a precompaction still in flight after its tool result already streamed.
   */
  compact(toolCallId: string, rawPart: ToolPart, signal?: AbortSignal): Promise<ToolPart | null>;
  /** Retrieve the stored compacted part for a tool call; `null` if never compacted. */
  findCompactedPart(toolCallId: string): Promise<ToolPart | null>;
}

function toolNameOf(part: ToolPart): string | null {
  const type = (part as { type?: unknown }).type;
  if (typeof type === "string" && type.startsWith("tool-")) return type.slice("tool-".length);
  return null;
}

export function createToolCompactor(deps: CompactionDeps): ToolCompactor {
  const repo = deps.toolCompactionRepo;
  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const log = deps.logger.child({ module: "tool-compactor" });
  // Internal write-through cache (toolCallId → compacted part). Disposable: the repo
  // is the source of truth, so on resume the cache is simply re-warmed via find().
  const cache = new Map<string, ToolPart>();
  const hint: CompactHint = { budget: TOOL_TRUNCATE_BUDGET, level: "truncate" };

  return {
    async compact(toolCallId, rawPart, signal) {
      const toolName = toolNameOf(rawPart);
      if (!toolName) return null;

      // MCP / unregistered tools resolve via getCompactors' Proxy fallback; still-missing → skip.
      const compactor = compactors[toolName];
      if (!compactor) {
        log.info("tool_compactor.skipped_no_compactor", { taskId: deps.taskId, toolCallId, toolName });
        return null;
      }

      const input = (rawPart as { input?: unknown }).input;
      const output = (rawPart as { output?: unknown }).output;
      const rawTokens = estimateTokens({ input, output });

      // Per-call ctx so an abort of THIS compaction doesn't require a shared-ctx
      // mutation; the base ctx stays signal-free and reusable across calls.
      const callCtx = signal ? { ...ctx, abortSignal: signal } : ctx;

      let result;
      try {
        result = await compactor(
          (input ?? {}) as Record<string, unknown>,
          (output ?? {}) as Record<string, unknown>,
          hint,
          callCtx,
        );
      } catch (error) {
        log.warn("tool_compactor.compact_failed", { taskId: deps.taskId, toolCallId, toolName, error });
        return null;
      }
      if (!result) return null;

      // Offload the raw I/O so the compacted placeholder can point at it for recovery.
      // Best-effort: a null ref just means no per-tool recovery hint (degrades gracefully).
      const offloadRef = await deps.toolDataStore.write(toolCallId, stringifyValue({ input, output }));

      const compactedPart = buildCompactedToolPart(rawPart, { ...result, _offloadPath: offloadRef ?? undefined });
      const compactedTokens = estimateTokens({ input: result.input, output: result.output });

      if (repo) {
        try {
          await repo.put(deps.taskId, {
            toolCallId,
            toolName,
            payload: compactedPart,
            rawTokenCount: rawTokens,
            compactedTokenCount: compactedTokens,
            offloadRef,
          });
        } catch (error) {
          log.warn("tool_compactor.store_put_failed", { taskId: deps.taskId, toolCallId, error });
        }
      }
      cache.set(toolCallId, compactedPart);
      log.info("tool_compactor.compacted", {
        taskId: deps.taskId,
        toolCallId,
        toolName,
        rawTokens,
        compactedTokens,
        savedTokens: Math.max(0, rawTokens - compactedTokens),
      });
      return compactedPart;
    },

    async findCompactedPart(toolCallId) {
      const cached = cache.get(toolCallId);
      if (cached) return cached;
      if (!repo) return null;
      const stored = await repo.find(deps.taskId, toolCallId);
      if (!stored) return null;
      const part = stored.payload as ToolPart;
      cache.set(toolCallId, part);
      return part;
    },
  };
}

// ============================================================================
// onToolExecutionEnd hook —— eager-write driver
// ============================================================================

/**
 * Build the `onToolExecutionEnd` callback —— per-tool eager precompaction.
 *
 * Naming mirrors agent-loop's `createOnStepEnd` / `createPrepareStep` (named after the
 * SDK callback slot), NOT after its job.
 *
 * On tool finish, if the output is over the size threshold, fire `toolCompactor.compact()`
 * (cheap model) → write the durable store (by toolCallId) + warm the cache. The next
 * prepareStep's runner reads it back via `findCompactedPart`. Shares ONE `ToolCompactor`
 * instance with the runner (hook writes, runner reads). Engine-agnostic: it only knows
 * the generic `ToolCompactor`, wired beside the other stream callbacks — not via
 * `CompactionEngine`.
 *
 * **Fire-and-forget, NOT awaited.** The SDK awaits `onToolExecutionEnd` before it emits
 * the tool result (execute-tool-call → notify → `await`), so awaiting the compaction LLM
 * here would keep the tool part in `input-available` (UI shimmer stays on) for the whole
 * LLM call. We instead launch compaction in the background and let the callback return
 * immediately, so the tool result streams the moment the tool finishes.
 *
 * Safe to defer because the compacted form is only consumed when the context later exceeds
 * budget (`step-runner` Phase 1), and eviction is oldest-first with recent raw protected —
 * the just-finished (newest) tool is needed many steps later, far longer than the LLM call.
 * If a read still races ahead of a slow compaction, `findCompactedPart` misses and the
 * runner degrades gracefully to raw + oldest-first drop (offloaded, recoverable).
 *
 * `abortSignal` cancels the background compaction on task abort so a canceled task leaves
 * no orphan LLM call running. Missing compactor / empty result are handled inside the
 * compactor (returns null); this only owns the size gate ("big enough to bother").
 */
export function createOnToolExecutionEnd(
  deps: CompactionDeps,
  toolCompactor: ToolCompactor,
  abortSignal?: AbortSignal,
): (event: ToolExecutionEndEvent) => Promise<void> {
  const log = deps.logger.child({ module: "tool-precompact" });

  return async function onToolCallFinish(event) {
    // v7: result vs error is a discriminated union on `toolOutput.type`.
    if (event.toolOutput.type !== "tool-result") return;

    const { toolCallId, toolName, input, output } = event.toolOutput;

    // 体积门槛:小工具不预压(findCompactedPart 自然 miss,runner 用 raw)。
    const tokens = estimateTokens({ input, output });
    if (tokens < TOOL_PRECOMPACT_THRESHOLD) return;

    const stubPart = {
      type: `tool-${toolName}`,
      toolCallId,
      toolName,
      state: "output-available",
      input,
      output,
    } as unknown as ToolPart;
    if (!isToolUIPart(stubPart)) {
      log.debug("tool_precompact.skipped_invalid_part", { toolCallId, toolName });
      return;
    }

    // Background: do NOT await (see doc above). `.catch` keeps a failed compaction /
    // aborted LLM call from surfacing as an unhandled rejection.
    void toolCompactor.compact(toolCallId, stubPart, abortSignal).catch((error) => {
      log.warn("tool_precompact.failed", { taskId: deps.taskId, toolCallId, toolName, tokens, error });
    });
  };
}
