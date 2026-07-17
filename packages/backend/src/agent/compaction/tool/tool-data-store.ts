/**
 * Tool data store —— 工具 raw I/O 的可替换存储抽象(压缩把工具输出 offload 出去的落点)。
 *
 * 归属 `tool/`:唯一消费者是 `tool-compactor` 的削减本体(`createToolPartCompactor`),内容通体 tool-scoped。文件名不带 `tool-`
 * 前缀 —— 目录已供给该作用域;导出符号(`ToolDataStore` 等)跨边界故保留全称。将来若真出现别的
 * offload 维度(如 turn-level 存档),它自成一个文件,共享接口届时再抽,不在此预留通用名。
 *
 * ## ToolDataStore —— 工具 raw I/O 的可替换存储
 *
 * **服务范围**:仅 tool 维度。Turn 压缩是降噪不是存档,raw 留在 DB `task_message`,
 * 不进本接口。User-input offload 走独立 `offloadUserInput` 路径,也不进本接口。
 *
 * **生命周期**:
 *  - write 两处调用:tool-compactor 预压工具输出时(eager precompact)、drop 兜底丢弃
 *    工具输出前先转储 raw(供 read_file 回取)
 *  - read 由 agent 通过 `read_file` 工具间接调用(沙箱实现下 ref 就是沙箱 path,
 *    read_file 直接走 sandbox.readFile 即可,无需 dispatch;DB / R2 实现需要 dispatch)
 *
 * **沙箱实现是默认值**;未来 DB / R2 / 内存实现满足同一 interface 即可即插即换。
 */

import { getLogger } from "../../../logger";
import type { CompactionStorage } from "../types";

const log = getLogger("tool-data-store");

export const OFFLOAD_DIR_TOOL = "compacted_outputs";

export interface ToolDataStore {
  /**
   * 写入工具 raw I/O。返回给 agent 用于回取的 retrieval URI(透传到压缩输出的 `note` 提示文本)。
   * 失败返回 null,调用方静默降级(压缩仍完成,只是丢失 raw 回取能力)。
   */
  write(toolCallId: string, data: string): Promise<string | null>;

  /**
   * 按 toolCallId 读回 raw。返回 null = 未存在 / 读失败。
   *
   * **当前 read_file 工具不调用本方法**(沙箱实现下 sandbox.readFile 直读 retrieval URI 已等价)。
   * 留接口位是为未来非沙箱实现(DB / R2)接 read_file dispatch 用,语义对称。
   */
  read(toolCallId: string): Promise<string | null>;
}

/**
 * 沙箱底 ToolDataStore —— 默认实现。
 *
 * 路径格式 `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`(historical 同形,跟旧 task 的
 * `_offloadPath` 字段语义一致 → backward compatible)。
 *
 * Agent 通过 `read_file({ path })` 回取时,sandbox.readFile 走同一 path,**read 方法本身
 * 当前不被 read_file 调用**;留它是为非沙箱实现的 dispatch 路径。
 */
export function createSandboxToolDataStore(deps: { storage: CompactionStorage; taskId: string }): ToolDataStore {
  const pathOf = (toolCallId: string) => `${OFFLOAD_DIR_TOOL}/${deps.taskId}/${toolCallId}.json`;

  return {
    async write(toolCallId, data) {
      try {
        const path = pathOf(toolCallId);
        await deps.storage.write(path, data);
        return path;
      } catch (error) {
        log.warn("tool_data_store.write_failed", { taskId: deps.taskId, toolCallId, error });
        return null;
      }
    },

    async read(toolCallId) {
      try {
        return await deps.storage.read(pathOf(toolCallId));
      } catch (error) {
        log.warn("tool_data_store.read_failed", { taskId: deps.taskId, toolCallId, error });
        return null;
      }
    },
  };
}
