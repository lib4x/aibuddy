/**
 * Compaction 算法参数
 *
 * 纯常量，控制压缩行为。
 * 模型相关配置（上下文窗口、压缩模型 ID）由应用层通过 CompactionDeps 注入。
 */

// ============================================================================
// 预算
// ============================================================================
//
// 三元核心：
//   W (上下文窗口) 由 CompactionDeps.contextWindow 注入（模型相关）
//   W_eff = W - W_system - W_tools - W_OUTPUT（每 R 起手实测）
//   budget = W_eff × ratio（触发阈值）
//   target = budget × HYSTERESIS_TARGET_RATIO（实际压缩停止条件，避免颠簸）
//
// 当前 BUDGET_RATIO = 0.2 是渐进迁移起步值，设计目标 0.85。

/**
 * 预算比例：budget = contextWindow × 此值。超过 budget 触发压缩。
 *
 * v1 设计目标：0.85（W_eff × 0.85，含 W_system / W_tools / W_OUTPUT 扣除后再乘）。
 * 当前值：0.2（直接对 W 乘 0.2，等效 ~ W_eff × 0.235，渐进迁移起步）。
 */
export const BUDGET_RATIO = 0.2;

/** 输出预留 tokens（每 R 起手计算 W_eff 时扣除） */
export const W_OUTPUT = 8000;

/**
 * Hysteresis 比例：target = budget × 此值。
 *
 * 触发用 budget（current_step_input > budget），停止用 target（current_step_input ≤ target，每次压"过头"）。
 * 留 buffer 防止"压一点就到 budget 边界，下一步加 5K 又触发"的颠簸——颠簸 = cache 反复失效 = 成本飙升。
 */
export const HYSTERESIS_TARGET_RATIO = 0.85;

// ============================================================================
// 阈值常量
// ============================================================================

/** Tier Ct：压缩后单 (tool, tool_result) 的目标 token 数 */
export const TOOL_TARGET_TOKENS = 1500;

/**
 * Tier Ct：候选最小入选 tokens。原始 < 此值的工具不进候选（无压缩 ROI）。
 * = 3 × TOOL_TARGET_TOKENS（3 倍 ROI 阈值）。
 */
export const TOOL_MIN_TOKENS = 4500;

/** Tier Cs：段摘要后的目标 token 数 */
export const SEGMENT_TARGET_TOKENS = 3000;

/**
 * Tier Cs：段最小入选 tokens。stage 体积 < 此值不进 B 路径。
 * 防御"stage 太小没压缩 ROI"——3 个 tool 的小 stage 压成 3000 tokens 反而更大。
 */
export const SEGMENT_MIN_TOKENS = 5000;

/**
 * Tier Cs linear cutoff：累加切段阈值 = SEGMENT_MIN_TOKENS × 1.5。
 * oldest-first 累加 ToolUIPart 的 token，达到此值就切段。
 */
export const SEGMENT_LINEAR_CUTOFF_TOKENS = 7500;

/** Tier Cr：轮摘要后的目标 token 数 */
export const ROUND_TARGET_TOKENS = 3000;

/**
 * Round 在 UIMessage 层占用的条数（恒为 2：raw user + raw assistant）。
 *
 * Cr 切片定位（applyRoundReplacements）用此常量跳过整对，而不在每个 RoundReplacement
 * entry 重复存"length=2"——这是 type-level 的不变量而非 per-entry 数据。
 */
export const ROUND_UI_SPAN = 2;

/**
 * 最新 K 个**已结束** round 不进 Cr（agent 推理依赖近期上下文）。
 * 当前 in-progress round 自动豁免（user/assistant 对未闭合，无法 Cr）。
 *
 * K=1 选型：保护 R_{n-1} 1 轮已结束 + 1 个 in-progress = 2 raw round 总。
 *   - 仅最相邻的 R_{n-1} 对 agent 推理链有强依赖（"我刚才做了 X，现在..."）。
 *   - 重复同质场景（如 BUA 连续操作浏览器、长 ReAct 循环）下 R_{n-2+} 与 R_{n-1} 高度相似，
 *     落 Cr summary 完全可以承担引用；多保留一轮只是占预算不增决策价值。
 *   - K=2/3 在多 step round 下保护区轻易吃满 budget，"保护"沦为提前 throw；K=1
 *     给 working set 留出最多可用预算，且 hysteresis + 体积保护已防止 R_{n-1} 被压。
 */
export const K_RECENT_ROUNDS_RAW = 1;

// ============================================================================
// 工具压缩（Tier Ct — compactTools）
// ============================================================================

/**
 * 工具 input/output 体积超过此 token 数时进 Ct 压缩候选（size guard：rawTokens ≥ × 1.2）。
 * 同时作为 hint.budget 传给 ToolCompactFn——当前所有 compactor 不读 budget，只读 level。
 */
export const TOOL_TRUNCATE_TOKENS = 250;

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
 * 的 compactTools 直接命中，避免关键路径上临时跑 LLM。
 *
 * 权衡：偏低 → 预压过度烧便宜模型；偏高 → 关键路径仍要跑 compact。
 * 初始 2500 tokens ≈ 10k chars JSON，覆盖大文件 read / 长页面 extract，
 * 过滤普通 click/type 结果（通常 < 500 tokens）。
 */
export const PRECOMPACT_TRIGGER_TOKENS = 2500;

// ============================================================================
// LLM 摘要（Tier Cs — summarize）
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
// 尾部用户输入体检（prepareInitialMessages 预检）
// ============================================================================

/**
 * 尾部用户输入硬顶占比：tail 的 estimated tokens 超过 `budget × 此值` 时触发"超大 text part 转文件"。
 *
 * 场景：用户一次粘贴百万级字符（日志、代码库、文档）作为 prompt。tail 不在任何 round 内，
 * Tier Cr（轮次降级）无法作用；若不预处理则 raw tail 直接进第一次 LLM 调用 → context overflow。
 *
 * 处理：`sanitizeOversizeTail` 将超大 text part 写入沙箱文件，用占位符替换，模型按需 read_file。
 */
export const TAIL_CEILING_RATIO = 0.5;

// ============================================================================
// 轮次摘要预处理（round-precompact — Cr 工具体积压缩 size guard）
// ============================================================================

/**
 * Round 末工具输出 Cr 压缩 size guard 阈值（rawTokens ≥ × 1.2 才进候选）。
 * 同时作为 hint.budget 传给 ToolCompactFn——当前 compactor 不读 budget，只读 level。
 */
export const ROUND_TOOL_OUTPUT_TOKENS = 500;

// ============================================================================
// 落盘路径
// ============================================================================

/** 对话历史落盘目录（相对路径，由 sandbox 解析为沙箱内绝对路径） */
export const OFFLOAD_DIR = "conversation_history";

/** 工具输出落盘目录（相对路径，由 sandbox 解析为沙箱内绝对路径） */
export const TOOL_DATA_OFFLOAD_DIR = "compacted_outputs";
