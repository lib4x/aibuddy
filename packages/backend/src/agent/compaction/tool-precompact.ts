/**
 * Tool 层（Ct）预压缩钩子（experimental_onToolCallFinish 回调工厂）
 *
 * **生产者侧**，与 `tiers/tool.ts`（消费者侧 — compactTools / applyToolRestoration）
 * 配对：本钩子在工具 execute 返回后立即写 `.compact.json` 缓存，下一步 prepareStep
 * 的 compactTools 直接命中、零 LLM 调用。
 *
 * 语义：工具 execute 返回后立即判断 { input, output } 合并 token 体量，
 * 超阈值就**阻塞**调用工具自身的 compact 钩子（便宜模型），结果连同 offload
 * 路径写入 compact cache（键 = toolCallId），SDK 放行下一步。
 *
 * 下一步的 prepareStep → compactTools 对同一 toolCallId 命中缓存直接消费，
 * 不必在主模型关键路径上临时起一次 LLM。
 *
 * 只挂在 startAgentRound 主对话上：task subagent / TeamExecutionService 显式
 * 不做 compaction，不应使用此钩子。
 */

import type { OnToolCallFinishEvent } from "ai";

import { toolRegistry } from "../tools";
import type { CompactHint } from "../tools/types";
import { PRECOMPACT_TRIGGER_TOKENS, TOOL_TRUNCATE_TOKENS } from "./config";
import { offloadToolData, readCompactCache, writeCompactCache } from "./offload";
import type { CompactionDeps } from "./types";
import { estimateTokens, makeCompactContext } from "./utils/messages";

/**
 * 构造 `experimental_onToolCallFinish` 回调用于 Ct 工具预压缩。
 *
 * Factory 形态：compactors 映射 + CompactContext 在闭包构造时固化一次，
 * 避免每次 tool-call 都重建。返回的函数签名即 ToolLoopAgent.stream 的
 * `experimental_onToolCallFinish` 契约。
 *
 * 幂等：同一 toolCallId 若缓存已存在直接短路，支持 checkpoint 重放场景。
 */
export function createOnToolCallFinish(deps: CompactionDeps): (event: OnToolCallFinishEvent) => Promise<void> {
  const compactors = toolRegistry.getCompactors();
  const ctx = makeCompactContext(deps);
  const log = deps.logger;
  // 与 compactTools 的 compact 调用参数严格一致——确保 tool-precompact 写入的缓存
  // 后续被 compactTools 读出时，applyCompactResult 的 byte 行为完全一致。
  const hint: CompactHint = { budget: TOOL_TRUNCATE_TOKENS, level: "truncate" };

  return async function onToolCallFinish(event) {
    if (!event.success) return;

    const { toolCall, output, abortSignal } = event;
    const { toolCallId, toolName, input } = toolCall;

    const tokens = estimateTokens({ input, output });
    if (tokens < PRECOMPACT_TRIGGER_TOKENS) return;

    const cached = await readCompactCache(deps, toolCallId);
    if (cached) return;

    // MCP / 未注册工具：tool-registry 的 getCompactors Proxy 对 `includes("_")`
    // 的名字回退到 mcp compactor。仍拿不到就跳过（工具未定义 compact）。
    const compactor = compactors[toolName];
    if (!compactor) {
      log.debug("tool_precompact.skipped_no_compactor", { toolCallId, toolName, tokens });
      return;
    }

    try {
      const filePath = await offloadToolData(deps, toolCallId, JSON.stringify({ input, output }, null, 2));
      if (!filePath) return;

      // Race on abortSignal——用户取消任务时立即解锁 SDK，不等 compact LLM。
      // compactor 没有 abort 入口，内部 LLM 可能继续跑完，但不再阻塞终止流程。
      const compactResult = await raceAbort(
        Promise.resolve(
          compactor((input ?? {}) as Record<string, unknown>, (output ?? {}) as Record<string, unknown>, hint, ctx),
        ),
        abortSignal,
      );
      if (!compactResult) return;

      await writeCompactCache(deps, toolCallId, { ...compactResult, _offloadPath: filePath });
      log.debug("tool_precompact.warmed", { toolCallId, toolName, tokens });
    } catch (error) {
      log.warn("tool_precompact.failed", { toolCallId, toolName, tokens, error });
    }
  };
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
