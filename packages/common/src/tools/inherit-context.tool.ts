/**
 * Inherit-context 工具 — 共享定义
 *
 * 频道里的问题会漂移。漂移发生时，上一轮的结论不会整体失效，也不会整体延续——
 * 需要对每条结论下一个「裁定」，并按作用域决定哪些值得沉淀。
 *
 * 关键：裁定要分开两件被过去揉在一起的事——
 *   1) 它还**适用于新问题**吗？（决定新一轮是否继承它）
 *   2) 它**是否仍然为真**？（决定是否沉淀进记忆）
 * 三态 verdict 就是这两个正交判断的最小表达：
 *   carry  — 仍为真 且 适用于新问题        → 新一轮继承
 *   retain — 仍为真 但 不适用于新问题      → 不继承，但仍沉淀（若走得出本任务）
 *   drop   — 漂移使其不再为真              → 不继承，也不沉淀；并取代旧记忆
 *
 * 沉淀跟的是**持久性（作用域）**，不是「是否迁移到新问题」——一条对该客户长期为真、
 * 只是与本次转向无关的结论应当 `retain` 并照常沉淀，而不是因为「跑题」就 `drop` 掉。
 *
 * 只做裁定与沉淀，不做「继续 / 开新频道 / 并入」的决定——那是紧随其后的一次
 * `gate` 调用（kind: "plan"）。两个工具各司其职，不在这里重造决策机制。
 */

import { z } from "zod";

import { TOOL_NAME_INHERIT_CONTEXT } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

/**
 * 结论的作用域——决定它离开本频道后能走多远，也决定是否沉淀进 memory：
 *   own     只对本次任务成立（如「这批名单里 3 家已联系过」）→ 不沉淀
 *   client  对这个客户/项目长期成立（如「他们的采购走季度批次」）→ memory type=project
 *   generic 与客户无关的通用规律（如「周五发的询价回复率低」）→ memory type=reference
 */
export const conclusionScopeSchema = z.enum(["own", "client", "generic"]);

/**
 * 对一条旧结论的裁定——一次说清「是否继承 × 是否仍为真」两个正交判断：
 *   carry  仍为真 且 适用于新问题   → 新一轮继承它
 *   retain 仍为真 但 不适用于新问题 → 不继承，但仍值得记住
 *   drop   漂移使其不再为真         → 不继承，也不记住
 */
export const conclusionVerdictSchema = z.enum(["carry", "retain", "drop"]);

export const inheritedConclusionSchema = z.object({
  text: z.string().min(1).describe("The conclusion itself, stated in one sentence."),
  scope: conclusionScopeSchema.describe(
    "How far this conclusion travels beyond the current task — decides whether it is worth persisting, independent of the verdict.",
  ),
  verdict: conclusionVerdictSchema.describe(
    "carry = still true AND applies to the new question (the next round inherits it); " +
      "retain = still true but does NOT apply to the new question (not inherited, but kept in memory if it travels beyond this task); " +
      "drop = the drift invalidated it — no longer true (neither inherited nor kept). " +
      "Do NOT drop a durable truth just because it is off-topic now — that is retain.",
  ),
  why: z
    .string()
    .min(1)
    .describe(
      "The judgment behind the verdict — why it applies / was set aside / no longer holds. Never a restatement.",
    ),
});

export const inheritContextInputSchema = z.object({
  drift: z.string().min(1).describe("One sentence: how the question moved from what it was to what it now is."),
  conclusions: z
    .array(inheritedConclusionSchema)
    .min(1)
    .max(12)
    .describe("Every conclusion from the previous round that bears on the new question. Judge each one."),
});

export type ConclusionScope = z.infer<typeof conclusionScopeSchema>;
export type ConclusionVerdict = z.infer<typeof conclusionVerdictSchema>;
export type InheritedConclusion = z.infer<typeof inheritedConclusionSchema>;
export type InheritContextInput = z.infer<typeof inheritContextInputSchema>;

export type InheritContextOutput = {
  /** verdict === "carry" — inherited into the new round. */
  carried: number;
  /** verdict === "retain" — still true but set aside, not inherited. */
  retained: number;
  /** verdict === "drop" — invalidated by the drift. */
  dropped: number;
  /** (carry | retain) with scope !== "own" — written to long-term memory. */
  persisted: number;
  /** drop with scope !== "own" that had a prior memory — removed (corrected). */
  superseded: number;
  message: string;
};

/** scope → memory type。`own` 不沉淀，故不在表内。 */
export const SCOPE_TO_MEMORY_TYPE: Record<Exclude<ConclusionScope, "own">, "project" | "reference"> = {
  client: "project",
  generic: "reference",
};

export const inheritContextBaseConfig: BaseToolConfig<typeof inheritContextInputSchema> = {
  name: TOOL_NAME_INHERIT_CONTEXT,
  inputSchema: inheritContextInputSchema,
};
