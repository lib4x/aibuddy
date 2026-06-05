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
// W (上下文窗口) 由 CompactionDeps.contextWindow 注入(模型相关)
// W_eff = W - W_system - W_tools - OUTPUT_RESERVED_TOKENS (有效可用空间)
// BUFFER = STEP_BUFFER_COUNT × POST_PRECOMPACT_TOOL_CAP
// trigger = W_eff - BUFFER (超过即触发压缩)
// stop = trigger - BUFFER (压缩停止条件,< trigger,留 buffer 防颠簸)
//
// 设计语义:每次触发压缩后,N 步内不再触发(每步增量 ≤ max tool output)。
// 抛弃旧的 BUDGET_RATIO × wEff 百分比 axis —— ratio 与 max_tool_output 解耦,
// max_tool 变了 BUDGET_RATIO 不自动联动。新语义改 N 或改 max_tool 自动联动 BUFFER。

/**
 * 设计目标:每次触发压缩后,至少 N 步不再触发。
 *
 * BUFFER = N × POST_PRECOMPACT_TOOL_CAP。N 越大,buffer 越宽,触发频率越低,
 * cache miss 摊销窗口越长(prompt cache 5min TTL 内尽可能多次 read)。
 *
 * N=5 在 200K 窗口下 BUFFER=40K,trigger=137K,stop=97K,真正利用窗口 ~68%。
 */
export const STEP_BUFFER_COUNT = 5;

/**
 * 单工具输出经 onToolCallFinish (precompact) 预压后的体积上限。
 *
 * 多数工具(read_file / grep / web_fetch 等)预压后稳定在 5-8K。极端情况下更大的
 * tool result 走 drop placeholder 而非进入 buffer 计算。
 */
export const POST_PRECOMPACT_TOOL_CAP = 8_000;

/** 输出预留 tokens(每 R 起手计算 W_eff 时扣除) */
export const OUTPUT_RESERVED_TOKENS = 8000;

// ============================================================================
// 阈值常量
// ============================================================================

/** Tool compact:压缩后单 (tool, tool_result) 的目标 token 数 */
export const TOOL_COMPACT_TARGET = 1500;

/**
 * Tool compact:候选最小入选 tokens。原始 < 此值的工具不进候选(无压缩 ROI)。
 * = 3 × TOOL_COMPACT_TARGET(3 倍 ROI 阈值)。
 */
export const TOOL_COMPACT_MIN = 4500;

/** Turn summary:轮摘要后的目标 token 数 */
export const ROUND_SUMMARY_TARGET = 3000;

/**
 * Turn 在 UIMessage 层占用的条数(恒为 2:raw user + raw assistant)。
 *
 * Turn 替换切片定位(replaceTurns)用此常量跳过整对,而不在每个 TurnReplacement
 * entry 重复存"length=2"——这是 type-level 的不变量而非 per-entry 数据。
 */
export const MESSAGES_PER_TURN = 2;

/**
 * 最新 K 个**已结束** turn 不进 replacement 候选(agent 推理依赖近期上下文)。
 * 当前进行中的 turn 自动豁免(user/assistant 对未闭合,无法替换)。
 *
 * **PROTECTED_RECENT_TURNS 是 soft 优先级,不是承诺**。step-runner 的 K_RECENT 降级
 * 在主释放用尽仍超 budget 时,允许把 R_{n-1} 也转 summary,并注入 reminder 通知 agent。
 *
 * K=1 选型:保护 R_{n-1} 1 轮已结束 + 1 个进行中 turn = 2 raw turn 总。
 * - 仅最相邻的 R_{n-1} 对 agent 推理链有强依赖。
 * - 重复同质场景(BUA 连续操作、长 ReAct)下 R_{n-2+} 与 R_{n-1} 高度相似,
 * 落 turn summary 可以承担引用;多保留一轮只占预算不增决策价值。
 * - K=2/3 在多 step turn 下保护区轻易吃满预算,"保护"沦为提前 throw;K=1
 * 给 working set 留出最多可用预算,且 K_RECENT 降级路径保住极端场景。
 */
export const PROTECTED_RECENT_TURNS = 1;

/**
 * Step-level tool 保护数(S_{n-N}) —— drop 时排除最后 N 个 tool call,
 * 让 agent 推理时仍能访问最近工具的完整输出。
 *
 * 5 是默认值;tier 可经 `CompactionDeps.protectedRecentTools` 覆盖。当 5a 用尽
 * 仍超 trigger 时,5b 击穿保护(last resort,带 warn 日志 + audit 事件)。
 *
 * 设计权衡:N 大 → agent 上下文更连贯但 drop 释放空间小;N 小 → 释放空间大但
 * 最近一步的 reasoning 链可能断。N=5 经验值,跟 view_turn escape hatch 协同
 * (实在需要老工具的精确输出走 view_turn 取)。
 */
