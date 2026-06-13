/**
 * 超大 user text part 转沙箱文件 —— buildTurnInput 预检
 *
 * tail 不在 turn 内,Turn summary 无法作用;用户一次粘贴百万级字符的单条 text part 必穿顶。
 * 处理:把单 part 写入沙箱文件、用 read_file 占位符替换 —— 模型按需取回。
 *
 * 作用单位是"单条 text part",不是"整段 tail";单 part 不超阈值不动(避免打碎用户的多条小消息),
 * 写入失败保留原文(让后续 tier 仍有机会)。
 */

import type { ZapvolMessage } from "@zapvol/common";

import type { CompactionDeps } from "../../types";
import { estimateTokens } from "../../utils/messages";
import { offloadUserInput } from "../offload";

/**
 * 扫描 tail,把单条超过 `tailBudget` 的 user text part 写入沙箱、替换为占位符。
 */
export async function offloadHugeUserTexts(
  tail: ZapvolMessage[],
  deps: CompactionDeps,
  tailBudget: number,
): Promise<ZapvolMessage[]> {
  if (tail.length === 0) return tail;
  if (estimateTokens(tail) <= tailBudget) return tail;

  const log = deps.logger.child({ module: "compaction-user-input" });
  const result: ZapvolMessage[] = [];

  for (const msg of tail) {
    if (msg.role !== "user" || !Array.isArray(msg.parts)) {
      result.push(msg);
      continue;
    }

    let changed = false;
    const newParts = await Promise.all(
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
        changed = true;
        return {
          type: "text" as const,
          text: `[User input offloaded to sandbox file due to size (~${tokens} tokens). Read via: read_file path="${filePath}"]`,
        };
      }),
    );

    result.push(changed ? ({ ...msg, parts: newParts } as ZapvolMessage) : msg);
  }

  return result;
}
