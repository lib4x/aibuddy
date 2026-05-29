/**
 * Compaction 算法参数
 *
 * 纯常量,控制压缩行为。
 * 模型相关配置(上下文窗口、压缩模型 ID)由应用层通过 CompactionDeps 注入。
 */

// ============================================================================
// 预算(BUFFER 显式语义)
// ============================================================================
//
// 三元核心:
//   W (上下文窗口)            由 CompactionDeps.contextWindow 注入(模型相关)
//   W_eff = W - W_system - W_tools - W_OUTPUT  (有效可用空间)
//   BUFFER = MIN_STEPS_BETWEEN_TRIGGERS × MAX_POST_PRECOMPACT_TOOL_TOKENS
//   trigger = W_eff - BUFFER       (超过即触发压缩)
//   stop    = trigger - BUFFER     (压缩停止条件,< trigger,留 buffer 防颠簸)
//
// 设计语义:每次触发压缩后,N 步内不再触发(每步增量 ≤ max tool output)。
// 抛弃旧的 BUDGET_RATIO × wEff 百分比 axis —— ratio 与 max_tool_output 解耦,
// max_tool 变了 BUDGET_RATIO 不自动联动。新语义改 N 或改 max_tool 自动联动 BUFFER。

/**
 * 设计目标:每次触发压缩后,至少 N 步不再触发。
 *
 * BUFFER = N × MAX_POST_PRECOMPACT_TOOL_TOKENS。N 越大,buffer 越宽,触发频率越低,
 * cache miss 摊销窗口越长(prompt cache 5min TTL 内尽可能多次 read)。
 *
 * N=5 在 200K 窗口下 BUFFER=40K,trigger=137K,stop=97K,真正利用窗口 ~68%。
 */
export const MIN_STEPS_BETWEEN_TRIGGERS = 5;

/**
 * 单工具输出经 onToolCallFinish (C2) 预压后的体积上限。
 *
 * 多数工具(read_file / grep / web_fetch 等)预压后稳定在 5-8K。极端情况下更大的
 * tool result 走 D1 drop placeholder(C5)而非进入 buffer 计算。
 */
export const MAX_POST_PRECOMPACT_TOOL_TOKENS = 8_000;

/** 输出预留 tokens(每 R 起手计算 W_eff 时扣除) */
export const W_OUTPUT = 8000;

// ============================================================================
// 阈值常量
// ============================================================================

/** Tier Ct:压缩后单 (tool, tool_result) 的目标 token 数 */
export const TOOL_TARGET_TOKENS = 1500;

/**
 * Tier Ct:候选最小入选 tokens。原始 < 此值的工具不进候选(无压缩 ROI)。
 * = 3 × TOOL_TARGET_TOKENS(3 倍 ROI 阈值)。
 */
export const TOOL_MIN_TOKENS = 4500;

/** Tier Cr:轮摘要后的目标 token 数 */
export const ROUND_TARGET_TOKENS = 3000;

/**
 * Round 在 UIMessage 层占用的条数(恒为 2:raw user + raw assistant)。
 *
 * Cr 切片定位(applyRoundReplacements)用此常量跳过整对,而不在每个 RoundReplacement
 * entry 重复存"length=2"——这是 type-level 的不变量而非 per-entry 数据。
 */
export const ROUND_UI_SPAN = 2;

/**
 * 最新 K 个**已结束** round 不进 Cr 候选(agent 推理依赖近期上下文)。
 * 当前 in-progress round 自动豁免(user/assistant 对未闭合,无法 Cr)。
 *
 * **K_RECENT 是 soft 优先级,不是承诺**。step-compactor 的 C4 (K_RECENT 降级)
 * 在 C3 用尽仍超 budget 时,允许把 R_{n-1} 也转 summary,并注入 reminder 通知 agent。
 *
 * K=1 选型:保护 R_{n-1} 1 轮已结束 + 1 个 in-progress = 2 raw round 总。
 *   - 仅最相邻的 R_{n-1} 对 agent 推理链有强依赖。
 *   - 重复同质场景(BUA 连续操作、长 ReAct)下 R_{n-2+} 与 R_{n-1} 高度相似,
 *     落 Cr summary 可以承担引用;多保留一轮只占预算不增决策价值。
 *   - K=2/3 在多 step round 下保护区轻易吃满预算,"保护"沦为提前 throw;K=1
 *     给 working set 留出最多可用预算,且 C4 降级路径保住极端场景。
 */
