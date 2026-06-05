/**
 * Tool 层预压缩钩子(experimental_onToolCallFinish 回调工厂)—— **Eager Compute,Lazy Apply** 阶段。
 *
 * **生产者侧**,与 `tool-compact.ts`(消费者侧 — compactTools)和 `runner.ts`(Phase 1.5 promote)配对:
 * 工具 execute 返回后立即扫体积,超阈值就**阻塞**调用工具自身的 compact 钩子(便宜模型),
 * 结果写 `pendingByCallId.set(toolCallId, compactedPart)`:
 *
 * - **不 offload raw**(过去版本会立即写沙箱)—— 真正决定要套用 compacted 形态是
 * Phase 1.5 `promotePending`(currentTokens > stop 时)。届时才调 toolDataStore.write
 * 落 raw + 把 entry 从 pendingByCallId 移到 appliedByCallId。
 * - **不入 prefix** —— pending 阶段 model 看的还是 raw,直到 Phase 1.5 promote。
 * - **保留预计算价值** —— 便宜模型 LLM 调用已经发生在 tool execute 间隙(latency hiding);
 * 若后续真要套用,promote 是零额外 LLM 成本。
 *
 * 信息保留原则:"近期信息更宝贵,除非必要不压缩"。预压算便宜账,套用算贵账(永久信息损失)—— 拆开。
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

import type { Logger } from "../../../logger";
import { toolRegistry } from "../../tools";
import type { CompactHint } from "../../tools/types";
import { SUPERSEDED_PLACEHOLDER, TOOL_PRECOMPACT_THRESHOLD, TOOL_TRUNCATE_BUDGET } from "../config";
import type { CompactionDeps } from "../types";
import { recordCompactionAudit } from "../utils/audit";
import { estimateTokens, makeCompactContext } from "../utils/messages";
import { buildCompactedToolPart } from "./build-part";

type ToolPart = ToolUIPart | DynamicToolUIPart;

/**
 * 构造 `experimental_onToolCallFinish` 回调用于 per-tool 预压缩(Eager Compute 阶段)。
 *
 * Factory 形态:compactors 映射 + CompactContext 在闭包构造时固化一次,
 * 避免每次 tool-call 都重建。返回的函数签名即 streamText / generateText 的
 * `experimental_onToolCallFinish` 契约。
 *
 * `pendingByCallId` 是 stepCompactor 闭包的 Map<toolCallId, ToolPart>,onToolCallFinish 同步写入。
 * Phase 1.5 promotePending 在预算超 stop 时按 insertion order 增量提升到 appliedByCallId(此时
 * 才调 toolDataStore.write offload raw)。Map 中已存在的 toolCallId 跳过(幂等)。
 *
 * **不写 _offloadPath**:offload 推迟到 promote 时由 promotePending 调用 toolDataStore.write 完成。
 * 这里的 compactedPart 临时缺 _offloadPath 字段 —— promotePending 升级时会重建 compactedPart
 * 注入 ref 后再写 appliedByCallId,所以 pending 形态的 _offloadPath 缺失不暴露给 model。
 *
 * **dedupe(supersession)逻辑不变**:仍扫 pendingByCallId 历史,同 resourceKey 旧 entry
 * 替换为 superseded placeholder。supersession 替换发生在 pending 阶段,被 promote 升级时
 * 会带着 superseded 形态进 applied。
 */
export function createToolPrecompactHook(
  deps: CompactionDeps,
  pendingByCallId: Map<string, unknown>,
  /**
   * 已 applied 的 toolCallId 集合(只读)。
   * - 幂等检查:applied 已有的 toolCallId 不重复预压(HITL resume 场景:seed 进 applied)
   * - dedupe 同时扫 pending 和 applied,旧 entry 在两边都可能。
   */
  appliedByCallId: ReadonlyMap<string, unknown>,
): (event: OnToolCallFinishEvent) => Promise<void> {
  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const log = deps.logger;
  // 与 compactTools 的 compact 调用参数严格一致——确保 tool-precompact 写入的 pending entry
  // 后续被 promote 时,buildCompactedToolPart 行为完全一致。
  const hint: CompactHint = { budget: TOOL_TRUNCATE_BUDGET, level: "truncate" };

  return async function onToolCallFinish(event) {
    if (!event.success) return;

    const { toolCall, output, abortSignal } = event;
    const { toolCallId, toolName, input } = toolCall;

    // ─── dedupe: 资源去重 ────────────────────────────────────
    // 本次调用若有 resourceKey,扫 pending + applied 历史,同 key 旧 entry 替换为 superseded placeholder。
    // dedupe 跟 LLM 预压独立 —— 无论本 tool 大小都参与历史扫描;只有 LLM 预压看 token 阈值。
    await applySupersession(pendingByCallId, appliedByCallId, toolCallId, toolName, input, deps, log);

    // ─── per-tool LLM 预压───────────────────
    const tokens = estimateTokens({ input, output });
    if (tokens < TOOL_PRECOMPACT_THRESHOLD) return;

    // 幂等:已在 pending 或 applied 都跳过(HITL resume 后 applied 含 seed,pending 是本次内存)
    if (pendingByCallId.has(toolCallId) || appliedByCallId.has(toolCallId)) return;

    // MCP / 未注册工具:tool-registry 的 getCompactors Proxy 对 `includes("_")`
    // 的名字回退到 mcp compactor。仍拿不到就跳过(工具未定义 compact)。
    const compactor = compactors[toolName];
    if (!compactor) {
      log.debug("tool_precompact.skipped_no_compactor", { toolCallId, toolName, tokens });
      return;
    }

    try {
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

      // **不**传 _offloadPath —— offload 推迟到 promote。pending 形态的 compactedPart 暂缺
      // recovery 字段;promote 时由 promotePending 调 buildCompactedToolPart 重建注入 ref。
      const compactedPart = buildCompactedToolPart(stubPart, compactResult);
      pendingByCallId.set(toolCallId, compactedPart);
      log.debug("tool_precompact.warmed_pending", { toolCallId, toolName, tokens });
    } catch (error) {
      log.warn("tool_precompact.failed", { toolCallId, toolName, tokens, error });
    }
  };
}

