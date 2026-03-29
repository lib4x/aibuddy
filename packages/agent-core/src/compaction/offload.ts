/**
 * 对话历史落盘工具
 *
 * 历史落盘：追加写入单文件 {OFFLOAD_DIR}/{taskId}.md，供模型 read_file 回溯完整历史。
 * 工具输出落盘：超长工具输出写入独立文件，供模型按需 read_file 检索。
 */

import { type ModelMessage } from "ai";

import { OFFLOAD_DIR, TOOL_DATA_OFFLOAD_DIR } from "./config";
import type { CompactionStorage } from "./types";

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
 * 将单个工具输出写入文件，供模型通过 read_file 按需检索。
 *
 * @returns 写入成功时返回绝对路径，失败返回 null
 */
export async function offloadToolOutput(
  storage: CompactionStorage,
  taskId: string,
  toolCallId: string,
  output: string,
): Promise<string | null> {
  try {
    const absolutePath = `${TOOL_DATA_OFFLOAD_DIR}/${taskId}/${toolCallId}.json`;
    await storage.write(absolutePath, output);
    return absolutePath;
  } catch {
    return null;
  }
}
