/**
 * 将 `RollingSummaryPayload` 渲染为每个前缀头部的 markdown `## Task Context` 块
 * （在 system prompt 之后、raw window 之前）。
 * 纯函数 —— 无 IO、无 deps。输出累计的叙述性 summary（rolling 把它的 fact —— 决策 /
 * 已排除项 / 已检视资源 —— 承载于该叙述之内）。
 */

import type { RollingSummaryPayload } from "@zapvol/common";

export function renderRollingSummary(payload: RollingSummaryPayload): string {
  const summary = payload.summary.trim();
  if (summary.length === 0) return "";
  return ["## Task Context", "", summary].join("\n").trimEnd();
}