/**
 * dedupe —— 资源去重:同 turn 内对同一 resourceKey 的多次 tool call,旧 raw 被新的取代。
 *
 * 信息**零损失**(旧版本已被新版本完全替代),节省比远高于 LLM 压缩 —— 5K raw → 50B
 * placeholder ≈ 99% 节省。保留原 input 让 LLM 仍能看到"曾经查过什么资源",避免重复查询。
 *
 * 数据源:扫 pendingByCallId + appliedByCallId 两个 Map 找历史 entry。supersession 写回:
 * - 旧 entry 原本在 pending → 改写 pending(promote 时带 superseded 形态进 applied)
 * - 旧 entry 原本在 applied → 改写 applied(Phase 1 replay 立即生效;cache breakpoint 移位但
 * supersession 一般触发于资源刷新场景,该轮 cache 已经因为新 entry 上来要刷新)
 *
 * Phase R replay 不需要任何改动 —— `restoreFromMap` 拿 appliedByCallId 套用,逻辑天然透过。
 */
async function applySupersession(
  pendingByCallId: Map<string, unknown>,
  appliedByCallId: ReadonlyMap<string, unknown>,
  newToolCallId: string,
  newToolName: string,
  newInput: unknown,
  deps: CompactionDeps,
  log: Logger,
): Promise<void> {
  if (!deps.resourceKeyOf) return;
  const newKey = deps.resourceKeyOf(newToolName, newInput);
  if (newKey == null) return;

  // 扫两个 Map(applied 在 prefix 里,改它会触发下一步 cache miss;pending 改了无 prefix 影响)
  const writableApplied = appliedByCallId as Map<string, unknown>;
  const sources: Array<[Map<string, unknown>, ReadonlyMap<string, unknown>, string]> = [
    [pendingByCallId, pendingByCallId, "pending"],
    [writableApplied, appliedByCallId, "applied"],
  ];

  for (const [writableMap, readableMap, label] of sources) {
    for (const [oldId, oldPart] of readableMap.entries()) {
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
      // DynamicToolUIPart 用 `"dynamic-tool"` —— 后者拿不到 toolName,跳过(MCP 等动态工具自然不参与 dedupe)。
      if (!part.type?.startsWith("tool-")) continue;
      const oldToolName = part.type.slice("tool-".length);

      const oldKey = deps.resourceKeyOf(oldToolName, part.input);
      if (oldKey !== newKey) continue;

      // 替换 output 为 placeholder,保留 input(LLM 仍知曾经查过什么资源)。
      // 保留原 output 的 `_compacted` 恢复提示(指向沙箱 offload path)—— 大多数场景
      // 模型按"see most recent call below"读新版即可,但极端调试场景(operator 想看 OLD 原始
      // 内容)仍可 read_file 回取。如果原 output 没有 _compacted(pending 阶段就是这样),
      // 这里也优雅退化。
      const oldOutput = part.output;
      const preservedRecovery: Record<string, unknown> = {};
      if (oldOutput && typeof oldOutput === "object" && "_compacted" in oldOutput) {
        const hint = (oldOutput as { _compacted?: unknown })._compacted;
        // 严格只保留 string 类型 —— `_compacted` 设计上是 "Full data saved to: ... read_file"
        // 文案,允许 null / 数字 / 布尔等其他类型渗透会让 placeholder 包含奇怪值。
        if (typeof hint === "string") preservedRecovery._compacted = hint;
      }
      const newOutput = { ...SUPERSEDED_PLACEHOLDER, ...preservedRecovery };
      const compactedPart = { ...part, output: newOutput };
      writableMap.set(oldId, compactedPart);
      log.info("tool_supersession.applied", {
        oldToolCallId: oldId,
        newToolCallId,
        toolName: oldToolName,
        resourceKey: newKey,
        layer: label,
      });

      // compaction audit — awaited so process shutdown after a supersession doesn't
      // drop the audit row. recordCompactionAudit swallows its own DB errors
      // so this can't throw out of the loop.
      await recordCompactionAudit(deps, {
        toolCallId: oldId,
        toolName: oldToolName,
        assistantId: null,
        phase: "supersession",
        offloadRef: null,
      });
    }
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
