/** Compaction 默认参数；模型相关配置由 `CompactionDeps` 注入。 */

function readIntEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}

function readRatioEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (!raw) return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 && value <= 1 ? value : undefined;
}

// 预算公式（实现见 budget.ts）：
//   W_eff   = W − W_instructions − W_tools − OUTPUT_RESERVED_TOKENS   (W 由 deps 注入)
//   trigger = W_eff × COMPACTION_TRIGGER_RATIO   (超过即触发压缩)
//   stop    = W_eff × COMPACTION_STOP_RATIO      (压到这停,< trigger,中间是死区防颠簸)

/** 触发压缩的窗口比例；可由 `COMPACTION_TRIGGER_RATIO` 覆盖。 */
export const COMPACTION_TRIGGER_RATIO_DEFAULT = 0.65;
export const COMPACTION_TRIGGER_RATIO = readRatioEnv("COMPACTION_TRIGGER_RATIO") ?? COMPACTION_TRIGGER_RATIO_DEFAULT;

/** 停止压缩的窗口比例，必须低于 trigger。 */
export const COMPACTION_STOP_RATIO_DEFAULT = 0.5;
export const COMPACTION_STOP_RATIO = readRatioEnv("COMPACTION_STOP_RATIO") ?? COMPACTION_STOP_RATIO_DEFAULT;

if (COMPACTION_STOP_RATIO >= COMPACTION_TRIGGER_RATIO) {
  throw new Error(
    `COMPACTION_STOP_RATIO (${COMPACTION_STOP_RATIO}) must be lower than COMPACTION_TRIGGER_RATIO (${COMPACTION_TRIGGER_RATIO})`,
  );
}

/** 计算 W_eff 时为模型输出预留的 tokens。 */
export const OUTPUT_RESERVED_TOKENS = 8000;

/** 优先保留的最近 assistant steps；只有老前缀不足以降到 trigger 时才击穿。 */
export const RAW_WINDOW_STEPS_DEFAULT = 5;
export const RAW_WINDOW_STEPS = readIntEnv("COMPACTION_PROTECT_RECENT_STEPS") ?? RAW_WINDOW_STEPS_DEFAULT;

/** 无 catalog 配置时使用的压缩模型窗口。 */
export const DEFAULT_COMPACTION_CONTEXT_WINDOW = 200_000;

/** Summary LLM 的 soft timeout；超时后使用确定性 fallback，并作为 step timeout 的压缩余量。 */
export const COMPACTION_SUMMARIZE_TIMEOUT_MS_DEFAULT = 60_000;
export const COMPACTION_SUMMARIZE_TIMEOUT_MS =
  readIntEnv("COMPACTION_SUMMARIZE_TIMEOUT_MS") ?? COMPACTION_SUMMARIZE_TIMEOUT_MS_DEFAULT;

/** 工具完成后触发预压的最小尺寸；小结果留给 summary floor。 */
export const TOOL_PRECOMPACT_THRESHOLD_DEFAULT = 2500;
export const TOOL_PRECOMPACT_THRESHOLD =
  readIntEnv("COMPACTION_PRECOMPACT_TOKENS") ?? TOOL_PRECOMPACT_THRESHOLD_DEFAULT;
