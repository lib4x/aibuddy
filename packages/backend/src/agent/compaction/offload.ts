/**
 * 对话历史落盘工具
 *
 * 历史落盘：追加写入单文件 {OFFLOAD_DIR}/{taskId}.md，供模型 read_file 回溯完整历史。
 * 工具数据落盘：完整工具数据写入独立文件，供模型按需 read_file 检索。
 * Compact 缓存：压缩结果写入 .compact.json，避免重复压缩。
 */

import { type ModelMessage } from "ai";

import type { CompactResult } from "@zapvol/common";

import { OFFLOAD_DIR, TOOL_DATA_OFFLOAD_DIR } from "./config";
import type { CachedStageSummary, CompactionDeps, CompactionStorage } from "./types";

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

// ============================================================================
// Compact 缓存
// ============================================================================

function compactCachePath(taskId: string, toolCallId: string): string {
  return `${TOOL_DATA_OFFLOAD_DIR}/${taskId}/${toolCallId}.compact.json`;
}

/** 缓存中存储的 CompactResult，附带落盘路径 */
export type CachedCompactResult = CompactResult & { _offloadPath?: string };

/**
 * 读取工具压缩缓存。
 *
 * @returns 缓存的 CompactResult（含 _offloadPath），未命中或读取失败返回 null
 */
export async function readCompactCache(deps: CompactionDeps, toolCallId: string): Promise<CachedCompactResult | null> {
  try {
    const raw = await deps.storage.read(compactCachePath(deps.taskId, toolCallId));
    if (!raw) return null;
    return JSON.parse(raw) as CachedCompactResult;
  } catch (error) {
    deps.logger.warn("offload.cache_read_failed", { taskId: deps.taskId, toolCallId, error });
    return null;
  }
}

/**
 * 写入工具压缩缓存。
 */
export async function writeCompactCache(
  deps: CompactionDeps,
  toolCallId: string,
  result: CachedCompactResult,
): Promise<void> {
  try {
    await deps.storage.write(compactCachePath(deps.taskId, toolCallId), JSON.stringify(result));
  } catch (error) {
    deps.logger.debug("offload.cache_write_failed", { taskId: deps.taskId, toolCallId, error });
  }
}

// ============================================================================
// Stage Summary 缓存
// ============================================================================

function stageCachePath(taskId: string, toolCallId: string): string {
  return `${TOOL_DATA_OFFLOAD_DIR}/${taskId}/${toolCallId}.stage.json`;
}

/**
 * 读取已完成阶段的摘要缓存。
 *
 * @param deps
 * @param toolCallId 该阶段最后一个 write_todos 的 toolCallId（缓存键）
 * @returns 缓存命中时返回 CachedStageSummary，未命中或读取失败返回 null
 */
export async function readStageCache(deps: CompactionDeps, toolCallId: string): Promise<CachedStageSummary | null> {
  try {
    const raw = await deps.storage.read(stageCachePath(deps.taskId, toolCallId));
    if (!raw) return null;
    return JSON.parse(raw) as CachedStageSummary;
  } catch (error) {
    deps.logger.warn("offload.stage_cache_read_failed", { taskId: deps.taskId, toolCallId, error });
    return null;
  }
}

/**
 * 写入已完成阶段的摘要缓存。
 *
 * @param deps
 * @param toolCallId 该阶段最后一个 write_todos 的 toolCallId（缓存键）
 * @param summary
 */
export async function writeStageCache(
  deps: CompactionDeps,
  toolCallId: string,
  summary: CachedStageSummary,
): Promise<void> {
  try {
    await deps.storage.write(stageCachePath(deps.taskId, toolCallId), JSON.stringify(summary));
  } catch (error) {
    deps.logger.debug("offload.stage_cache_write_failed", { taskId: deps.taskId, toolCallId, error });
  }
}
