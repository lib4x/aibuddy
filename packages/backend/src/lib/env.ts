/**
 * 低层 env 解析原语 —— 从 `process.env` 读一个数值覆盖并做基本校验,未设 / 非法一律回 `undefined`(让调用方走默认)。
 *
 * 领域中立:不认识任何具体配置项,只做"读串 → 校验 → 数字 | undefined"。调用方(如 compaction/config)负责把它套到
 * 具体 env 名 + 默认值上:`readIntEnv("SOME_KNOB") ?? DEFAULT`。
 */

/** 读一个**非负整数** env 覆盖(向下取整);未设 / 空 / 非数 / 负数 → `undefined`。 */
export function readIntEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (raw == null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : undefined;
}

/** 读一个 **(0,1] 区间的比例** env 覆盖;未设 / 空 / 越界 → `undefined`。 */
export function readRatioEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (raw == null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 && n <= 1 ? n : undefined;
}
