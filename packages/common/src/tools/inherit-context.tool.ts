/**
 * Inherit-context 工具 — 共享定义
 *
 * 频道里的问题会漂移。漂移发生时，上一轮的结论不会整体失效，也不会整体延续——
 * 需要逐条判定「延续 / 失效 + 为什么」，并按作用域决定哪些值得沉淀。
 * 这张「继承单」就是那次判定的显式产物。
 *
 * 只做判定与沉淀，不做「继续 / 开新频道 / 并入」的决定——那是紧随其后的一次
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

export const inheritedConclusionSchema = z.object({
  text: z.string().min(1).describe("The conclusion itself, stated in one sentence."),
  scope: conclusionScopeSchema.describe("How far this conclusion travels beyond the current question."),
  carries: z.boolean().describe("True if it still holds under the new question, false if the drift invalidated it."),
  why: z.string().min(1).describe("Why it carries or why it no longer holds — the judgment, not a restatement."),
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
export type InheritedConclusion = z.infer<typeof inheritedConclusionSchema>;
export type InheritContextInput = z.infer<typeof inheritContextInputSchema>;

export type InheritContextOutput = {
  carried: number;
  dropped: number;
  /** 本次实际写入 memory 的条数（scope !== "own" 且 carries 的结论）。 */
  persisted: number;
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
