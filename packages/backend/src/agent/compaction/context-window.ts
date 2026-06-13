/**
 * 统一的压缩上下文窗口覆盖 —— 测试 / lab 用的旋钮。
 *
 * 设 `COMPACTION_CONTEXT_WINDOW`(token 数)可压低阈值,不必堆超长对话就能触发压缩。
 * 所有引擎(V1 / v2)共用这同一个值 —— 不带引擎后缀,便于横向公平对比。
 * 未设(或非法 / 非正)时返回原配置值,**对生产零影响**。
 *
 * 对应 CC 的 `CLAUDE_CODE_AUTO_COMPACT_WINDOW`。
 */
export function getCompactionContextWindow(configured: number): number {
  const raw = process.env.COMPACTION_CONTEXT_WINDOW;
  if (!raw) return configured;
  const override = Number(raw);
  return Number.isFinite(override) && override > 0 ? override : configured;
}
