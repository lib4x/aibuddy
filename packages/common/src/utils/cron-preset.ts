/**
 * Cron 预设 ↔ 标准 5-field cron 表达式的纯函数双向转换。
 *
 * 5-field 顺序：minute hour dayOfMonth month dayOfWeek
 *
 * 不依赖 cron-parser；纯字符串模板。仅生成 / 识别项目支持的预设形态，
 * 任何更复杂的 cron 视为 "custom"。
 */

import type { CronPreset, CronPresetData } from "../types/schedule";

const VALID_INTERVALS = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30] as const;

export function isValidIntervalMinutes(n: number): boolean {
  return (VALID_INTERVALS as readonly number[]).includes(n);
}

export function presetToCron(preset: CronPreset, data: CronPresetData = {}): string {
  switch (preset) {
    case "hourly":
      return `${data.minute ?? 0} * * * *`;
    case "daily": {
      const [h, m] = parseTime(data.time ?? "09:00");
      return `${m} ${h} * * *`;
    }
    case "weekly": {
      const [h, m] = parseTime(data.time ?? "09:00");
      const dow = data.dayOfWeek ?? 1;
      return `${m} ${h} * * ${dow}`;
    }
    case "monthly": {
      const [h, m] = parseTime(data.time ?? "09:00");
      const dom = data.dayOfMonth ?? 1;
      return `${m} ${h} ${dom} * *`;
    }
    case "interval": {
      const n = data.intervalMinutes ?? 30;
      if (!isValidIntervalMinutes(n)) {
        throw new Error(`interval must be one of ${VALID_INTERVALS.join(",")}`);
      }
      return `*/${n} * * * *`;
    }
    case "custom":
      throw new Error("custom preset has no canonical generator");
  }
}

/** 反向识别。识别不出预设形态时退化为 "custom"，data 留空。 */
export function cronToPreset(expr: string): { preset: CronPreset; data: CronPresetData } {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return { preset: "custom", data: {} };
  const [m, h, dom, mon, dow] = parts;

  const isInt = (s: string) => /^\d+$/.test(s);
  const isStep = (s: string) => /^\*\/\d+$/.test(s);
  const stepValue = (s: string) => Number(s.slice(2));

  if (h === "*" && dom === "*" && mon === "*" && dow === "*") {
    if (isStep(m)) {
      const n = stepValue(m);
      if (isValidIntervalMinutes(n)) return { preset: "interval", data: { intervalMinutes: n } };
    }
    if (isInt(m)) return { preset: "hourly", data: { minute: Number(m) } };
  }

  if (isInt(m) && isInt(h)) {
    const time = `${pad(h)}:${pad(m)}`;
    if (dom === "*" && mon === "*" && dow === "*") return { preset: "daily", data: { time } };
    if (dom === "*" && mon === "*" && isInt(dow)) return { preset: "weekly", data: { time, dayOfWeek: Number(dow) } };
    if (mon === "*" && dow === "*" && isInt(dom)) return { preset: "monthly", data: { time, dayOfMonth: Number(dom) } };
  }

  return { preset: "custom", data: {} };
}

function parseTime(t: string): [number, number] {
  const [hStr, mStr] = t.split(":");
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isInteger(h) || h < 0 || h > 23 || !Number.isInteger(m) || m < 0 || m > 59) {
    throw new Error(`invalid time "${t}", expected HH:MM`);
  }
  return [h, m];
}

function pad(n: number | string): string {
  return String(n).padStart(2, "0");
}
