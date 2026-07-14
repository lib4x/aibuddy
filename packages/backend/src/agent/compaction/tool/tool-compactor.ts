/**
 * 工具输出压缩 —— 一条流水线,三段(自顶向下):
 *
 *   ① 削减本体 `createToolPartCompactor` —— 纯机制、零策略:查工具注册的 `ToolCompactFn`、跑它、把 raw I/O
 *      offload 出去以备回取、构造压缩后的 part。压缩逻辑归 TOOL(grep/glob 确定性切片、read/write 首尾截断……),
 *      非 engine。是「按工具自身定义压缩单个工具输出」的唯一 SoT。part 不是可压缩工具 part 时返回 null。
 *   ② durable 封装 `createToolCompactor` —— 在 ① 之上加持久化:按稳定的 `toolCallId` 存结果 + write-through
 *      cache + token 计量。不决定何时 compact / 是否套用 —— 那是 caller 的 budget 判断。Store + cache 是内部
 *      细节;caller 只看到 `compact()` / `findCompactedPart()`。cache 可丢弃(repo 是 SoT,读时重建)。
 *   ③ eager 驱动 `createOnToolExecutionEnd` —— `onToolExecutionEnd` 回调,工具完成且超体积门槛时 background 触发 ①→②。
 *
 * 为何工具层 CAN 做到 durable + 独立,而 step/turn 压缩不能:工具粒度有一个 IN-LOOP 可用的稳定 key ——
 * `toolCallId` 存在于 message content 中,且能在 ModelMessage round-trip 中存活(`model-to-ui.ts`),不像 message
 * id 会被 `toUIMessages` 重新铸造。所以工具压缩态活在按 toolCallId 建键的 durable store(`ToolCompactionRepository`,
 * 当前 `task_tool_compaction`),而非需要 `serialize()` / `inFlightTurn` 才能在崩溃或 HITL 暂停后存活的内存 Map。
 *
 * 与 `shrink`(reducer)的关系:shrink **不**跑 ① —— 它经 `findCompactedPart` 读回 ②→durable store 里已由 ③ 急切
 * 写好的**产物**(单一预处理源)。是"reducer 读工具层产物",非共享本函数(① 全程只有 ② 一个调用方)。
 */

import { isToolUIPart, type ToolExecutionEndEvent } from "ai";

import { getLogger } from "../../../logger";
import type { StoredToolCompaction, ToolCompactionRepository } from "../../../repositories/tool-compaction-repository";
import { toolRegistry } from "../../tools";
import { TOOL_PRECOMPACT_THRESHOLD } from "../config";
import type { CompactionDeps } from "../types";
import { createCompactionLlm, estimateTokens } from "../utils/messages";
import { stringifyValue } from "../utils/text";
import { buildCompactedToolPart, buildDroppedToolPart, type ToolPart } from "./build-part";

// 模块级作用域 logger —— 经 ambient `getLogger` 自取,不再从 `deps.logger` 穿线。
const compactionLog = getLogger("tool-compaction"); // ① 削减本体
const compactorLog = getLogger("tool-compactor"); // ② durable 封装
const precompactLog = getLogger("tool-precompact"); // ③ eager 驱动

// ============================================================================
// ① 削减本体 —— 纯机制:查工具 compactor → 跑 → offload → build。唯一调用方是下方的 createToolCompactor(②)。
// ============================================================================

/** `tool-<name>` → `<name>`;dynamic / 非 static part 返回 null(不可 shrink)。 */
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
  const compactors = toolRegistry.getCompactors();

  return async function compactToolPart(part: ToolPart, signal?: AbortSignal): Promise<CompactedTool | null> {
    if (!isToolUIPart(part)) return null;
    const toolName = toolNameOf(part);
    if (!toolName) return null;
    // MCP / 未注册工具经 getCompactors 的 Proxy fallback 解析;仍缺失 → 跳过。
    const compactor = compactors[toolName];
    if (!compactor) return null;

    const input = ("input" in part ? part.input : undefined) as Record<string, unknown> | undefined;
    const output = (part.state === "output-available" ? part.output : undefined) as Record<string, unknown> | undefined;

    // 每次按需绑定 llm,把本次的 signal 闭包进去(eager driver 传入,可杀 in-flight 压缩)。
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
    // 工具声明跳过 → 无削减形态 → reduceToBudget skip(不动它,不再回落 drop)。
    if (result.kind === "skip") return null;

    // 工具**显式声明产物可弃** → **真清理**:换成极简空壳,不 offload、不给恢复指针。裸 I/O 仍在 task_message
    // 供 admin/replay,模型侧彻底消失、无从召回。用于用过即弃、无需找回的工具(如 reflect 的一次性反思)。
    if (result.kind === "drop") {
      const compactedPart = buildDroppedToolPart(part);
      return { compactedPart, toolName, method: "drop" }; // offloadRef 缺省 = 未 offload
    }

    // presence-driven:工具压缩输出已带 `note`(自管恢复,如 view_skill 的重读指针)→ 跳过 offload、
    // 也不让 build-part 再盖一道 read_file note;raw I/O 本就可经该 note 原生重取,offload 是重复存储。
    // 无 `note`(现有多数工具)→ 照旧 offload + build-part 盖 read_file note。
    //
    // ⚠ 契约:`note` 是**保留字段** —— 工具的 `compact()` 输出里出现 `note` 就等于声明"我自管恢复、别 offload"。
    // 不要为其它用途(状态/注解)往压缩输出里塞名为 `note` 的字段:那会静默跳过 offload,raw I/O 变不可恢复。
    const selfRecovers = result.output != null && "note" in result.output;
    const offloadRef = selfRecovers
      ? undefined
      : ((await deps.toolDataStore.write(part.toolCallId, stringifyValue({ input, output }))) ?? undefined);
    const compactedPart = buildCompactedToolPart(part, { ...result, _offloadPath: offloadRef });
    // kind 已收窄为 "trim" | "llm"(skip 与 drop 上面已各自返回),直接作为审计 method。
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
   * 返回整条 `StoredToolCompaction` 而非仅 part —— `shrink` 用全字段建快照(含 `method` 供追踪)。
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

  return {
    async compact(toolCallId, rawPart, signal) {
      const res = await compactPart(rawPart, signal);
      if (!res) return null;
      const { compactedPart, offloadRef, toolName, method } = res;

      // 对工具 PARTS(带工具外框)计量。裸 {input,output} 估算漏掉外框,
      // 会系统性低估该 part。
      const rawTokens = estimateTokens(rawPart);
      const compactedTokens = estimateTokens(compactedPart);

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
// ③ eager 驱动 —— onToolExecutionEnd hook,工具完成时 background 触发 ①→②。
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
