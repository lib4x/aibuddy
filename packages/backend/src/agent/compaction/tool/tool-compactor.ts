/**
 * ToolCompactor —— 工具输出压缩的 durable、store-backed 封装(引擎无关,v1 + v3 共享)。
 *
 * reduction 本体(跑工具自带 compactor → offload → 构造压缩后的 part)是共享核心
 * `createToolPartCompactor` —— 与 v3 的 `shrink` 所跑的完全一致,因为工具输出压缩由 TOOL 定义,
 * 而非 engine。本封装只加持久化:按稳定的 `toolCallId` 存结果,之后取回。它不决定何时
 * compact、也不决定是否应用压缩态 —— 那完全是 caller 的 budget 判断。
 *
 * 为何工具层 CAN 做到 durable + 独立,而 step/turn 压缩不能:
 * 工具粒度有一个 IN-LOOP 可用的稳定 key —— `toolCallId` 存在于 message content 中,
 * 且能在 ModelMessage round-trip 中存活(`model-to-ui.ts:255`),不像 message id 会被
 * `toUIMessages` 重新铸造。所以工具压缩态活在一个按 toolCallId 建键的 durable store
 * (`ToolCompactionRepository`,当前为 `task_tool_compaction`),而非需要 `serialize()` /
 * `inFlightTurn` 才能在崩溃或 HITL 暂停后存活的内存 Map。
 *
 * Store + cache 是内部实现细节。Caller 只看到 `compact()` / `findCompactedPart()`。cache 是纯
 * write-through 加速 —— repo 是 source of truth,故 cache 可丢弃,读时重建。
 *
 * `createOnToolExecutionEnd`(本文件底部)是同一 compactor 的 eager-write DRIVER:即
 * `onToolExecutionEnd` 回调,在工具完成且超体积门槛时调用 `compact()`。机制与其工具完成 trigger
 * 放在一起。两个引擎都经各自 engine 的 `onToolExecutionEnd` 接线它:v1 的 step-runner + v3 的
 * shrink 都经 `findCompactedPart` 读回这里急切写好的压缩态(单一预处理源)。
 */

import { isToolUIPart, type ToolExecutionEndEvent } from "ai";

import { getLogger } from "../../../logger";
import type { StoredToolCompaction, ToolCompactionRepository } from "../../../repositories/tool-compaction-repository";
import { TOOL_PRECOMPACT_THRESHOLD } from "../config";
import type { CompactionDeps } from "../types";
import { estimateTokens } from "../utils/messages";
import type { ToolPart } from "./build-part";
import { createToolPartCompactor } from "./tool-part-compactor";

// 模块级作用域 logger —— 经 ambient `getLogger` 自取,不再从 `deps.logger` 穿线。
const compactorLog = getLogger("tool-compactor");
const precompactLog = getLogger("tool-precompact");

export interface ToolCompactor {
  /**
   * 压缩单个工具输出并按 `toolCallId` 存储。返回压缩后的 part,若工具没有注册 compactor /
   * 压缩没产出任何东西则返回 `null`。对同一 call 重新压缩会覆盖已存的形态。
   *
   * `signal` 取消压缩的 LLM 调用 —— eager driver 在 background 跑它(见
   * `createOnToolExecutionEnd`),故任务 abort 必须能杀掉一个在其工具结果已流出后仍在飞行中的
   * precompaction。
   */
  compact(toolCallId: string, rawPart: ToolPart, signal?: AbortSignal): Promise<ToolPart | null>;
  /**
   * 取回某个工具调用已存的压缩记录(含 part / token 计数 / offloadRef / method);从未压缩过则 `null`。
   * 返回整条 `StoredToolCompaction` 而非仅 part —— v1 step-runner 取 `payload` 换入,v3 shrink 用全字段
   * 建快照(含 `method` 供追踪)。
   */
  findCompactedPart(toolCallId: string): Promise<StoredToolCompaction | null>;
}