export const K_RECENT_ROUNDS_RAW = 1;

// ============================================================================
// 工具压缩(Tier Ct — compactTools)
// ============================================================================

/**
 * 工具 input/output 体积超过此 token 数时进 Ct 压缩候选(size guard:rawTokens ≥ × 1.2)。
 * 同时作为 hint.budget 传给 ToolCompactFn——当前所有 compactor 不读 budget,只读 level。
 */
export const TOOL_TRUNCATE_TOKENS = 250;

/**
 * 工具保护预算占比:从最新工具开始倒序累加 size,累计占 `budget × 此值` 以内的工具免截断。
 *
 * 替代旧的 `TOOL_KEEP_RECENT=6` 个数保护——个数保护在"单工具 output 爆炸"场景失守
 * (最新的 1 个巨型 tool 也能占满预算)。改为体积保护后,超大单工具永远是截断候选。
 */
export const TOOL_KEEP_BUDGET_RATIO = 0.3;

/**
 * 单工具硬顶占比:单个 tool part 体积超过 `budget × 此值` 时无论新旧强制截断。
 *
 * 配合 TOOL_KEEP_BUDGET_RATIO:即使某工具落在"保护区",若单体积超硬顶仍被踢出。
 * 保证"一个工具吃掉整个预算"的场景必然走压缩路径。
 */
export const TOOL_HARD_CEILING_RATIO = 0.5;

/**
 * 工具预压缩触发阈值(tokens)—— onToolCallFinish 钩子用 (C2)。
 *
 * 工具执行完成时立即 `estimateTokens({ input, output })`,超过此值就阻塞调用
 * 工具自身 compact 钩子(便宜模型),结果写入 stepCompactor 内存 toolMap,
 * 下一步 prepareStep 的 Phase R 直接重建压缩态,无关键路径 LLM。
 *
 * 权衡:偏低 → 预压过度烧便宜模型;偏高 → 关键路径上仍可能跑 compact。
 * 2500 tokens ≈ 10k chars JSON,覆盖大文件 read / 长页面 extract,
 * 过滤普通 click/type 结果(通常 < 500 tokens)。
 */
export const PRECOMPACT_TRIGGER_TOKENS = 2500;

// ============================================================================
// 尾部用户输入体检(C0 — prepareRoundMessages 预检)
// ============================================================================

/**
 * 尾部用户输入硬顶占比:tail 的 estimated tokens 超过 `trigger × 此值` 时触发"超大 text part 转文件"。
 *
 * 场景:用户一次粘贴百万级字符(日志、代码库、文档)作为 prompt。tail 不在任何 round 内,
 * Tier Cr(轮次降级)无法作用;若不预处理则 raw tail 直接进第一次 LLM 调用 → context overflow。
 *
 * 处理:`sanitizeOversizeTail` 将超大 text part 写入沙箱文件,用占位符替换,模型按需 read_file。
 */
export const TAIL_CEILING_RATIO = 0.5;

// ============================================================================
// 轮次摘要预处理(round-precompact — Cr 工具体积压缩 size guard)
// ============================================================================

/**
 * Round 末工具输出 Cr 压缩 size guard 阈值(rawTokens ≥ × 1.2 才进候选)。
 * 同时作为 hint.budget 传给 ToolCompactFn——当前 compactor 不读 budget,只读 level。
 */
export const ROUND_TOOL_OUTPUT_TOKENS = 500;

// ============================================================================
// 落盘路径
// ============================================================================

/** 对话历史落盘目录(相对路径,由 sandbox 解析为沙箱内绝对路径) */
export const OFFLOAD_DIR = "conversation_history";

/** 工具输出落盘目录(相对路径,由 sandbox 解析为沙箱内绝对路径) */
export const TOOL_DATA_OFFLOAD_DIR = "compacted_outputs";

// ============================================================================
// Tier C1 —— 资源去重 placeholder
// ============================================================================

/**
 * 同 resourceKey 的旧 entry 被替换成的占位文本。
 *
 * 输出极短(~50 字节),且保留原 input 让 LLM 仍能看到"曾经查过什么资源",
 * 推理时不会重复同样的查询。
 */
export const SUPERSEDED_TOOL_OUTPUT = {
  superseded: true as const,
  text: "[Superseded by a later call with the same target. See the most recent call below.]",
};
