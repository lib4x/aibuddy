/**
 * 跨步重放 —— 按 toolCompactions 重写消息中已压缩的 tool parts(幂等)。
 *
 * step-runner 每步前置调用,把 AI SDK 重置回 raw 的 stepMessages 还原成上一 step
 * LLM 看到的形态,保跨步 byte-identical。
 *
 * 数据源是 in-memory Map<toolCallId, ToolPart>(由 onToolCallFinish + compactTools/dropTools 写入),
 * 无沙箱 IO 路径,无 cache miss 风险。Map 中没有的 toolCallId 保持 raw。
 */

import { isToolUIPart, type UIMessage } from "ai";

export function restoreFromMap(messages: UIMessage[], toolCompactions: ReadonlyMap<string, unknown>): UIMessage[] {
  if (toolCompactions.size === 0) return messages;

  const next: UIMessage[] = [];
  for (const msg of messages) {
    if (msg.role !== "assistant") {
      next.push(msg);
      continue;
    }

    let changed = false;
    const newParts = msg.parts.map((part) => {
      if (!isToolUIPart(part)) return part;
      const compacted = toolCompactions.get(part.toolCallId);
      if (!compacted) return part;
      changed = true;
      return compacted as typeof part;
    });

    next.push(changed ? ({ ...msg, parts: newParts } as UIMessage) : msg);
  }

  return next;
}
