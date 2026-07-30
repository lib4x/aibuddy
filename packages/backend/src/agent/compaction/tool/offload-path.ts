/**
 * 【store · path】工具 offload 的路径约定 —— offload 写侧(`tool-compactor`)与读回侧(`view-tool-call`)必须一致的**唯一来源**。
 *
 * 从前的 `ToolDataStore` 接口是单实现 + 一个没人调的 `read()` + "未来 DB/R2" 设想,是投机抽象;真正需要共享的只有这条
 * 路径约定(而且它当时被两处**各手拼一遍**,有漂移风险)。提成纯函数后,写侧与读侧都走它,永不漂移。offload 的实际
 * 读写各自走 `CompactionStorage.write` / `sandbox.readFile`,不再需要一层 store。
 */

/** offload 目录前缀(沙箱)。 */
export const OFFLOAD_DIR_TOOL = "compacted_outputs";

/** offload 落点:`compacted_outputs/{taskId}/{toolCallId}.json`。写侧(tool-compactor)与读侧(view_tool_call)共用。 */
export const toolOffloadPath = (taskId: string, toolCallId: string): string =>
  `${OFFLOAD_DIR_TOOL}/${taskId}/${toolCallId}.json`;
