/** 压缩工具输出，按稳定 `toolCallId` 持久化，并在工具完成后预热 cache。 */

import { isToolUIPart, type DynamicToolUIPart, type ToolExecutionEndEvent, type ToolUIPart } from "ai";

import { getLogger } from "@aibuddy/logger";

import type { StoredToolCompaction, ToolCompactionRepository } from "./compaction-repository";
import { TOOL_PRECOMPACT_THRESHOLD } from "./config";
import type { CompactionDeps, ToolCompactedResult } from "./contracts";
import { createCompactionLlm, estimateTokens } from "./utils/messages";
import { stringifyValue } from "./utils/text";

const compactionLog = getLogger("tool-compaction"); // ① 削减本体
const compactorLog = getLogger("tool-compactor"); // ② durable 封装
const precompactLog = getLogger("tool-precompact"); // ③ eager 驱动

/** 写侧与 `view_tool_call` 读侧共享的 offload 路径。 */
export const OFFLOAD_DIR_TOOL = "compacted_outputs";

export const toolOffloadPath = (taskId: string, toolCallId: string): string =>
  `${OFFLOAD_DIR_TOOL}/${taskId}/${toolCallId}.json`;

/** 工具 part(static schema 工具 + dynamic MCP 工具)。 */
export type ToolPart = ToolUIPart | DynamicToolUIPart;

/** ToolCompactedResult + 沙箱 offload 路径(供 buildCompactedToolPart inline 提示 read_file 路径)。 */
type CompactWithPath = ToolCompactedResult & { _offloadPath?: string };

function buildCompactedToolPart(part: ToolPart, cached: CompactWithPath): ToolPart {
  const hasOutput = part.state === "output-available";
  const rawInput = "input" in part ? part.input : undefined;
  const rawOutput = hasOutput ? part.output : undefined;

  const offloadPath = cached._offloadPath;
  const compactedInput = cached.input ?? rawInput;
  const compactedOutput = cached.output
    ? {
        ...cached.output,
        ...(offloadPath && {
          note: `Content compacted to save space. Full data saved to: ${offloadPath}. Use read_file to retrieve if needed.`,
        }),
      }
    : rawOutput;

  return hasOutput
    ? ({ ...part, input: compactedInput, output: compactedOutput } as ToolPart)
    : ({ ...part, input: compactedInput } as ToolPart);
}

/**
 * DROP 落地形态 —— **真清理**。把工具 part 换成一个极简的**合法空壳**:保留调用身份(toolName / toolCallId)以维持
 * tool-call/result 配对,但 input 与 output 内容**全部 elide** 成一句标记。与 `buildCompactedToolPart`(trim/llm 的
 * 削减态,保要点 + offload 可恢复)并列,是 `kind:"drop"` 的落地形态,语义正相反:**不 offload、不给 `view_tool_call`**。
 *
 * drop 是工具**显式声明**"本次产物用过即弃、无需找回"(如 reflect 的一次性反思)。裸内容仍在不可变的 `task_message`
 * 里供 admin / replay,但模型侧彻底消失、也无从召回。保留合法 tool pair(而非物理删除)是刻意的:删掉整个 part 会弄孤
 * signed-reasoning 签名 / tool_result 配对,空壳则结构不变、往返保真。
 */
export function buildDroppedToolPart(part: ToolPart): ToolPart {
  const note = "[discarded to save context — used-up tool output, not retained]";
  return part.state === "output-available"
    ? ({ ...part, input: {}, output: { note } } as ToolPart)
    : ({ ...part, input: {} } as ToolPart);
}

// ============================================================================
// ① 削减本体 —— 纯机制:查工具 compactor → 跑 → offload → build。唯一调用方是下方的 createToolCompactor(②)。
// ============================================================================

/**
 * `tool-<name>` → `<name>`;**故意 static-only** —— dynamic / MCP part 返回 null,不在此预压。
 * 与 `part-message.toolNameOf`(dynamic-aware,压缩各处共用)语义不同:预压刻意只覆盖 static schema 工具。
 */
