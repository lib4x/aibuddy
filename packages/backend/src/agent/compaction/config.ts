/**
 * Compaction 算法参数
 *
 * 纯常量,控制压缩行为。
 * 模型相关配置(上下文窗口、压缩模型 ID)由应用层通过 CompactionDeps 注入。
 */

// ============================================================================
// env 覆盖读取(压缩阈值旋钮,prod + test 同一套)
// ============================================================================
//
// trigger / stop 都是 wEff 的比例(见下),模块加载时读一次,改值需重启。生产用默认值;本地要在
// 短会话上走通 step 压缩,把两个比例调小即可(比例随真实窗口缩放,不再假造窗口,永不钳 0)。
//   COMPACTION_TRIGGER_RATIO          到 wEff 的多少比例开始压缩(默认 0.65)
//   COMPACTION_STOP_RATIO             压到 wEff 的多少比例停(默认 0.5,须 < trigger)
//   COMPACTION_TEST_PRECOMPACT_TOKENS 单工具 precompact 阈值
// 本地示例:TRIGGER_RATIO=0.05 STOP_RATIO=0.02 PRECOMPACT_TOKENS=300 → 普通会话即可触发全链路。

/** 读一个非负整数 env 覆盖;未设 / 非法 → undefined(走默认)。 */
export function readCompactionEnvOverride(envName: string): number | undefined {
  const raw = process.env[envName];
  if (raw == null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

/** 读一个 (0,1] 区间的比例 env 覆盖;未设 / 非法 → undefined(走默认)。 */
function readCompactionRatioOverride(envName: string): number | undefined {
  const raw = process.env[envName];
  if (raw == null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : undefined;
}

// ============================================================================
// 预算(computeBudgetPolicy 用;逻辑在 budget.ts)
// ============================================================================
//
//   W_eff   = W − W_instructions − W_tools − OUTPUT_RESERVED_TOKENS   (W 由 deps 注入)
//   trigger = W_eff × COMPACTION_TRIGGER_RATIO   (超过即触发压缩)
//   stop    = W_eff × COMPACTION_STOP_RATIO      (压到这停,< trigger,中间是死区防颠簸)
//
// trigger / stop 都相对真实 wEff:死区宽度 = (trigger−stop) 随窗口缩放,不像固定 buffer 那样
// 在小窗口被钳到 0(那是旧 COMPACTION_CONTEXT_WINDOW 假窗口方案会崩的根因)。

/**
 * 到 wEff 的多少比例开始压缩;env `COMPACTION_TRIGGER_RATIO` 覆盖(本地测试调小)。
 * 经验值:实测 ~0.8 时上下文质量已开始变差,故取更保守的 0.65(别再往上调)。
 */
export const COMPACTION_TRIGGER_RATIO_DEFAULT = 0.65;
export const COMPACTION_TRIGGER_RATIO =
  readCompactionRatioOverride("COMPACTION_TRIGGER_RATIO") ?? COMPACTION_TRIGGER_RATIO_DEFAULT;

/** 压到 wEff 的多少比例停(须 < trigger,中间是 hysteresis 死区);env `COMPACTION_STOP_RATIO` 覆盖。 */
export const COMPACTION_STOP_RATIO_DEFAULT = 0.5;
export const COMPACTION_STOP_RATIO =
  readCompactionRatioOverride("COMPACTION_STOP_RATIO") ?? COMPACTION_STOP_RATIO_DEFAULT;

/** 计算 W_eff 时为模型输出预留的 tokens。 */
export const OUTPUT_RESERVED_TOKENS = 8000;

/** W_instructions 默认值;实测由 deps.instructionsTokens / opts 覆盖,纯单测才回落到此。 */
export const INSTRUCTIONS_TOKENS_DEFAULT = 10_000;

/** W_tools 默认值;实测由 deps.toolsTokens / opts 覆盖,纯单测才回落到此。 */
export const TOOLS_TOKENS_DEFAULT = 5_000;

// ============================================================================
// 阈值常量
// ============================================================================

/** Tool compact:候选最小入选 tokens。原始 < 此值的工具不进候选(无压缩 ROI)。 */
export const TOOL_COMPACT_MIN = 4500;

/** 平台默认压缩模型(anthropic/claude-haiku-4.5)的窗口;catalog 匹配不到 slug 时的 floor,也是内置 subagent 压缩模型的窗口。 */
export const DEFAULT_COMPACTION_CONTEXT_WINDOW = 200_000;

// ============================================================================
// 读路径近因窗口(buildTurnInput — turn 级近因保护)
// ============================================================================
//
// 近因保护住在**读**侧(选锚滞后 N 轮保最近原文),不在写侧 —— 与工具层对称(急切写 store,
// 读时才"最老优先、保最近 raw")。

/** raw 窗口的轮数 floor:最近 N 个完成轮无条件逐字保留(超大近轮的工具输出交 in-loop runner 压)。 */
export const RAW_WINDOW_KEEP_TURNS = 1;

/**
 * raw 窗口的 token 上限 = `trigger × 此值`:floor 之外按预算多留几个小轮 raw(Σ 变更更少 → cache miss 更稀)。
 * 约束 `≪ 1`:给当前轮 step working set + Σ 留空间(0.25 = raw 至多占 trigger 四分之一)。
 */
export const RAW_WINDOW_BUDGET_RATIO = 0.25;

/**
 * v2 stable read window 的**低水位**(`RAW_WINDOW_BUDGET_RATIO` 是高水位)。raw 越过高水位时一次性把
 * 最老 raw 轮折进 summary、回落到低水位后 hold —— 死区让 Task Context 边界跨多轮 byte-stable(② 缓存
 * 连命中)。仅 v2(`pickStableReadAnchor`)用;v1 走单阈值。
 */
export const RAW_WINDOW_BUDGET_RATIO_LOW = 0.125;

// ============================================================================
// V2 segmented 引擎(实验)—— `compactionEngine: "segmented"` 专用
// ============================================================================
//
// V2 每轮独立压缩(零漂移),读时渲染最近 N 个摘要的预算窗口 + 旧轮确定性 dropped-index(view_turn 可回取);
// 与 rolling 单一累积叙事(O(1) 但有漂移 + 边界 churn)对照。仅下面两个常量 V2 专有,其余与 rolling 共用。
// A/B 后若落选连同 `v2/` 一并删。

/** 渲染进 prefix 的 segmented 摘要 token 上限 = `trigger × 此值`;超出的旧轮摘要落 index。取 0.25 对齐 RAW 便于 A/B。 */
export const SUMMARY_WINDOW_BUDGET_RATIO = 0.25;

/** 是否渲染 dropped-turn index(每丢弃轮一行 + view_turn 锚)。long-horizon 必须开,否则 agent 失忆;留 flag 仅为消融实验。 */
export const DROPPED_INDEX_ENABLED = true;

// ============================================================================
// 工具压缩(tool-compactor + drop)
// ============================================================================

/** 工具压缩 hint.budget,传给 ToolCompactFn(当前 compactor 只读 level,不读 budget)。 */
export const TOOL_TRUNCATE_BUDGET = 250;

/**
 * 工具预压缩触发阈值(tokens)—— onToolCallFinish 钩子:工具完成即 `estimateTokens({input,output})`,超过
 * 就用便宜模型 compact 写 durable store,下一步 runner 读回,不占关键路径。
 * 偏低烧便宜模型、偏高关键路径仍可能跑 compact;2500 ≈ 10k chars JSON,盖大文件 read / 长页 extract,
 * 滤普通 click/type(< 500)。本地可经 `COMPACTION_TEST_PRECOMPACT_TOKENS` 调低。
 */
export const TOOL_PRECOMPACT_THRESHOLD_DEFAULT = 2500;
export const TOOL_PRECOMPACT_THRESHOLD =
  readCompactionEnvOverride("COMPACTION_TEST_PRECOMPACT_TOKENS") ?? TOOL_PRECOMPACT_THRESHOLD_DEFAULT;

// ============================================================================
// 尾部用户输入体检(offload-user-input — buildTurnInput 预检)
// ============================================================================

/**
 * 尾部用户输入硬顶占比:tail tokens 超 `trigger × 此值` 时把超大 text part 转沙箱文件 + 占位符(模型按需 read_file)。
 * 针对"用户一次粘贴百万级字符当 prompt":tail 不在任何 turn 内,turn 替换作用不到,不预处理会直接穿顶。
 */
export const TAIL_OFFLOAD_RATIO = 0.5;

// ============================================================================
// Tool dedupe —— 资源去重 placeholder
// ============================================================================

/** 同 resourceKey 旧 entry 被替换成的占位文本(~50 字节,保留原 input 让 LLM 知道"查过什么",不重复查询)。 */
export const SUPERSEDED_PLACEHOLDER = {
  superseded: true as const,
  text: "[Superseded by a later call with the same target. See the most recent call below.]",
};
