/**
 * ToolCompactor — independent, store-backed tool-output compaction.
 *
 * Pure MECHANISM, zero policy. It knows HOW to compact one tool output and HOW to
 * retrieve a previously compacted one, keyed by the stable `toolCallId`. It does NOT
 * decide WHEN to compact or WHETHER to apply a compacted form — that is entirely the
 * caller's budget judgment. There is no S_{n-5} protection, no escalation ladder, and
 * no agent-loop lifecycle coupling in here.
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
 * `createOnToolCallFinish` (bottom of this file) is the eager-write DRIVER of the same
 * compactor: the `experimental_onToolCallFinish` callback that calls `compact()` when a
 * tool finishes over the size threshold. Mechanism + its tool-finish trigger live together.
 *
 * See `.claude/design/compaction-v6-rolling.md`.
 */

import { isToolUIPart, type OnToolCallFinishEvent } from "ai";

import { toolRegistry } from "../tools";
import type { CompactHint } from "../tools/types";
import type { ToolPart } from "./v1/tool/build-part";
import { buildCompactedToolPart } from "./v1/tool/build-part";
import { TOOL_PRECOMPACT_THRESHOLD, TOOL_PRECOMPACT_THRESHOLD_DEFAULT, TOOL_TRUNCATE_BUDGET } from "./v1/config";
import { estimateTokens, makeCompactContext } from "./utils/messages";
import type { CompactionDeps } from "./types";

export interface ToolCompactor {
  /**
   * Compact one tool output and store it by `toolCallId`. Returns the compacted part,
   * or `null` if the tool has no registered compactor / compaction produced nothing.
   * Re-compacting the same call overwrites the stored form.
   */
  compact(toolCallId: string, rawPart: ToolPart): Promise<ToolPart | null>;
  /** Retrieve the stored compacted part for a tool call; `null` if never compacted. */
  findCompactedPart(toolCallId: string): Promise<ToolPart | null>;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return "[unserializable]";
  }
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
    async compact(toolCallId, rawPart) {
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

      let result;
      try {
        result = await compactor(
          (input ?? {}) as Record<string, unknown>,
          (output ?? {}) as Record<string, unknown>,
          hint,
          ctx,
        );
      } catch (error) {
        log.warn("tool_compactor.compact_failed", { taskId: deps.taskId, toolCallId, toolName, error });
        return null;
      }
      if (!result) return null;

      // Offload the raw I/O so the compacted placeholder can point at it for recovery.
      // Best-effort: a null ref just means no per-tool recovery hint (degrades gracefully).
      const offloadRef = await deps.toolDataStore.write(toolCallId, safeStringify({ input, output }));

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
// experimental_onToolCallFinish hook —— eager-write driver
// ============================================================================

/** Loud-once guard for a left-on precompact-threshold test override. */
let warnedPrecompactOverride = false;

/**
 * Build the `experimental_onToolCallFinish` callback —— per-tool eager precompaction.
 *
 * Naming mirrors agent-loop's `createOnStepFinish` / `createPrepareStep` (named after the
 * SDK callback slot, `experimental_` prefix dropped), NOT after its job.
 *
 * On tool finish, if the output is over the size threshold, call `toolCompactor.compact()`
 * (cheap model) → write the durable store (by toolCallId) + warm the cache. The next
 * prepareStep's runner reads it back via `findCompactedPart`. Shares ONE `ToolCompactor`
 * instance with the runner (hook writes, runner reads). Engine-agnostic: it only knows
 * the generic `ToolCompactor`, wired beside the other stream callbacks — not via
 * `CompactionEngine`.
 *
 * Missing compactor / empty result are handled inside the compactor (returns null); this
 * only owns the size gate ("big enough to bother") + abort unlock.
 *
 * **SDK type caveat**: `experimental_onToolCallFinish` isn't on `ToolLoopAgent.stream()`'s
 * type, but the internal `...options` rest forwards it to streamText — runtime is correct;
 * the call site uses `@ts-expect-error`.
 */
export function createOnToolCallFinish(
  deps: CompactionDeps,
  toolCompactor: ToolCompactor,
): (event: OnToolCallFinishEvent) => Promise<void> {
  const log = deps.logger.child({ module: "tool-precompact" });

  if (TOOL_PRECOMPACT_THRESHOLD !== TOOL_PRECOMPACT_THRESHOLD_DEFAULT && !warnedPrecompactOverride) {
    warnedPrecompactOverride = true;
    log.warn("tool_precompact.test_threshold_override_active", {
      threshold: TOOL_PRECOMPACT_THRESHOLD,
      default: TOOL_PRECOMPACT_THRESHOLD_DEFAULT,
    });
  }

  return async function onToolCallFinish(event) {
    if (!event.success) return;

    const { toolCall, output, abortSignal } = event;
    const { toolCallId, toolName, input } = toolCall;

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

    try {
      // Race on abortSignal —— 用户取消任务时立即解锁 SDK,不等 compact LLM。
      await raceAbort(toolCompactor.compact(toolCallId, stubPart), abortSignal);
    } catch (error) {
      log.warn("tool_precompact.failed", { taskId: deps.taskId, toolCallId, toolName, tokens, error });
    }
  };
}

/** Resolve undefined on abort so a cancelled task doesn't wait on the compact LLM. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal | undefined): Promise<T | undefined> {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const onAbort = () => resolve(undefined);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}
