/**
 * Compaction 算法参数
 *
 * 纯常量，控制压缩行为。
 * 模型相关配置（上下文窗口、压缩模型 ID）由应用层通过 CompactionDeps 注入。
 */

// ============================================================================
// 预算
// ============================================================================

/**
 * 预算比例：budget = contextWindow × 此值。超过 budget 触发压缩。
 */
export const BUDGET_RATIO = 0.2;

// ============================================================================
// 工具截断（truncateTools — step compactor 机制一）
// ============================================================================

/**
 * 工具 input/output 超过此字符数时截断（落盘 + 摘要替换）
 */
export const TOOL_TRUNCATE_CHARS = 1000;

/**
 * 工具保护预算占比：从最新工具开始倒序累加 size，累计占 `budget × 此值` 以内的工具免截断。
 *
 * 替代旧的 `TOOL_KEEP_RECENT=6` 个数保护 —— 个数保护在"单工具 output 爆炸"场景失守
 * （最新的 1 个巨型 tool 也能占满预算）。改为体积保护后，超大单工具永远是截断候选。
 */
export const TOOL_KEEP_BUDGET_RATIO = 0.3;

/**
 * 单工具硬顶占比：单个 tool part 体积超过 `budget × 此值` 时无论新旧强制截断。
 *
 * 配合 TOOL_KEEP_BUDGET_RATIO：即使某工具落在"保护区"，若单体积超硬顶仍被踢出。
 * 保证"一个工具吃掉整个预算"的场景必然走压缩路径。
 */
export const TOOL_HARD_CEILING_RATIO = 0.5;

/**
 * 工具预压缩触发阈值（tokens）—— onToolCallFinish 钩子用。
 *
 * 工具执行完成时立即 `estimateTokens({ input, output })`，超过此值就阻塞调用
 * 工具自身 compact 钩子（便宜模型），结果写入 compact cache 供后续 prepareStep
 * 的 truncateTools 直接命中，避免关键路径上临时跑 LLM。
 *
 * 权衡：偏低 → 预压过度烧便宜模型；偏高 → 关键路径仍要跑 compact。
 * 初始 2500 tokens ≈ 10k chars JSON，覆盖大文件 read / 长页面 extract，
 * 过滤普通 click/type 结果（通常 < 500 tokens）。
 */
export const PRECOMPACT_TRIGGER_TOKENS = 2500;

// ============================================================================
// LLM 摘要（summarize — step compactor 机制二）
// ============================================================================

/**
 * 摘要保护预算占比：cutoff 从尾部倒推累加消息 tokens，累计占 `budget × 此值` 的尾段免摘要。
 *
 * 替代旧的 `SUMMARY_KEEP_RECENT=10` 个数保护，同病同治（单消息爆炸会穿透个数保护）。
 * 语义锚点（last user / last write_todos）仍是硬约束，与体积保护合取取最小。
 */
export const SUMMARY_KEEP_BUDGET_RATIO = 0.4;

/** 摘要冷却比例：上次摘要后 token 增长须达 budget × 此值才允许再次摘要 */
export const SUMMARY_COOLDOWN_RATIO = 0.1;

// ============================================================================
// 尾部用户输入体检（restoreMessages 预检）
// ============================================================================

/**
 * 尾部用户输入硬顶占比：tail 的 estimated tokens 超过 `budget × 此值` 时触发"超大 text part 转文件"。
 *
 * 场景：用户一次粘贴百万级字符（日志、代码库、文档）作为 prompt。tail 不在任何 round 内，
 * 机制零（轮次降级）无法作用；若不预处理则 raw tail 直接进第一次 LLM 调用 → context overflow。
 *
 * 处理：`sanitizeOversizeTail` 将超大 text part 写入沙箱文件，用占位符替换，模型按需 read_file。
 */
export const TAIL_CEILING_RATIO = 0.5;

// ============================================================================
// 轮次摘要预处理（round-summarizer — 发给压缩 LLM 前的截断）
// ============================================================================

/**
 * 工具输出截断保留字符数（发给压缩 LLM 时，非最后一个 tool-result 截断到此长度）
 */
export const ROUND_TOOL_OUTPUT_CHARS = 2000;

/** 工具参数截断保留字符数（发给压缩 LLM 时，tool-call input 的字符串值截断到此长度） */
export const ROUND_TOOL_ARG_CHARS = 100;

// ============================================================================
// 落盘路径
// ============================================================================

/** 对话历史落盘目录（相对路径，由 sandbox 解析为沙箱内绝对路径） */
export const OFFLOAD_DIR = "conversation_history";

/** 工具输出落盘目录（相对路径，由 sandbox 解析为沙箱内绝对路径） */
export const TOOL_DATA_OFFLOAD_DIR = "compacted_outputs";
