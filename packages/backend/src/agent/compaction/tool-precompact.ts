/**
 * Tool 层(C2)预压缩钩子(experimental_onToolCallFinish 回调工厂)。
 *
 * **生产者侧**,与 `tool-compact.ts`(消费者侧 — compactTools / applyToolRestoration)配对:
 * 工具 execute 返回后立即扫体积,超阈值就**阻塞**调用工具自身的 compact 钩子(便宜模型),
 * 结果写两处:
 * - `toolMap.set(toolCallId, compactedPart)` —— **同步,关键路径**,Phase R 数据源
 * - `offloadToolData` —— **异步,旁路**,raw input/output 写沙箱供 agent `read_file` 回溯
 *
 * **SDK 类型签名 caveat**:`experimental_onToolCallFinish` 是 `streamText` / `generateText`
 * 的 callback,**没**列在 `ToolLoopAgent.stream()` / `AgentStreamParameters` 的类型上。
 * 但 `ToolLoopAgent.stream()` 内部 `...options` rest pattern 把额外字段透传给
 * `streamText`(`node_modules/ai/dist/index.mjs:8286-8300`),所以 runtime 行为正确 —— callback
 * **会被** SDK 调用。调用点用 `@ts-expect-error` 显式标注此 SDK 类型漏列 + runtime 透传契约。
 *
 * 由 runAgentLoop 统一挂载,main / subagent / team-member 三家都受益 —— 长 ReAct
 * loop 越长越需要预压缩。
 */

import { isToolUIPart, type DynamicToolUIPart, type OnToolCallFinishEvent, type ToolUIPart } from "ai";

import type { Logger } from "../../logger";
import { toolRegistry } from "../tools";
import type { CompactHint } from "../tools/types";
import { PRECOMPACT_TRIGGER_TOKENS, SUPERSEDED_TOOL_OUTPUT, TOOL_TRUNCATE_TOKENS } from "./config";
import { offloadToolData } from "./offload";
import { buildCompactedToolPart } from "./tool-compact";
import type { CompactionDeps } from "./types";
import { estimateTokens, makeCompactContext } from "./utils/messages";

type ToolPart = ToolUIPart | DynamicToolUIPart;

/**
 * Approximate byte size from token count. Audit-only, not for token math.
 *
 * 用 `tokens * 4` 而不是 `JSON.stringify().length` —— stringify 大对象(50K tool output)
 * 同步阻塞 ~1-5ms,在 hot path 上不优雅。已有 estimateTokens 结果直接换算就够 audit 用。
 */
function approxBytesFromTokens(tokens: number): number {
  return tokens * 4;
}

/**
 * 构造 `experimental_onToolCallFinish` 回调用于 Ct 工具预压缩。
 *
 * Factory 形态:compactors 映射 + CompactContext 在闭包构造时固化一次,
 * 避免每次 tool-call 都重建。返回的函数签名即 streamText / generateText 的
 * `experimental_onToolCallFinish` 契约。
 *
 * `toolMap` 是 stepCompactor 闭包的 Map<toolCallId, ToolPart>,onToolCallFinish 同步写入,
 * 下一 prepareStep 的 Phase R 立即读取。Map 中已存在的 toolCallId 跳过(幂等,
 * 支持 HITL resume 场景 —— inProgressRound seed 已有的 entry 不重压)。
 */
export function createOnToolCallFinish(
  deps: CompactionDeps,
  toolMap: Map<string, unknown>,
): (event: OnToolCallFinishEvent) => Promise<void> {
  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const log = deps.logger;
  // 与 compactTools 的 compact 调用参数严格一致——确保 tool-precompact 写入的 toolMap entry
  // 后续被 Phase R replay 时,buildCompactedToolPart 行为完全一致。
  const hint: CompactHint = { budget: TOOL_TRUNCATE_TOKENS, level: "truncate" };

  return async function onToolCallFinish(event) {
    if (!event.success) return;

    const { toolCall, output, abortSignal } = event;
    const { toolCallId, toolName, input } = toolCall;

    // ─── Tier C1: 资源去重 ────────────────────────────────────
    // 本次调用若有 resourceKey,扫历史 toolMap,同 key 旧 entry 替换为 superseded placeholder。
    // C1 跟 C2(LLM 压缩)独立 —— 无论本 tool 大小都参与历史扫描;只有 C2 看 token 阈值。
    applySupersession(toolMap, toolCallId, toolName, input, deps, log);

    // ─── Tier C2: LLM 预压本 tool(已有逻辑)───────────────────
    const tokens = estimateTokens({ input, output });
    if (tokens < PRECOMPACT_TRIGGER_TOKENS) return;

    // 幂等:已在 toolMap(可能来自 inProgressRound seed 或更早一次预压)→ 跳过
    if (toolMap.has(toolCallId)) return;

    // MCP / 未注册工具:tool-registry 的 getCompactors Proxy 对 `includes("_")`
    // 的名字回退到 mcp compactor。仍拿不到就跳过(工具未定义 compact)。
    const compactor = compactors[toolName];
    if (!compactor) {
      log.debug("tool_precompact.skipped_no_compactor", { toolCallId, toolName, tokens });
      return;
    }

    try {
      const filePath = await offloadToolData(deps, toolCallId, JSON.stringify({ input, output }, null, 2));
      if (!filePath) return;

      // Race on abortSignal——用户取消任务时立即解锁 SDK,不等 compact LLM。
      // compactor 没有 abort 入口,内部 LLM 可能继续跑完,但不再阻塞终止流程。
      const compactResult = await raceAbort(
        Promise.resolve(
          compactor((input ?? {}) as Record<string, unknown>, (output ?? {}) as Record<string, unknown>, hint, ctx),
        ),
        abortSignal,
      );
      if (!compactResult) return;

      // 构造一个"虚拟" ToolPart 用于 buildCompactedToolPart(只需 type/state/toolCallId 字段)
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

      const compactedPart = buildCompactedToolPart(stubPart, { ...compactResult, _offloadPath: filePath });
      toolMap.set(toolCallId, compactedPart);
      log.debug("tool_precompact.warmed", { toolCallId, toolName, tokens });

      // Audit: record ct_llm_precompact production event (fire-and-forget)
      // raw size 用已有的 tokens 近似(× 4),避免在 hot path 上同步 JSON.stringify 大对象。
      // compacted size 内联存 part 较小(< 5K 通常),estimate 用 tokens 反向估算。
      deps.auditService?.recordProduction({
        taskId: deps.taskId,
        productionType: "ct_llm_precompact",
        triggeredBy: "onToolCallFinish",
        toolCallId,
        toolName,
        rawDataRef: { type: "sandbox", path: filePath },
        rawSizeBytes: approxBytesFromTokens(tokens),
        compactedData: compactedPart,
        compactedSizeBytes: null, // 不算 — drizzle 内部会 stringify 入 DB,这里再算一遍冗余
        metadata: { tokens },
      });
    } catch (error) {
      log.warn("tool_precompact.failed", { toolCallId, toolName, tokens, error });
    }
  };
}