export const PROTECTED_RECENT_TOOLS_DEFAULT = 5;

// ============================================================================
// 工具压缩(tool/compact — compactTools)
// ============================================================================

/**
 * 工具 input/output 体积超过此 token 数时进 tool-compact 候选(size guard:rawTokens ≥ × 1.2)。
 * 同时作为 hint.budget 传给 ToolCompactFn——当前所有 compactor 不读 budget,只读 level。
 */
export const TOOL_TRUNCATE_BUDGET = 250;

/**
 * 工具保护预算占比:从最新工具开始倒序累加 size,累计占 `budget × 此值` 以内的工具免截断。
 *
 * 替代旧的 `TOOL_KEEP_RECENT=6` 个数保护——个数保护在"单工具 output 爆炸"场景失守
 * (最新的 1 个巨型 tool 也能占满预算)。改为体积保护后,超大单工具永远是截断候选。
 */
export const TOOL_PROTECT_RATIO = 0.3;

/**
 * 单工具硬顶占比:单个 tool part 体积超过 `budget × 此值` 时无论新旧强制截断。
 *
 * 配合 TOOL_PROTECT_RATIO:即使某工具落在"保护区",若单体积超硬顶仍被踢出。
 * 保证"一个工具吃掉整个预算"的场景必然走压缩路径。
 */
export const TOOL_HARD_CEILING_RATIO = 0.5;

/**
 * 工具预压缩触发阈值(tokens)—— onToolCallFinish 钩子用 (tool/precompact)。
 *
 * 工具执行完成时立即 `estimateTokens({ input, output })`,超过此值就阻塞调用
 * 工具自身 compact 钩子(便宜模型),结果写入 stepRunner 内存 toolCompactions,
 * 下一步 prepareStep 的 Phase R 直接重建压缩态,无关键路径 LLM。
 *
 * 权衡:偏低 → 预压过度烧便宜模型;偏高 → 关键路径上仍可能跑 compact。
 * 2500 tokens ≈ 10k chars JSON,覆盖大文件 read / 长页面 extract,
 * 过滤普通 click/type 结果(通常 < 500 tokens)。
 */
export const TOOL_PRECOMPACT_THRESHOLD = 2500;

// ============================================================================
// 尾部用户输入体检(user-input/offload-tail — buildLoopInput 预检)
// ============================================================================

/**
 * 尾部用户输入硬顶占比:tail 的 estimated tokens 超过 `trigger × 此值` 时触发"超大 text part 转文件"。
 *
 * 场景:用户一次粘贴百万级字符(日志、代码库、文档)作为 prompt。tail 不在任何 turn 内,
 * turn 替换无法作用;若不预处理则 raw tail 直接进第一次 LLM 调用 → context overflow。
 *
 * 处理:`offloadHugeUserTexts` 将超大 text part 写入沙箱文件,用占位符替换,模型按需 read_file。
 */
export const TAIL_OFFLOAD_RATIO = 0.5;

// ============================================================================
// 轮次摘要预处理(turn/summarize — turn 内工具体积压缩 size guard)
// ============================================================================

/**
 * Turn summary 末工具输出压缩 size guard 阈值(rawTokens ≥ × 1.2 才进候选)。
 * 同时作为 hint.budget 传给 ToolCompactFn——当前 compactor 不读 budget,只读 level。
 */
export const ROUND_TOOL_COMPACT_THRESHOLD = 500;

// ============================================================================
// 落盘路径
// ============================================================================

/**
 * 工具 raw I/O 落盘目录(相对路径,由 sandbox 解析为沙箱内绝对路径)。
 *
 * 由 `createSandboxToolDataStore` 拼接 `{OFFLOAD_DIR_TOOL}/{taskId}/{toolCallId}.json`。
 * User-input offload(`offloadUserInput`)复用此目录,文件名形如 `user-input-{partKey}.txt`。
 *
 * 历史的 `OFFLOAD_DIR_ROUND`(`conversation_history/{taskId}.md`)已删除 —— turn 压缩是降噪,
 * raw turn 数据在 DB `task_message` 表,不需要沙箱镜像。
 */
export const OFFLOAD_DIR_TOOL = "compacted_outputs";

// ============================================================================
// Tool dedupe —— 资源去重 placeholder
// ============================================================================

/**
 * 同 resourceKey 的旧 entry 被替换成的占位文本。
 *
 * 输出极短(~50 字节),且保留原 input 让 LLM 仍能看到"曾经查过什么资源",
 * 推理时不会重复同样的查询。
 */
export const SUPERSEDED_PLACEHOLDER = {
  superseded: true as const,
  text: "[Superseded by a later call with the same target. See the most recent call below.]",
};
