/**
 * 顶层 batch drop —— tool compact + turn replace 都不够、临 context overflow 前的最后一道护栏。
 *
 * 两档行为(由 `opts.protectedRecentN` 控制):
 * - `undefined`(默认 / path)→ 单档 drop:候选取全部 refs(oldest-first),
 * drop 直到 tokens ≤ trigger 或候选耗尽。沿用旧行为。
 * - `n > 0`(decision-log path)→ 两档 drop(Phase 5a + 5b):
 * 5a) 候选 = refs.slice(0, length - n)(排除最后 N)→ drop 直到 ≤ trigger
 * 5b) 仍超 → 候选 = refs.slice(length - n)(最后 N) → 击穿保护(last resort)
 *
 * 与 `compactTools` 的差异:无 LLM 调用(固定 placeholder)+ 停止条件用 trigger
 * (drop 是底线,到 trigger 即放行,不强求 stop)+ 不依赖 ToolCompactFn 注册
 * (未注册也成候选)+ 写 `state.appliedByCallId`(下次 replay 直接套用)。
 *
 * Drop 是预算红线触发,**直接写 applied 而非 pending** —— 已无回旋余地,必须立即套用。
 * 候选集排除 applied + pending 两个 Map(已在 pending 的还有机会走 Phase 1.5 promote,
 * 这里 drop 跳过它们;若 Phase 1.5 已 promote 完 pending 仍超 trigger 才到 drop)。
 */

import type { UIMessage } from "ai";

import type { CompactionPhase } from "@zapvol/common";

import type { CompactionDeps, ToolPrecompactState } from "../types";
import { recordCompactionAudit } from "../utils/audit";
import type { ToolPart } from "./build-part";
import {
  applyPartReplacements,
  collectToolPartRefs,
  excludeLastN,
  extractToolName,
  measurePartSize,
  refKey,
  type ToolPartRef,
} from "./candidates";

export interface DropToolsOptions {
  /**
   * step-level 保护:从 refs 末尾保留 N 个 tool 不进 Phase 5a 候选。
   * Phase 5a 用尽仍超 trigger → Phase 5b 击穿保护(last resort,带 warn + audit)。
   *
   * 不传 / 0 → 行为(单档 drop,无保护切分)。
   */
  protectedRecentN?: number;
}

export async function dropTools(
  messages: UIMessage[],
  deps: CompactionDeps,
  state: ToolPrecompactState,
  currentTokens: number,
  trigger: number,
  opts: DropToolsOptions = {},
): Promise<{
  result: UIMessage[];
  tokensAfter: number;
  droppedCount: number;
  /** Which toolCallIds were dropped this call. Audit-only consumers in step-runner. */
  droppedToolCallIds: string[];
  /** True if Phase 5b breach fired (protected tools were dropped). signal. */
  breached: boolean;
}> {
  const refs = collectToolPartRefs(messages, state.appliedByCallId);
  if (refs.length === 0)
    return { result: messages, tokensAfter: currentTokens, droppedCount: 0, droppedToolCallIds: [], breached: false };

  const log = deps.logger.child({ module: "tool-drop" });
  const replacements = new Map<string, ToolPart>();
  let tokens = currentTokens;
  let droppedCount = 0;
  const droppedToolCallIds: string[] = [];

  // ─── Phase 5a: drop unprotected ───────────────────────────────────────
  const protectedN = opts.protectedRecentN ?? 0;
  const phase5aRefs = excludeLastN(refs, protectedN);
  await runDropPass({
    refs: phase5aRefs,
    messages,
    deps,
    state,
    replacements,
    droppedToolCallIds,
    phase: protectedN > 0 ? "phase5a_drop" : "phase5a_drop",
    onDrop: (reduction) => {
      tokens -= reduction;
      droppedCount += 1;
    },
    shouldStop: () => tokens <= trigger,
  });

  // ─── Phase 5b: breach protected (only if 5a insufficient) ─────────────
  let breached = false;
  if (protectedN > 0 && tokens > trigger) {
    const phase5bRefs = refs.slice(refs.length - protectedN);
    log.warn("compaction.tools_breach_start", {
      taskId: deps.taskId,
      protectedN,
      tokensAfter5a: tokens,
      trigger,
      breachableCount: phase5bRefs.length,
    });
    await runDropPass({
      refs: phase5bRefs,
      messages,
      deps,
      state,
      replacements,
      droppedToolCallIds,
      phase: "phase5b_breach",
      onDrop: (reduction) => {
        tokens -= reduction;
        droppedCount += 1;
        breached = true;
      },
      shouldStop: () => tokens <= trigger,
    });
  }

  if (replacements.size === 0)
    return { result: messages, tokensAfter: tokens, droppedCount: 0, droppedToolCallIds: [], breached: false };

  log.info("compaction.tools_dropped", {
    taskId: deps.taskId,
    droppedCount,
    tokensBefore: currentTokens,
    tokensAfter: tokens,
    reduction: currentTokens - tokens,
    breached,
  });

  return {
    result: applyPartReplacements(messages, replacements),
    tokensAfter: tokens,
    droppedCount,
    droppedToolCallIds,
    breached,
  };
}

