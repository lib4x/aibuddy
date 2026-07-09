/**
 * User-input 超大粘贴文本转沙箱文件 —— **engine-agnostic**(rolling / segmented 共用),
 * `buildTurnInput` 起手预检。
 *
 * 场景:用户一次粘贴百万级字符(日志、代码库 dump、文档)作为新 prompt。该 tail 不在
 * 任何 turn 内,Turn summary / segmented 压缩都作用不到,直接送 LLM 必穿顶。处理:把
 * 单条超阈值 text part 写入沙箱文件、替换为 read_file 占位符,模型按需取回。
 *
 * 作用单位是"单条 text part",不是"整段 tail":单 part 不超阈值不动(避免打碎用户的多
 * 条小消息),写入失败保留原文(让后续 tier 仍有机会)。
 *
 * 历史:本模块曾还有 turn-level offload(`conversation_history/{taskId}.md`)与
 * tool-level offload(`{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`),均已删除 ——
 *   - Turn 压缩是降噪不是存档:summary 写完 LLM 不回头找 raw,6 类回顾场景都靠结构化
 *     字段覆盖;raw turn 的家在 DB `task_message`(操作员调试用),不需沙箱镜像。
 *   - Tool 压缩 raw 改走 `ToolDataStore` 接口(`deps.toolDataStore.write`)。
 * 只有 user-input 这条特殊路径(跟 tool I/O 无关)保留沙箱直存。
 */

import { settleAll, type AppMessage } from "@zapvol/common";

import { getLogger } from "../../../logger";
import { OFFLOAD_DIR_TOOL } from "../data-store";
import type { CompactionDeps } from "../types";
import { estimateTokens } from "../utils/messages";

const log = getLogger("compaction-user-input");

/** 单条 user-input 落盘的墙钟上限 —— 非常规延迟界,是"沙箱写卡死"的兜底:超时则该 part 保留原文,
 *  不拖住整个 prepareStep。给宽松值:百万级粘贴写远端沙箱本就可能耗数秒。 */
const OFFLOAD_WRITE_TIMEOUT_MS = 15_000;

/**
 * 扫描 tail,把单条超过 `tailBudget` 的 user text part 写入沙箱、替换为占位符。
 */
export async function offloadHugeUserTexts(
  tail: AppMessage[],
  deps: CompactionDeps,
  tailBudget: number,
): Promise<AppMessage[]> {
  if (tail.length === 0) return tail;
  if (estimateTokens(tail) <= tailBudget) return tail;

  const result: AppMessage[] = [];

  for (const msg of tail) {
    if (msg.role !== "user" || !Array.isArray(msg.parts)) {
      result.push(msg);
      continue;
    }

    // settleAll 而非 Promise.all:每项自带 per-item timeout。`offloadUserInput` 已 try/catch 写错误,
    // 但 try/catch 救不了沙箱写**卡死**(远端沙箱网络挂起)—— 那会无限拖住整个 prepareStep。
    // 超时 → SafeResult.ok=false → 回落原 part(与"落盘失败保留原文"同等降级,best-effort 语义天然契合)。
    const settled = await settleAll(
      msg.parts.map(async (part, partIdx) => {
        if (part.type !== "text") return part;
        const tokens = estimateTokens(part.text);
        if (tokens <= tailBudget) return part;

        const partKey = `${msg.id}-${partIdx}`;
        const filePath = await offloadUserInput(deps, partKey, part.text);
        if (!filePath) return part; // 落盘失败:保留原文,不中断

        log.info("compaction.tail_text_offloaded", {
          taskId: deps.taskId,
          partKey,
          tokens,
          tailCeiling: tailBudget,
          filePath,
        });
        return {
          type: "text" as const,
          text: `[User input offloaded to sandbox file due to size (~${tokens} tokens). Read via: read_file path="${filePath}"]`,
        };
      }),
      { timeout: OFFLOAD_WRITE_TIMEOUT_MS },
    );

    // ok=false(超时/异常)→ 回落原 part;引用不同即视为已改写。
    const newParts = settled.map((r, i) => (r.ok ? r.value : msg.parts[i]));
    const changed = newParts.some((p, i) => p !== msg.parts[i]);
    result.push(changed ? ({ ...msg, parts: newParts } as AppMessage) : msg);
  }

  return result;
}

/**
 * 将单条超大用户输入 text part 写入沙箱文件,返回绝对路径。
 *
 * 文件名包含 `partKey`(消息 id + part 索引)以避免同一 tail 多条超大 part 冲突。
 *
 * @returns 写入成功时返回绝对路径,失败返回 null
 */
async function offloadUserInput(deps: CompactionDeps, partKey: string, text: string): Promise<string | null> {
  try {
    const absolutePath = `${OFFLOAD_DIR_TOOL}/${deps.taskId}/user-input-${partKey}.txt`;
    await deps.storage.write(absolutePath, text);
    return absolutePath;
  } catch (error) {
    log.warn("offload.user_input_failed", { taskId: deps.taskId, partKey, error });
    return null;
  }
}
