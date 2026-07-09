/**
 * v3 的 `shrink` reducer —— `reduceToBudget` 注入、用来削减一个 tool part。
 *
 * **廉价 read-through,不算 LLM。** 削减本体(工具自己的 `compact` hook + offload + build)由
 * `onToolExecutionEnd` 在工具完成时**急切**跑好、写进共享的 `ToolCompactor`(`task_tool_compaction`);
 * 本 reducer 只经 `findCompactedPart(toolCallId)` **读回**那份预处理态,包成 v3 快照。因此 shrink 在 step 与
 * preflight 都可无脑尝试 —— 命中即用(免 turn 中途的同步 LLM),miss(预处理未就绪 / 太小 / 无 compactor)则返回
 * null,`reduceToBudget` 回落到 drop。
 *
 * 与 v1 共读同一份预处理:v1 的 step-runner(`tool/reduce-budget` 的 Leg 1 swap)也经 `findCompactedPart`
 * 读它。削减原语(`createToolPartCompactor`)是两引擎共享的 SoT,只算一次(在 `onToolExecutionEnd` 内)。
 *
 * ⚠ 命名分层(有意为之):**shrink**(本文件 / reducer 层)= "把一个 part 变小但保留它",与 `drop`/`summarize`
 * 并列;**compact**(工具层 hook)= "工具定义自己的输出怎么压"。shrink **复用**那份预处理,是"reducer 读工具层
 * 产物"的关系,不重算。
 */

import { isToolUIPart } from "ai";

import type { ToolPart } from "../tool/build-part";
import type { ToolCompactor } from "../tool/tool-compactor";
import { estimateTokens } from "../utils/messages";
import type { UIPart } from "./part-message";
import type { ReduceDeps } from "./reducers";

/**
 * 搭 `ToolCompactor` 的 `shrink` reducer。当 part 不是静态 tool part、或没有预处理好的压缩态可读时返回 null
 * (→ `reduceToBudget` 改为 drop)。
 */
export function createToolShrinker(toolCompactor: ToolCompactor): ReduceDeps["shrink"] {
  return async (pm) => {
    // 只有 tool part 能 shrink;否则 reduceToBudget drop
    if (pm.address.by !== "tool") return null;
    const part = pm.part;
    if (!isToolUIPart(part)) return null;

    // 读回 onToolExecutionEnd 急切写好的压缩态;miss → null → 回落 drop。绝不在此同步算 LLM。
    const stored = await toolCompactor.findCompactedPart(part.toolCallId);
    if (!stored) return null;

    const compactedPart = stored.payload as ToolPart;
    // reducedTokens 用预处理时量好的 compactedTokens;缺(旧行 / 未量)则现估压缩后的 PART(含 tool 框架,
    // 与 `pm.tokens` 同种度量)。
    const reducedTokens = stored.compactedTokens ?? estimateTokens(compactedPart);

    return {
      part: compactedPart as UIPart,
      snapshot: {
        kind: "part",
        // 工具实际用了哪种压缩策略(trim / llm),供审计;预处理记录带则透传,旧行 / 缺省默认 trim。
        method: stored.method ?? "trim",
        part: compactedPart as UIPart,
        rawTokens: pm.tokens,
        reducedTokens,
        ...(stored.offloadRef ? { offloadRef: stored.offloadRef } : {}),
      },
    };
  };
}