// ============================================================================
// Internal — one pass of dropping, parameterised by phase + candidate set.
// ============================================================================

interface DropPassParams {
  refs: ToolPartRef[];
  messages: UIMessage[];
  deps: CompactionDeps;
  state: ToolPrecompactState;
  replacements: Map<string, ToolPart>;
  droppedToolCallIds: string[];
  phase: CompactionPhase;
  onDrop: (tokenReduction: number) => void;
  shouldStop: () => boolean;
}

async function runDropPass(params: DropPassParams): Promise<void> {
  const { refs, messages, deps, state, replacements, droppedToolCallIds, phase, onDrop, shouldStop } = params;
  for (const ref of refs) {
    if (shouldStop()) break;

    const part = messages[ref.msgIdx].parts[ref.partIdx] as ToolPart;
    const sizeBefore = measurePartSize(part);

    // best-effort 落盘原数据;失败 → placeholder 没有恢复路径但不阻断 drop
    const hasOutput = part.state === "output-available";
    const rawInput = "input" in part ? part.input : undefined;
    const rawOutput = hasOutput ? part.output : undefined;
    let offloadRef: string | null = null;
    try {
      offloadRef = await deps.toolDataStore.write(
        part.toolCallId,
        JSON.stringify({ input: rawInput, output: rawOutput }, null, 2),
      );
    } catch (error) {
      // Storage failure must NOT block compaction — the prompt is already at
      // ceiling. We drop the tool data and lose the offload-recovery path,
      // but the agent stays alive.
      deps.logger.warn("compaction.offload_write_failed", {
        taskId: deps.taskId,
        toolCallId: part.toolCallId,
        phase,
        error,
      });
    }

    const entry = makeDropToolCacheEntry(part.toolCallId, offloadRef);
    const compactedPart: ToolPart = hasOutput
      ? ({ ...part, input: entry.input, output: entry.output } as ToolPart)
      : ({ ...part, input: entry.input } as ToolPart);
    const sizeAfter = measurePartSize(compactedPart);
    const tokenReduction = Math.max(0, Math.floor((sizeBefore - sizeAfter) / 4));

    replacements.set(refKey(ref), compactedPart);
    state.appliedByCallId.set(part.toolCallId, compactedPart);
    state.pendingByCallId.delete(part.toolCallId);
    state.savedTokens += tokenReduction;
    onDrop(tokenReduction);
    droppedToolCallIds.push(part.toolCallId);

    await recordCompactionAudit(deps, {
      toolCallId: part.toolCallId,
      toolName: extractToolName(part),
      assistantId: null, // drop happens mid-turn; no completed turn id yet
      phase,
      rawTokenCount: Math.floor(sizeBefore / 4),
      compactedTokenCount: Math.floor(sizeAfter / 4),
      offloadRef,
    });
  }
}

/**
 * 工具部件 drop 缓存条目。占位 ~150-200 tokens,节省比 > 90%。
 * 形态同 LLM 生成的 compact result,直接 set 进 toolCompactions;下次 replay byte-identical 套用。
 */
export function makeDropToolCacheEntry(
  toolCallId: string,
  offloadPath: string | null,
): { input: Record<string, unknown>; output: Record<string, unknown>; _offloadPath?: string } {
  const recovery = offloadPath
    ? `Use read_file("${offloadPath}") to retrieve original tool data if needed.`
    : `Original tool data unavailable (offload write failed).`;

  return {
    // input 也压缩(大 input 如 100KB content 也占 budget)
    input: {
      _truncated: true,
      _summary: `[INPUT TRUNCATED] Original input dropped by drop fallback. ${recovery}`,
    },
    output: {
      _dropped: true,
      _summary:
        `[TOOL OUTPUT DROPPED] toolCallId=${toolCallId}. Context budget exceeded; ` +
        `dropped by drop fallback. ${recovery}`,
    },
    ...(offloadPath ? { _offloadPath: offloadPath } : {}),
  };
}
