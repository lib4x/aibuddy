/**
 * User-input 沙箱落盘工具 —— **本模块只服务 user-input 维度**。
 *
 * 历史(v1/v2)还有 turn-level offload(`offloadToSandbox` → `conversation_history/{taskId}.md`)
 * 和 tool-level offload(`offloadToolData` → `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`),
 * **已删除**。原因:
 *
 * - **Turn 压缩是降噪,不是存档**(see `apps/marketing/.../docs/agent/compaction.md`):
 *   summary 写完 LLM 不会回去找 raw —— 6 类回顾场景都靠结构化字段(results/fileChanges/facts/keyDecisions)
 *   覆盖。Raw turn 文本的家在 DB `task_message`(操作员调试用),不需要再落沙箱镜像。
 *
 * - **Tool 压缩 raw 用 `ToolDataStore` 接口**(默认 sandbox 实现,可换 DB / R2 / memory):
 *   write/read 对称抽象,语义就是"压缩后 raw 持久化"。`offloadToolData` 函数被
 *   `deps.toolDataStore.write(toolCallId, data)` 取代。
 *
 * - **User-input 仍保留沙箱直存**:超大粘贴文本场景特殊,跟 tool I/O 无关 —— 留下 `offloadUserInput`。
 */

import { OFFLOAD_DIR_TOOL } from "../data-store";
import type { CompactionDeps } from "../types";

/**
 * 将超大用户输入 text part 写入沙箱文件,返回文件路径。
 *
 * 场景:用户一次粘贴巨量文本(日志、代码库 dump、文档)作为新 prompt。tail 不在任何 turn 内,
 * turn 降级无法作用,直接送入 LLM 必定穿顶。预处理为文件后由模型按需 read_file 读取。
 *
 * 文件名包含 `partKey`(消息 id + part 索引)以避免同一 tail 多条超大 part 冲突。
 *
 * @returns 写入成功时返回绝对路径,失败返回 null
 */
export async function offloadUserInput(deps: CompactionDeps, partKey: string, text: string): Promise<string | null> {
  try {
    const absolutePath = `${OFFLOAD_DIR_TOOL}/${deps.taskId}/user-input-${partKey}.txt`;
    await deps.storage.write(absolutePath, text);
    return absolutePath;
  } catch (error) {
    deps.logger.warn("offload.user_input_failed", { taskId: deps.taskId, partKey, error });
    return null;
  }
}
