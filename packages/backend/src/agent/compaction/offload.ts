/**
 * 沙箱落盘工具
 *
 * **v2 设计**：沙箱仅作为"agent `read_file` 回溯数据源"，**不再参与 step replay**。
 *
 * - 历史落盘 (`{OFFLOAD_DIR}/{taskId}.md`)：round-precompact 调用，供 agent 回溯完整历史
 * - 工具数据落盘 (`{TOOL_DATA_OFFLOAD_DIR}/{taskId}/{toolCallId}.json`)：raw input/output，
 *   供 agent `read_file` 取回原始数据
 * - 用户超大输入落盘 (`...user-input-{partKey}.txt`)：C0 sanitizeOversizeTail 用
 *
 * Compact / Stage 缓存（`.compact.json` / `.stage.json`）已删除（v1 路径）：
 * step replay 数据源改为 stepCompactor 闭包内存 toolMap；HITL pause 跨 loop 通过
 * task.metadata.inProgressRound 持久化；跨轮 cache 5min TTL 大概率过期不投入。
 */

import { type ModelMessage } from "ai";

import { OFFLOAD_DIR, TOOL_DATA_OFFLOAD_DIR } from "./config";
import type { CompactionDeps, CompactionStorage } from "./types";

/**
 * 将消息列表追加写入单个任务级文件 {OFFLOAD_DIR}/{taskId}.md。
 *
 * 每次调用追加新内容（带轮次分隔符），不覆盖旧数据。
 * 模型只需记住一个路径即可回溯全部历史。
 *
 * @returns 写入成功时返回文件绝对路径，失败返回 null
 */
export async function offloadToSandbox(
  storage: CompactionStorage,
  taskId: string,
  roundLabel: string,
  messages: ModelMessage[],
): Promise<string | null> {
  try {
    const absolutePath = `${OFFLOAD_DIR}/${taskId}.md`;

    const separator = `\n\n---\n## Round: ${roundLabel}\n\n`;
    const body = messages
      .map((m) => {
        const contentStr = typeof m.content === "string" ? m.content : JSON.stringify(m.content, null, 2);
        return `### ${m.role}\n${contentStr}`;
      })
      .join("\n\n");

    const existing = (await storage.read(absolutePath)) ?? "";
    await storage.write(absolutePath, existing + separator + body);
    return absolutePath;
  } catch {
    return null;
  }
}

/**
 * 将单个工具调用的完整数据（input + output）写入文件，供模型通过 read_file 按需检索。
 *
 * @returns 写入成功时返回绝对路径，失败返回 null
 */
export async function offloadToolData(deps: CompactionDeps, toolCallId: string, data: string): Promise<string | null> {
  try {
    const absolutePath = `${TOOL_DATA_OFFLOAD_DIR}/${deps.taskId}/${toolCallId}.json`;
    await deps.storage.write(absolutePath, data);
    return absolutePath;
  } catch (error) {
    deps.logger.warn("offload.tool_data_failed", { taskId: deps.taskId, toolCallId, error });
    return null;
  }
}

/**
 * 将超大用户输入 text part 写入沙箱文件，返回文件路径。
 *
 * 场景：用户一次粘贴巨量文本（日志、代码库 dump、文档）作为新 prompt。tail 不在任何 round 内，
 * round 降级无法作用，直接送入 LLM 必定穿顶。预处理为文件后由模型按需 read_file 读取。
 *
 * 文件名包含 `partKey`（消息 id + part 索引）以避免同一 tail 多条超大 part 冲突。
 *
 * @returns 写入成功时返回绝对路径，失败返回 null
 */
export async function offloadUserInput(deps: CompactionDeps, partKey: string, text: string): Promise<string | null> {
  try {
    const absolutePath = `${TOOL_DATA_OFFLOAD_DIR}/${deps.taskId}/user-input-${partKey}.txt`;
    await deps.storage.write(absolutePath, text);
    return absolutePath;
  } catch (error) {
    deps.logger.warn("offload.user_input_failed", { taskId: deps.taskId, partKey, error });
    return null;
  }
}