export function createToolCompactor(
  deps: CompactionDeps,
  toolCompactionRepo: ToolCompactionRepository | undefined,
): ToolCompactor {
  const repo = toolCompactionRepo;
  // reduction 本体是共享、引擎无关的核心(工具自带 compactor + offload + build)。
  // 本封装只加持久化:durable store + write-through cache。
  const compactPart = createToolPartCompactor(deps);
  // 内部 write-through cache(toolCallId → 压缩记录)。可丢弃:repo 是 source of truth,
  // 故 resume 时 cache 只需经 find() 重新暖起。
  const cache = new Map<string, StoredToolCompaction>();

  return {
    async compact(toolCallId, rawPart, signal) {
      const res = await compactPart(rawPart, signal);
      if (!res) return null;
      const { compactedPart, offloadRef, toolName, method } = res;

      // 对工具 PARTS(带工具外框)计量,与 v3 一致。裸 {input,output} 估算漏掉外框,
      // 会系统性低估该 part。
      const rawTokens = estimateTokens(rawPart);
      const compactedTokens = estimateTokens(compactedPart);

      const entry: StoredToolCompaction = {
        toolCallId,
        toolName,
        payload: compactedPart,
        rawTokens,
        compactedTokens,
        offloadRef,
        method,
      };
      if (repo) {
        try {
          await repo.put(deps.taskId, entry);
        } catch (error) {
          compactorLog.warn("tool_compactor.store_put_failed", { taskId: deps.taskId, toolCallId, error });
        }
      }
      cache.set(toolCallId, entry);
      compactorLog.info("tool_compactor.compacted", {
        taskId: deps.taskId,
        toolCallId,
        toolName,
        method,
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
      cache.set(toolCallId, stored);
      return stored;
    },
  };
}

// ============================================================================
// onToolExecutionEnd hook —— eager-write driver
// ============================================================================

/**
 * 构造 `onToolExecutionEnd` 回调 —— per-tool eager precompaction。
 *
 * 命名对齐 agent-loop 的 `createOnStepEnd` / `createPrepareStep`(按 SDK 回调槽位命名),
 * 而非按其职责命名。
 *
 * 工具完成时,若输出超体积门槛,触发 `toolCompactor.compact()`(廉价模型)→ 写 durable store
 * (按 toolCallId)+ 暖 cache。下一个 prepareStep 的 runner / 下一 turn preflight 的 shrink 经
 * `findCompactedPart` 读回。与它们共享同一个 `ToolCompactor` 实例(hook 写,runner / shrink 读)。
 *
 * **Fire-and-forget,NOT awaited。** SDK 在发出工具结果前会 await `onToolExecutionEnd`
 * (execute-tool-call → notify → `await`),故在此 await 压缩 LLM 会让工具 part 整个 LLM 调用期间
 * 停在 `input-available`(UI shimmer 一直亮)。我们改在 background 启动压缩并让回调立即返回,
 * 使工具结果在工具一完成就流出。
 *
 * 可安全推迟,因为压缩态只在 context 之后超 budget 时才被消费(`step-runner` Phase 1 / shrink),且 eviction
 * 是最老优先、近因 raw 受保护 —— 刚完成(最新)的工具要到许多步之后才用到,远晚于该 LLM 调用。
 * 若某次读仍抢在慢速压缩之前,`findCompactedPart` miss,消费方优雅降级到 raw + 最老优先 drop
 * (已 offload,可恢复)。
 *
 * `abortSignal` 在任务 abort 时取消 background 压缩,使被取消的任务不留下孤儿 LLM 调用。缺 compactor
 * / 空结果由 compactor 内部处理(返回 null);此处只管体积门槛(「大到值得处理」)。
 */
export function createOnToolExecutionEnd(
  deps: CompactionDeps,
  toolCompactor: ToolCompactor,
  abortSignal?: AbortSignal,
): (event: ToolExecutionEndEvent) => Promise<void> {
  return async function onToolCallFinish(event) {
    // v7:result 与 error 是按 `toolOutput.type` 判别的 discriminated union。
    if (event.toolOutput.type !== "tool-result") return;

    const { toolCallId, toolName, input, output } = event.toolOutput;

    // 体积门槛:小工具不预压(findCompactedPart 自然 miss,消费方用 raw)。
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
      precompactLog.debug("tool_precompact.skipped_invalid_part", { toolCallId, toolName });
      return;
    }

    // Background:不要 await(见上方文档)。`.catch` 防止失败的压缩 / 被 abort 的 LLM 调用
    // 冒泡为 unhandled rejection。
    void toolCompactor.compact(toolCallId, stubPart, abortSignal).catch((error) => {
      precompactLog.warn("tool_precompact.failed", { taskId: deps.taskId, toolCallId, toolName, tokens, error });
    });
  };
}