function toolNameOf(part: ToolPart): string | null {
  const type = (part as { type?: unknown }).type;
  if (typeof type === "string" && type.startsWith("tool-")) return type.slice("tool-".length);
  return null;
}

export interface CompactedTool {
  /** 工具名(按工具 persist 的调用方需要)。 */
  toolName: string;
  /** 压缩手段(trim / llm / drop)—— 取自工具的 `ToolCompactedResult.kind`。透传给快照的 `method` 作审计。 */
  method: "trim" | "llm" | "drop";
  /** 压缩后的工具 part,可直接存储 / project。 */
  compactedPart: ToolPart;
  /** raw I/O offload 到的沙箱路径(供 `read_file` 回取);**缺省 = 未 offload**(drop 真清理 / 工具自恢复 / offload 失败)。 */
  offloadRef?: string;
}

/**
 * 基于 `deps` 构建共享的 tool-part compactor。返回的函数对单个 part 运行工具自身的
 * compactor;`signal` 用于取消(可能走 LLM 的)压缩 —— eager driver(`onToolExecutionEnd`)传入它,
 * 让 task abort 能杀掉 in-flight 的 precompaction。
 */
export function createToolPartCompactor(deps: CompactionDeps) {
  const compactors = deps.toolHooks.getCompactors();

  return async function compactToolPart(part: ToolPart, signal?: AbortSignal): Promise<CompactedTool | null> {
    if (!isToolUIPart(part)) return null;
    const toolName = toolNameOf(part);
    if (!toolName) return null;
    const compactor = compactors[toolName];
    if (!compactor) return null;

    const input = ("input" in part ? part.input : undefined) as Record<string, unknown> | undefined;
    const output = (part.state === "output-available" ? part.output : undefined) as Record<string, unknown> | undefined;

    const llm = createCompactionLlm(deps, signal);
    let result;
    try {
      result = await compactor({ toolName, input: input ?? {}, output: output ?? {}, llm });
    } catch (error) {
      compactionLog.warn("tool_compaction.compact_failed", {
        taskId: deps.taskId,
        toolCallId: part.toolCallId,
        toolName,
        error,
      });
      return null;
    }
    if (result.kind === "skip") return null;

    // 工具**显式声明产物可弃** → **真清理**:换成极简空壳,不 offload、不给恢复指针。裸 I/O 仍在 task_message
    // 供 admin/replay,模型侧彻底消失、无从召回。用于用过即弃、无需找回的工具(如 reflect 的一次性反思)。
    if (result.kind === "drop") {
      const compactedPart = buildDroppedToolPart(part);
      return { compactedPart, toolName, method: "drop" }; // offloadRef 缺省 = 未 offload
    }

    // presence-driven:工具压缩输出已带 `note`(自管恢复,如 view_skill 的重读指针)→ 跳过 offload、
    // 也不再盖一道 read_file note;raw I/O 本就可经该 note 原生重取,offload 是重复存储。
    // 无 `note`(现有多数工具)→ 照旧 offload:把裸 I/O 写到 `toolOffloadPath`(与 view_tool_call 读侧共用同一路径约定),
    // 成功则 offloadRef = 该 path。写失败吞掉(压缩仍完成,只是丢失 raw 回取)。
    //
    // ⚠ 契约:`note` 是**保留字段** —— 工具的 `compact()` 输出里出现 `note` 就等于声明"我自管恢复、别 offload"。
    // 不要为其它用途(状态/注解)往压缩输出里塞名为 `note` 的字段:那会静默跳过 offload,raw I/O 变不可恢复。
    const selfRecovers = result.output != null && "note" in result.output;
    let offloadRef: string | undefined;
    if (!selfRecovers) {
      const path = toolOffloadPath(deps.taskId, part.toolCallId);
      try {
        await deps.storage.write(path, stringifyValue({ input, output }));
        offloadRef = path;
      } catch (error) {
        compactionLog.warn("tool_compaction.offload_write_failed", {
          taskId: deps.taskId,
          toolCallId: part.toolCallId,
          error,
        });
      }
    }
    const compactedPart = buildCompactedToolPart(part, { ...result, _offloadPath: offloadRef });
    return { compactedPart, offloadRef, toolName, method: result.kind };
  };
}

