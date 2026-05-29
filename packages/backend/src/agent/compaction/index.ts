/**
 * Compaction 模块公开 API
 *
 * 心智模型(v2) —— C0-C6 graceful degradation 阶梯(信息损失递增):
 *   C0  sanitizeOversizeTail   prepareRoundMessages 预检,用户超大输入→沙箱
 *   C1  Tier C1 资源去重       onToolCallFinish 入口,同 resourceKey 旧 entry → SUPERSEDED placeholder
 *   C2  onToolCallFinish 预压  单 tool 超阈值时调工具自身 compactor,写 stepCompactor 内存 toolMap
 *   C3  Cr 主释放(整轮折叠)   step 内激活非保护 round 的 RoundSummary
 *   C4  K_RECENT 降级          C3 用尽后激活 K_RECENT 保护 round + 注入 reminder
 *   C5  D1 drop 最旧 tool      Cr 用尽后 placeholder 替换,节省 > 90%
 *   C6  ContextLengthError    抛给 agent 主循环(切大窗口模型 / 提示用户)
 *
 * 状态归属:
 *   跨 step (loop 内)            stepCompactor 闭包内存
 *   跨 HITL pause (同 round)    task.metadata.inProgressRound 序列化
 *   跨 round                    DB MessageCompaction (仅 RoundSummary)
 *
 * 详见 `.claude/design/compaction-redesign-v2.md`。
 *
 * 入口:
 *   - prepareRoundMessages    round 起手一次性产出 modelMessages + Cr precompute 池
 *   - createStepCompactor     per-step 编排器(compact + replayAll)
 *   - generateRoundSummary    round 末预生成 RoundSummary(onFinish 后台)
 *   - createOnToolCallFinish  per-tool 预压(C2,写 stepCompactor 内存 toolMap)
 */

// 高层编排 API
export { findLastCompactBoundary, prepareRoundMessages } from "./orchestrator";
export { createStepCompactor } from "./step-compactor";

// 轮次摘要（onFinish 调用）
export { generateRoundSummary } from "./round-precompact";

// Tool 层(C2)预压缩钩子(experimental_onToolCallFinish 用,每 tool 完成即压并写 toolMap)
export { createOnToolCallFinish } from "./tool-precompact";

// 工厂
export { createCompactionDeps } from "./types";

// 类型
export type { CompactionDeps, CompactionStorage, MessageCompaction } from "./types";

// Token 计数
export { estimateTokens } from "./utils/messages";
