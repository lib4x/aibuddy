/**
 * Suggest Actions 工具 —— 通用定义。
 *
 * Agent 在回合末给出一组"下一步"快捷动作;前端渲染成一点即走的 chip,点击即把该动作的
 * `message` 作为一条新的用户消息发出(非阻塞:用户也可直接打字)。用于引导式对话流(如求职教练
 * 的阶段推进),区别于 `ask_user_question`(阻塞式澄清表单)。
 */

import { z } from "zod";

import { TOOL_NAME_SUGGEST_ACTIONS } from "../ai/constants";
import type { BaseToolConfig } from "../types/tool";

export const suggestedActionSchema = z.object({
  id: z.string().describe("Stable id for this action"),
  label: z.string().describe("Chip text shown to the user, e.g. '优化简历提分'"),
  message: z.string().describe("The message sent as the user's next turn when this chip is tapped"),
  primary: z.boolean().optional().describe("Highlight as the recommended action"),
  disabled: z.boolean().optional().describe("Show greyed out (e.g. gated behind a score threshold)"),
  reason: z.string().optional().describe("Why it's disabled — shown as a hint"),
});

export const suggestActionsInputSchema = z.object({
  title: z.string().optional().describe("Short heading above the actions, e.g. '接下来怎么练'"),
  description: z.string().optional().describe("Optional one-line context for this decision point"),
  actions: z.array(suggestedActionSchema).min(1).max(5).describe("Next-step quick actions (1–5)"),
});

export type SuggestedAction = z.infer<typeof suggestedActionSchema>;
export type SuggestActionsInput = z.infer<typeof suggestActionsInputSchema>;
/** Trivial result — the chips render from the tool INPUT; the turn ends via a stop condition. */
export type SuggestActionsOutput = { shown: true };

export const suggestActionsBaseConfig: BaseToolConfig<typeof suggestActionsInputSchema> = {
  name: TOOL_NAME_SUGGEST_ACTIONS,
  inputSchema: suggestActionsInputSchema,
};