// ============================================================================
// ② durable 封装 —— ① 之上加 store + write-through cache + token 计量。
// ============================================================================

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
   * 返回整条 `StoredToolCompaction` 而非仅 part —— `reduce` 用全字段建快照(含 `method` 供追踪)。
   */
  findCompactedPart(toolCallId: string): Promise<StoredToolCompaction | null>;
}

export function createToolCompactor(
  deps: CompactionDeps,
  toolCompactionRepo: ToolCompactionRepository | undefined,
): ToolCompactor {
  const repo = toolCompactionRepo;
  // ① 削减本体(上方):工具自带 compactor + offload + build。本封装(②)只加持久化:durable store + write-through cache。
  const compactPart = createToolPartCompactor(deps);
  // 内部 write-through cache(toolCallId → 压缩记录)。可丢弃:repo 是 source of truth,
  // 故 resume 时 cache 只需经 find() 重新暖起。
  const cache = new Map<string, StoredToolCompaction>();
  const missing = new Set<string>();

  return {
    async compact(toolCallId, rawPart, signal) {
      const res = await compactPart(rawPart, signal);
      if (!res) return null;
      const { compactedPart, offloadRef, toolName, method } = res;

      const rawTokens = estimateTokens(rawPart);
      const compactedTokens = estimateTokens(compactedPart);

      // 拒绝无收益结果，防止持久 cache 在 replay 时放大上下文。
      if (compactedTokens >= rawTokens) {
        compactorLog.warn("tool_compactor.not_smaller", {
          taskId: deps.taskId,
          toolCallId,
          toolName,
          rawTokens,
          compactedTokens,
        });
        return null;
      }

      const entry: StoredToolCompaction = {
        toolCallId,
        toolName,
        payload: compactedPart,
        rawTokens,
        compactedTokens,
        offloadRef: offloadRef ?? null, // 内存可选 → DB nullable 列(与 mapper 的 `?? null` 一致)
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
      missing.delete(toolCallId);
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
      if (!repo || missing.has(toolCallId)) return null;
      const stored = await repo.find(deps.taskId, toolCallId);
      if (!stored) {
        missing.add(toolCallId);
        return null;
      }
      cache.set(toolCallId, stored);
      return stored;
    },
  };
}

// ============================================================================
// ③ eager 驱动 —— onToolExecutionEnd hook,工具完成时 background 触发 ①→②。
// ============================================================================

/**
 * 构造 `onToolExecutionEnd` 回调 —— per-tool eager precompaction。
 *
 * 命名对齐 agent-loop 的 `createOnStepEnd` / `createPrepareStep`(按 SDK 回调槽位命名),
 * 而非按其职责命名。
 *
 * 工具完成时,若输出超体积门槛,触发 `toolCompactor.compact()`(廉价模型)→ 写 durable store
 * (按 toolCallId)+ 暖 cache。下一个 prepareStep 的 runner / 下一 turn preflight 的 reduce 经
 * `findCompactedPart` 读回。与它们共享同一个 `ToolCompactor` 实例(hook 写,runner / reduce 读)。
 *
 * **Fire-and-forget,NOT awaited。** SDK 在发出工具结果前会 await `onToolExecutionEnd`
 * (execute-tool-call → notify → `await`),故在此 await 压缩 LLM 会让工具 part 整个 LLM 调用期间
 * 停在 `input-available`(UI shimmer 一直亮)。我们改在 background 启动压缩并让回调立即返回,
 * 使工具结果在工具一完成就流出。
 *
 * 可安全推迟,因为压缩态只在 context 之后超 budget 时才被消费(`step-runner` Phase 1 / reduce),且 eviction
 * 是最老优先、近因 raw 受保护 —— 刚完成(最新)的工具要到许多步之后才用到,远晚于该 LLM 调用。
 * 若读发生在预压缩完成前,`findCompactedPart` miss，消费方保留 raw，必要时由 fold 处理。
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
    if (event.toolOutput.type !== "tool-result") return;

    const { toolCallId, toolName, input, output } = event.toolOutput;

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