/**
 * Tier C1 —— 资源去重:同 round 内对同一 resourceKey 的多次 tool call,旧 raw 被新的取代。
 *
 * 信息**零损失**(旧版本已被新版本完全替代),节省比远高于 LLM 压缩 —— 5K raw → 50B
 * placeholder ≈ 99% 节省。保留原 input 让 LLM 仍能看到"曾经查过什么资源",避免重复查询。
 *
 * 数据源单一权威:stepCompactor.toolMap(内存)。扫一遍 O(N), N 是单 round 内 tool 总数,
 * 实际 < 50,无需反向索引优化。
 *
 * Phase R replay 不需要任何改动 —— `applyToolRestoration` 拿 toolMap 套用,toolMap 里是
 * placeholder 就显示 placeholder,逻辑天然透过。
 */
function applySupersession(
  toolMap: Map<string, unknown>,
  newToolCallId: string,
  newToolName: string,
  newInput: unknown,
  deps: CompactionDeps,
  log: Logger,
): void {
  if (!deps.resourceKeyOf) return;
  const newKey = deps.resourceKeyOf(newToolName, newInput);
  if (newKey == null) return;

  for (const [oldId, oldPart] of toolMap.entries()) {
    if (oldId === newToolCallId) continue;
    const part = oldPart as Partial<ToolPart> & { type?: string; input?: unknown; output?: unknown };

    // 已是 superseded placeholder → 跳过(幂等;避免反复改)
    if (
      typeof part.output === "object" &&
      part.output !== null &&
      (part.output as { superseded?: boolean }).superseded === true
    ) {
      continue;
    }

    // 从 type 解析 toolName。AI SDK ToolUIPart.type 形如 `"tool-{name}"`;
    // DynamicToolUIPart 用 `"dynamic-tool"` —— 后者拿不到 toolName,跳过(MCP 等动态工具自然不参与 C1)。
    if (!part.type?.startsWith("tool-")) continue;
    const oldToolName = part.type.slice("tool-".length);

    const oldKey = deps.resourceKeyOf(oldToolName, part.input);
    if (oldKey !== newKey) continue;

    // 替换 output 为 placeholder,保留 input(LLM 仍知曾经查过什么资源)。
    const compactedPart = { ...part, output: SUPERSEDED_TOOL_OUTPUT };
    toolMap.set(oldId, compactedPart);
    log.info("tool_supersession.applied", {
      oldToolCallId: oldId,
      newToolCallId,
      toolName: oldToolName,
      resourceKey: newKey,
    });

    // Audit: record cd_dedup_supersede production event (fire-and-forget)
    // raw_size_bytes 不算(避免 stringify part.output 同步开销);compactedData 是固定 placeholder
    // 小对象,size_bytes 也可忽略,只记 metadata。
    deps.auditService?.recordProduction({
      taskId: deps.taskId,
      productionType: "cd_dedup_supersede",
      triggeredBy: "onToolCallFinish",
      toolCallId: oldId,
      toolName: oldToolName,
      // 旧 raw 在 onToolCallFinish 之前已落到 sandbox(C2 offload),沙箱路径推断为 {oldId}.json
      rawDataRef: { type: "sandbox", path: `${oldId}.json` },
      rawSizeBytes: null,
      compactedData: SUPERSEDED_TOOL_OUTPUT,
      compactedSizeBytes: null,
      metadata: { resourceKey: newKey, supersededByToolCallId: newToolCallId },
    });
  }
}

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
